const express = require('express');
const { account, cookieName } = require('../middleware/demo-session');
const { readContent, uploadedPhotoPath, uploadPrefix } = require('../services/page-content');
const { readPublishedContent } = require('../services/cms-content');
const { countries, inquiryTypes, pillarNames, supportTypes, InquiryValidationError, validateInquiry, saveInquiry } = require('../services/inquiries');
const { localAdminDatabase, authenticateAccount, parseRequest, requestAdmin } = require('../services/admin-access');
const router = express.Router();

async function pageContent(req, res, pageKey) {
  const local = res.locals.localDemo ? readContent()[pageKey] : undefined;
  const { db } = req.app.locals;
  if (!db) return local;
  try {
    return { ...local, ...await readPublishedContent(db, pageKey) };
  } catch (error) {
    console.error('CMS content read failed:', error.code || error.name);
    return local;
  }
}

for (const [url, pageKey, view, title] of [
  ['/', 'home', 'public/home', 'Home'],
  ['/about', 'about', 'public/about', 'About']
]) {
  router.get(url, async (req, res) => {
    const publishedContent = await pageContent(req, res, pageKey);
    res.render(view, { title, publishedContent });
  });
}
async function renderInquiry(req, res, status, inquiryStatus, answers = {}, fieldErrors = {}) {
  const publishedContent = await pageContent(req, res, 'involved');
  return res.status(status).render('public/get-involved', {
    title: 'Get Involved', publishedContent, inquiryStatus, answers, fieldErrors, inquiryTypes, countries, pillarNames, supportTypes,
  });
}

router.get('/get-involved', (req, res) => {
  const message = req.query.submitted === '1' ? 'Thanks. Your inquiry was sent.' : undefined;
  return renderInquiry(req, res, 200, message);
});

router.post('/get-involved', async (req, res) => {
  res.set('Cache-Control', 'no-store');

  const answers = req.body ?? {};
  try {
    const inquiry = validateInquiry(answers);
    const { db } = req.app.locals;
    if (!db) {
      return renderInquiry(req, res, 503, 'Inquiry submissions are temporarily unavailable. Please try again later.', answers);
    }

    await saveInquiry(db, inquiry);
    return res.redirect(303, '/get-involved?submitted=1#inquiry');
  } catch (error) {
    if (error instanceof InquiryValidationError) {
      return renderInquiry(req, res, 422, error.message, answers, error.fields);
    }
    if (error.code === '23514' && error.constraint === 'inquiry_check') {
      return renderInquiry(req, res, 422, 'Check the highlighted field.', answers, {
        giving_range_min: 'The minimum giving amount must be at most the maximum.',
      });
    }

    console.error('Inquiry save failed:', error.code || error.name);
    return renderInquiry(req, res, 503, 'We could not save your inquiry. Please try again later.', answers);
  }
});

router.get(uploadPrefix + ':filename', async (req, res, next) => {
  const src = uploadPrefix + req.params.filename;
  const file = uploadedPhotoPath(src);
  if (!res.locals.localDemo || !file) return res.sendStatus(404);
  if (!res.locals.demoUser) {
    const pages = await Promise.all(['home', 'about'].map(key => pageContent(req, res, key)));
    if (!pages.some(page => Object.values(page ?? {}).some(value => value?.src === src))) {
      return res.sendStatus(404);
    }
  }
  res.set('X-Content-Type-Options', 'nosniff');
  res.set('Cache-Control', 'no-store');
  return res.sendFile(file, error => {
    if (!error) return;
    if (error.status === 404) return res.sendStatus(404);
    return next(error);
  });
});

router.get('/privacy', (req, res) => res.render('public/privacy', { title: 'Privacy' }));
function renderLogin(res, error, fieldSignIn) {
  if (fieldSignIn) {
    return res.status(error ? 401 : 200).render('field/sign-in', { title: 'Field sign-in', error });
  }
  return res.status(error ? 401 : 200).render('auth/login', { title: 'Admin Login', error });
}

router.get('/login', (req, res) => {
  res.set('Cache-Control', 'no-store');
  const fieldSignIn = req.query.returnTo === '/field' && res.locals.localDemo;
  if (fieldSignIn && (res.locals.demoUser || res.locals.fieldUser)) return res.redirect('/field');
  if (res.locals.demoUser) return res.redirect('/admin');
  return renderLogin(res, undefined, fieldSignIn);
});

router.post('/login', async (req, res, next) => {
  res.set('Cache-Control', 'no-store');
  if (!res.locals.localDemo) return res.sendStatus(404);

  const { email, password, returnTo } = req.body || {};
  const fieldSignIn = returnTo === '/field';
  const bootstrap = email === account.email && password === 'test123456789';
  const db = localAdminDatabase(req.app);
  let userId = null;
  let workerId = null;
  if (!bootstrap && db) {
    userId = await authenticateAccount(db, email, password);
    if (!userId && fieldSignIn) workerId = await authenticateAccount(db, email, password, true);
  }
  if (!bootstrap && !userId && !workerId) {
    return renderLogin(res, 'Email or password is incorrect.', fieldSignIn);
  }

  return req.session.regenerate(error => {
    if (error) return next(error);
    if (bootstrap) req.session.demoAdmin = true;
    else if (workerId) req.session.fieldUserId = workerId;
    else req.session.adminUserId = userId;
    req.session.save(saveError => {
      if (saveError) return next(saveError);
      res.redirect(303, fieldSignIn ? '/field' : '/admin');
    });
  });
});

router.post('/logout', (req, res, next) => {
  if (!res.locals.localDemo) return res.sendStatus(404);

  return req.session.destroy(error => {
    if (error) return next(error);
    res.clearCookie(cookieName, { sameSite: 'strict' });
    res.redirect(303, req.body?.returnTo === '/field' ? '/login?returnTo=%2Ffield' : '/login');
  });
});

function renderSignup(req, res, status = 200, message) {
  res.set('Cache-Control', 'no-store');
  return res.status(status).render('auth/signup', {
    title: 'Request Admin Access', message,
    enabled: Boolean(res.locals.localDemo && localAdminDatabase(req.app)),
  });
}

router.get(['/signup', '/accept-invitation'], (req, res) => renderSignup(req, res));

router.post('/signup', async (req, res) => {
  const db = localAdminDatabase(req.app);
  if (!res.locals.localDemo || !db) return res.sendStatus(503);
  const request = parseRequest(req.body);
  if (!request) return renderSignup(req, res, 400, 'Enter your name, a valid email, and a password with at least 12 characters.');

  if (request.email !== account.email) await requestAdmin(db, request);
  return renderSignup(req, res, 200, 'If the email is eligible, an administrator can review your request. You can sign in after approval.');
});
module.exports = router;
