const express = require('express');
const { randomBytes, timingSafeEqual } = require('node:crypto');
const requireWorkspaceAccess = require('../middleware/workspace-access');
const { getInquiries, inquiryTab, inquiryPage, ACTIVE, PAST, listPillars, saveInquiry, deleteInquiry, saveInquiryNotes, parseWorkflow, changeInquiryWorkflow, InquiryError, SUPPORT_TYPES, INQUIRY_TYPES } = require('../services/inquiries');
const { PAGE_SIZE } = require('../services/user-directory');
const examples = require('../data/inquiry-preview').map(item => ({ ...item }));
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
function preview(query) {
  const tab = inquiryTab(query);
  const active = examples.filter(item => ACTIVE.includes(item.inquiry_status));
  const past = examples.filter(item => PAST.includes(item.inquiry_status));
  const rows = tab === 'past' ? past : active;
  const pages = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
  const page = Math.min(inquiryPage(query), pages);
  return { tab, counts: { active: active.length, past: past.length }, total: rows.length, page, pages, inquiries: rows.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE) };
}
router.get('/admin/partner-inquiries', requireWorkspaceAccess, async (req, res) => {
  const db = req.app.locals.localInquiriesDb;
  try {
    const data = db ? await getInquiries(db, req.query) : preview(req.query);
    const pillars = db ? await listPillars(db) : [];
    return res.render('admin/partner-inquiries', { title: 'Partner Inquiries', data, preview: !db, csrf: tokenFor(req), error: null, pillars, supportTypes: SUPPORT_TYPES, inquiryTypes: INQUIRY_TYPES });
  } catch (error) {
    console.error('Inquiry directory query failed:', error.code || error.name);
    return res.status(503).render('admin/partner-inquiries', { title: 'Partner Inquiries', data: null, preview: false, csrf: null, error: 'The local database could not be reached or its inquiry schema is unavailable.' });
  }
});
function inquiryId(req) {
  if (!/^[1-9]\d{0,9}$/.test(req.params.id) || Number(req.params.id) > 2147483647) throw new InquiryError('This inquiry could not be found.', 404);
  return Number(req.params.id);
}
router.post('/admin/partner-inquiries/:id/status', requireWorkspaceAccess, async (req, res) => {
  if (!validToken(req)) return res.status(403).json({ error: 'Invalid request token. Reload the page and try again.' });
  try {
    const id = inquiryId(req);
    const db = req.app.locals.localInquiriesDb;
    if (db) await changeInquiryWorkflow(db, id, req.body.workflow, req.body.previous_status, req.body.previous_outcome);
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
router.post(['/admin/partner-inquiries/new', '/admin/partner-inquiries/:id/update', '/admin/partner-inquiries/:id/delete', '/admin/partner-inquiries/:id/notes'], requireWorkspaceAccess, async (req, res) => {
  if (!validToken(req)) return res.status(403).json({ error: 'Invalid request token. Reload the page and try again.' });
  const db = req.app.locals.localInquiriesDb;
  if (!db) return res.status(503).json({ error: 'The inquiry database is unavailable.' });
  try {
    if (req.path.endsWith('/delete')) await deleteInquiry(db, inquiryId(req));
    else if (req.path.endsWith('/notes')) await saveInquiryNotes(db, inquiryId(req), req.body.notes);
    else await saveInquiry(db, req.params.id ? inquiryId(req) : null, req.body);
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
