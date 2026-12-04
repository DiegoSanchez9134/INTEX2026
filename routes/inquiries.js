const express = require('express');
const { randomBytes, timingSafeEqual } = require('node:crypto');
const requireWorkspaceAccess = require('../middleware/workspace-access');
const { getInquiries, inquiryTab, inquiryPage, ACTIVE, PAST, listPillars, saveInquiry, deleteInquiry, saveInquiryNotes, parseWorkflow, changeInquiryWorkflow, InquiryError, SUPPORT_TYPES, INQUIRY_TYPES } = require('../services/inquiries');
const { PAGE_SIZE } = require('../services/user-directory');
const examples = require('../data/inquiry-preview').map(item => ({ ...item }));
const defaultInquiryEmail = require('../data/inquiry-email-template');
const { readContent } = require('../services/page-content');
const { readPublishedContent } = require('../services/cms-content');
const router = express.Router();

function tokenFor(req) {
  if (!req.session.inquiryCsrf) req.session.inquiryCsrf = randomBytes(32).toString('hex');
  return req.session.inquiryCsrf;
}
function validToken(req) {
  const token = req.body && req.body.csrf;
  if (typeof token !== 'string' || !/^[a-f0-9]{64}$/.test(token) || typeof req.session.inquiryCsrf !== 'string') return false;
  return timingSafeEqual(Buffer.from(token, 'hex'), Buffer.from(req.session.inquiryCsrf, 'hex'));
}
// Use sample inquiries when the database is not available for the preview.
function preview(query) {
  const tab = inquiryTab(query);
  const active = examples.filter(item => ACTIVE.includes(item.inquiry_status));
  const past = examples.filter(item => PAST.includes(item.inquiry_status));
  const rows = tab === 'spam' ? [] : tab === 'past' ? past : active;
  const pages = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
  const page = Math.min(inquiryPage(query), pages);
  return { tab, risk: '', counts: { active: active.length, past: past.length, spam: 0 }, total: rows.length, page, pages, inquiries: rows.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE) };
}
// Load the current tab along with the options used by the inquiry forms.
router.get('/admin/partner-inquiries', requireWorkspaceAccess, async (req, res) => {
  const db = (res.locals.productionAuth ? req.app.locals.db : req.app.locals.localInquiriesDb);
  const savedEmail = res.locals.productionAuth ? {} : readContent().involved || {};
  let emailTemplate = {
    subject: savedEmail['email-subject'] || defaultInquiryEmail.subject,
    body: savedEmail['email-body'] || defaultInquiryEmail.body,
  };
  const contentDb = req.app.locals.db || db;
  if (contentDb) {
    try {
      const published = await readPublishedContent(contentDb, 'involved');
      emailTemplate = {
        subject: published['email-subject'] || emailTemplate.subject,
        body: published['email-body'] || emailTemplate.body,
      };
    } catch (error) {
      console.error('Inquiry email template read failed:', error.code || error.name);
    }
  }
  try {
    const data = db ? await getInquiries(db, req.query) : preview(req.query);
    const pillars = db ? await listPillars(db) : [];
    return res.render('admin/partner-inquiries', { title: 'Partner Inquiries', data, preview: !db, csrf: tokenFor(req), error: null, pillars, supportTypes: SUPPORT_TYPES, inquiryTypes: INQUIRY_TYPES, emailTemplate });
  } catch (error) {
    console.error('Inquiry directory query failed:', error.code || error.name);
    return res.status(503).render('admin/partner-inquiries', { title: 'Partner Inquiries', data: null, preview: false, csrf: null, error: 'The local database could not be reached or its inquiry schema is unavailable.' });
  }
});
function inquiryId(req) {
  if (!/^[1-9]\d{0,9}$/.test(req.params.id) || Number(req.params.id) > 2147483647) throw new InquiryError('This inquiry could not be found.', 404);
  return Number(req.params.id);
}
// Staff can retry screening or override a flag after reviewing the inquiry.
router.post('/admin/partner-inquiries/:id/screening', requireWorkspaceAccess, async (req, res) => {
  if (!validToken(req)) return res.status(403).json({ error: 'Invalid request token. Reload the page and try again.' });
  const db = (res.locals.productionAuth ? req.app.locals.db : req.app.locals.localInquiriesDb);
  if (!db) return res.status(503).json({ error: 'The inquiry database is unavailable.' });
  try {
    const id = inquiryId(req);
    await db.transaction(async trx => {
      const item = await trx('inquiry').where('inquiry_id', id).forUpdate().first('inquiry_id', 'inquiry_status', 'resolution_type');
      if (!item) throw new InquiryError('This inquiry could not be found.', 404);
      if (req.body.action === 'retry') {
        await trx('inquiry_screening').insert({ inquiry_id: id, state: 'pending' }).onConflict('inquiry_id').merge({ state: 'pending', risk: 'Unscreened', report: '{}', screened_at: null, lease_id: null, lease_until: null, updated_at: trx.fn.now() });
      } else if (req.body.action === 'clear') {
        const reason = 'Cleared flag and returned inquiry to Active Inquiries.';
        await trx('inquiry_screening').insert({ inquiry_id: id, spam_override: false, override_reason: reason }).onConflict('inquiry_id').merge({ spam_override: false, override_reason: reason, updated_at: trx.fn.now() });
        const nextStatus = PAST.includes(item.inquiry_status) ? 'Unresolved' : item.inquiry_status;
        if (nextStatus !== item.inquiry_status) await trx('inquiry').where('inquiry_id', id).update({ inquiry_status: nextStatus, resolution_type: null, reviewed_at: null, reviewed_by: null });
        await trx('audit_log').insert({ user_id: req.user?.user_id || res.locals.demoUser?.userId || null, action_type: 'Screening override', entity_name: 'inquiry', record_id: id, change_summary: `${reason} Status ${item.inquiry_status} -> ${nextStatus}; prior outcome ${item.resolution_type || 'none'}.` });
      } else if (['flag', 'dismiss', 'reset'].includes(req.body.action)) {
        const reason = typeof req.body.reason === 'string' ? req.body.reason.trim() : '';
        if (!reason || reason.length > 500) throw new InquiryError('Enter a reason of up to 500 characters.');
        const override = req.body.action === 'reset' ? null : req.body.action === 'flag';
        await trx('inquiry_screening').insert({ inquiry_id: id, spam_override: override, override_reason: reason }).onConflict('inquiry_id').merge({ spam_override: override, override_reason: reason, updated_at: trx.fn.now() });
        await trx('audit_log').insert({ user_id: req.user?.user_id || res.locals.demoUser?.userId || null, action_type: 'Screening override', entity_name: 'inquiry', record_id: id, change_summary: `Staff screening override: ${req.body.action}. Reason: ${reason}` });
      } else throw new InquiryError('Choose a valid screening action.');
    });
    return res.redirect(303, '/admin/partner-inquiries');
  } catch (error) {
    if (error instanceof InquiryError) return res.status(error.status).json({ error: error.message });
    console.error('Screening action failed:', error.code || error.name);
    return res.status(503).json({ error: 'The screening action could not be saved.' });
  }
});
// Status changes move inquiries between the active and past tabs.
router.post('/admin/partner-inquiries/:id/status', requireWorkspaceAccess, async (req, res) => {
  if (!validToken(req)) return res.status(403).json({ error: 'Invalid request token. Reload the page and try again.' });
  try {
    const id = inquiryId(req);
    const db = (res.locals.productionAuth ? req.app.locals.db : req.app.locals.localInquiriesDb);
    if (db) await changeInquiryWorkflow(db, id, req.body.workflow, req.body.previous_status, req.body.previous_outcome, req.user?.user_id || null);
    else {
      const item = examples.find(entry => entry.inquiry_id === id);
      if (!item) throw new InquiryError('This inquiry could not be found.', 404);
      if (item.inquiry_status !== req.body.previous_status || (item.resolution_type || '') !== (req.body.previous_outcome || '')) throw new InquiryError('This inquiry changed since the page was loaded. Refresh and try again.', 409);
      Object.assign(item, parseWorkflow(req.body.workflow));
    }
    if (req.get('X-Requested-With') === 'XMLHttpRequest') return res.json({ ok: true });
    const tab = ['Unresolved', 'Contacted'].includes(req.body.workflow) ? '' : '?tab=past';
    return res.redirect(303, '/admin/partner-inquiries' + tab);
  } catch (error) {
    if (error instanceof InquiryError) return res.status(error.status).json({ error: error.message });
    console.error('Inquiry status change failed:', error.code || error.name);
    return res.status(503).json({ error: 'The inquiry status could not be changed.' });
  }
});
// The remaining actions handle adding, editing, notes and deleting inquiries.
router.post(['/admin/partner-inquiries/new', '/admin/partner-inquiries/:id/update', '/admin/partner-inquiries/:id/delete', '/admin/partner-inquiries/:id/notes'], requireWorkspaceAccess, async (req, res) => {
  if (!validToken(req)) return res.status(403).json({ error: 'Invalid request token. Reload the page and try again.' });
  const db = (res.locals.productionAuth ? req.app.locals.db : req.app.locals.localInquiriesDb);
  if (!db) return res.status(503).json({ error: 'The inquiry database is unavailable.' });
  try {
    if (req.path.endsWith('/delete')) await deleteInquiry(db, inquiryId(req), { spam: req.body.deletion_reason === 'spam', actorId: req.user?.user_id || res.locals.demoUser?.userId || null });
    else if (req.path.endsWith('/notes')) await saveInquiryNotes(db, inquiryId(req), req.body.notes, req.user?.user_id || null);
    else await saveInquiry(db, req.params.id ? inquiryId(req) : null, req.body, { actorId: req.user?.user_id || null });
    if (req.get('X-Requested-With') === 'XMLHttpRequest') return res.json({ ok: true });
    return res.redirect(303, '/admin/partner-inquiries');
  } catch (error) {
    if (error instanceof InquiryError) return res.status(error.status).json({ error: error.message });
    console.error('Inquiry change failed:', error.code || error.name);
    return res.status(503).json({ error: 'The inquiry could not be saved. Please try again.' });
  }
});
module.exports = router;
module.exports.tokenFor = tokenFor;
module.exports.validToken = validToken;
