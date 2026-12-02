const express = require('express');
const { randomBytes, timingSafeEqual } = require('node:crypto');
const requireWorkspaceAccess = require('../middleware/workspace-access');
const { getInquiries, completeInquiry, inquiryTab, inquiryPage, ACTIVE, PAST } = require('../services/inquiries');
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
    return res.render('admin/partner-inquiries', { title: 'Partner Inquiries', data, preview: !db, csrf: tokenFor(req), error: null });
  } catch (error) {
    console.error('Inquiry directory query failed:', error.code || error.name);
    return res.status(503).render('admin/partner-inquiries', { title: 'Partner Inquiries', data: null, preview: false, csrf: null, error: 'The local database could not be reached or its inquiry schema is unavailable.' });
  }
});
router.post('/admin/partner-inquiries/:id/complete', requireWorkspaceAccess, async (req, res) => {
  if (!validToken(req)) return res.status(403).send('Invalid request token. Reload the page and try again.');
  const id = Number(req.params.id);
  if (!/^[1-9]\d{0,9}$/.test(req.params.id) || !Number.isSafeInteger(id) || id > 2147483647) return res.sendStatus(404);
  const db = req.app.locals.localInquiriesDb;
  try {
    let changed;
    if (db) changed = await completeInquiry(db, id);
    else {
      const item = examples.find(entry => entry.inquiry_id === id && ACTIVE.includes(entry.inquiry_status));
      changed = Boolean(item);
      if (item) { item.inquiry_status = 'Closed'; item.reviewed_at = new Date(); }
    }
    if (!changed) return res.status(404).render('errors/message', { title: 'Inquiry unavailable', message: 'This inquiry is no longer active or could not be found.' });
    return res.redirect(303, '/admin/partner-inquiries?tab=past');
  } catch (error) {
    console.error('Inquiry completion failed:', error.code || error.name);
    return res.status(503).render('errors/message', { title: 'Inquiry not updated', message: 'The inquiry could not be marked complete. Please try again.' });
  }
});
module.exports = router;
