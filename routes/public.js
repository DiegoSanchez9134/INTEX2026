const express = require('express');
const { account, cookieName } = require('../middleware/demo-session');
const { readContent, uploadedPhotoPath, uploadPrefix, isPublishedPhoto } = require('../services/page-content');
const router = express.Router();
const { tokenFor, validToken } = require('./inquiries');
const { listPillars, saveInquiry, InquiryError } = require('../services/inquiries');

for (const [url, pageKey, view, title] of [
  ['/', 'home', 'public/home', 'Home'],
  ['/about', 'about', 'public/about', 'About'],
  ['/get-involved', 'involved', 'public/get-involved', 'Get Involved']
]) {
  router.get(url, async (req, res) => {
    const publishedContent = res.locals.localDemo ? readContent()[pageKey] : undefined;
    let inquiryPillars = [], inquiryCsrf = null;
    if (pageKey === 'involved' && res.locals.localDemo && req.app.locals.localInquiriesDb) {
      try { inquiryPillars = await listPillars(req.app.locals.localInquiriesDb); inquiryCsrf = tokenFor(req); }
      catch (error) { console.error('Inquiry form unavailable:', error.code || error.name); }
    }
    res.render(view, { title, publishedContent, inquiryPillars, inquiryCsrf, sent: req.query.sent === '1' });
  });
}

router.post('/get-involved/inquiries', async (req, res) => {
  if (!res.locals.localDemo || !req.app.locals.localInquiriesDb) return res.status(503).json({ error: 'Inquiry submissions are currently unavailable.' });
  if (!validToken(req)) return res.status(403).json({ error: 'Your form expired. Reload the page and try again.' });
  try {
    await saveInquiry(req.app.locals.localInquiriesDb, null, req.body, { publicSubmission: true });
    if (req.get('X-Requested-With') === 'XMLHttpRequest') return res.json({ ok: true });
    return res.redirect(303, '/get-involved?sent=1#inquiry');
  } catch (error) {
    if (error instanceof InquiryError) return res.status(error.status).json({ error: error.message });
    console.error('Inquiry submission failed:', error.code || error.name);
    return res.status(503).json({ error: 'Your inquiry could not be sent. Please try again.' });
  }
});

router.get(uploadPrefix + ':filename', (req, res, next) => {
  const src = uploadPrefix + req.params.filename;
  const file = uploadedPhotoPath(src);
  if (!res.locals.localDemo || !file || (!res.locals.demoUser && !isPublishedPhoto(src))) return res.sendStatus(404);
  res.set('X-Content-Type-Options', 'nosniff');
  res.set('Cache-Control', 'no-store');
  return res.sendFile(file, error => {
    if (!error) return;
    if (error.status === 404) return res.sendStatus(404);
    return next(error);
  });
});

router.get('/privacy', (req, res) => res.render('public/privacy', { title: 'Privacy' }));
function renderLogin(res, error) {
  const password = process.env.LOCAL_DEMO_PASSWORD;
  const demoAutofill = res.locals.localDemo && process.env.LOCAL_DEMO_AUTOFILL === 'true' && password
    ? { email: account.email, password } : null;
  return res.status(error ? 401 : 200).render('auth/login', { title: 'Admin Login', error, demoAutofill });
}

router.get('/login', (req, res) => {
  res.set('Cache-Control', 'no-store');
  if (res.locals.demoUser) return res.redirect('/admin');
  return renderLogin(res);
});

router.post('/login', (req, res, next) => {
  res.set('Cache-Control', 'no-store');
  if (!res.locals.localDemo) return res.sendStatus(404);

  const { email, password } = req.body || {};
  const localPassword = process.env.LOCAL_DEMO_AUTOFILL === 'true' && process.env.LOCAL_DEMO_PASSWORD;
  if (email !== account.email || (password !== 'test123456789' && (!localPassword || password !== localPassword))) {
    return renderLogin(res, 'Email or password is incorrect.');
  }

  return req.session.regenerate(error => {
    if (error) return next(error);
    req.session.demoAdmin = true;
    req.session.save(saveError => {
      if (saveError) return next(saveError);
      res.redirect(303, '/admin');
    });
  });
});

router.post('/logout', (req, res, next) => {
  if (!res.locals.localDemo) return res.sendStatus(404);

  return req.session.destroy(error => {
    if (error) return next(error);
    res.clearCookie(cookieName, { sameSite: 'strict' });
    res.redirect(303, '/login');
  });
});

router.get(['/signup', '/accept-invitation'], (req, res) => {
  res.render('auth/signup', { title: 'Accept Invitation' });
});
module.exports = router;
