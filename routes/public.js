const express = require('express');
const { account, cookieName } = require('../middleware/demo-session');
const { readContent, uploadedPhotoPath, uploadPrefix, isPublishedPhoto } = require('../services/page-content');
const router = express.Router();

for (const [url, pageKey, view, title] of [
  ['/', 'home', 'public/home', 'Home'],
  ['/about', 'about', 'public/about', 'About'],
  ['/get-involved', 'involved', 'public/get-involved', 'Get Involved']
]) {
  router.get(url, (req, res) => {
    const publishedContent = res.locals.localDemo ? readContent()[pageKey] : undefined;
    res.render(view, { title, publishedContent });
  });
}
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
  return res.status(error ? 401 : 200).render('auth/login', { title: 'Admin Login', error });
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
  if (email !== account.email || password !== 'test123456789') {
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
