const express = require('express');
const { account, cookieName } = require('../middleware/demo-session');
const { readContent, uploadedPhotoPath, uploadPrefix } = require('../services/page-content');
const { readPublishedContent } = require('../services/cms-content');
const { listPillars, saveInquiry, InquiryError } = require('../services/inquiries');
const { countries, inquiryTypes, supportTypes, InquiryValidationError, validateInquiry } = require('../services/public-inquiry-validation');
const { tokenFor, validToken } = require('./inquiries');
const { localAdminDatabase, authenticateAnyAccount, accountIdentity, parseRequest, requestAdmin, REQUEST_ROLES } = require('../services/admin-access');
const { readWorkerInvitation, acceptWorkerInvitation } = require('../services/worker-invitations');
const productionAuth = require('../services/production-auth');
const { normalizeEmail, validEmail } = require('../services/passwords');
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
// The public form uses its own session token and origin checks before accepting submissions.
function inquiryAccess(req, res) {
  if (res.locals.localDemo && req.app.locals.localInquiriesDb) {
    return { db: req.app.locals.localInquiriesDb, local: true };
  }
  if (process.env.PUBLIC_INQUIRIES_ENABLED !== 'true' || !req.app.locals.db) return {};
  const origin = process.env.PUBLIC_INQUIRY_ORIGIN;
  try {
    const url = new URL(origin);
    // Require a single serialized HTTP(S) origin, without credentials or a path.
    if (!['https:', 'http:'].includes(url.protocol) || url.origin !== origin) return {};
    return { db: req.app.locals.db, origin };
  } catch { return {}; }
}

function matchesInquiryOrigin(req, origin) {
  const supplied = req.get('Origin');
  if (supplied !== undefined) return supplied === origin;
  const referer = req.get('Referer');
  if (typeof referer !== 'string' || !/^https?:\/\/[^/?#]/i.test(referer) || /[\s\\]/.test(referer)) return false;
  try {
    const url = new URL(referer);
    return !url.username && !url.password && url.origin === origin;
  } catch { return false; }
}

// Keep the submitted answers on the form if validation fails.
async function renderInquiry(req, res, status, inquiryStatus, answers = {}, fieldErrors = {}) {
  res.set('Cache-Control', 'no-store');
  const publishedContent = await pageContent(req, res, 'involved');
  let inquiryCsrf = null;
  let inquiryEnabled = false;
  let pillarOptions = [];
  const access = inquiryAccess(req, res);
  if (access.db) {
    try {
      const pillars = await listPillars(access.db);
      pillarOptions = pillars.map(pillar => [String(pillar.pillar_id), pillar.pillar_name]);
      if (access.local) inquiryCsrf = tokenFor(req);
      inquiryEnabled = true;
    } catch (error) {
      console.error('Inquiry form unavailable:', error.code || error.name);
    }
  }
  return res.status(status).render('public/get-involved', {
    title: 'Get Involved', publishedContent, inquiryStatus, answers, fieldErrors,
    inquiryTypes, countries, pillarOptions, supportTypes, inquiryCsrf, inquiryEnabled,
  });
}

router.get('/get-involved', (req, res) => {
  const message = req.query.sent === '1' ? 'Thank you for reaching out to SRCA! We received your inquiry and will follow up at the email address you provided.' : undefined;
  return renderInquiry(req, res, 200, message);
});

// Validate and save a public inquiry, then send it through the screening queue.
router.post(['/get-involved', '/get-involved/inquiries'], async (req, res) => {
  res.set('Cache-Control', 'no-store');
  const answers = req.body ?? {};
  const { db, local, origin } = inquiryAccess(req, res);
  const ajax = req.get('X-Requested-With') === 'XMLHttpRequest';
  const errorResponse = (status, message, fields) => ajax
    ? res.status(status).json({ error: message, fields })
    : renderInquiry(req, res, status, message, answers, fields);
  if (!db) return errorResponse(503, 'Inquiry submissions are temporarily unavailable. Please try again later.');
  if (local && !validToken(req)) return errorResponse(403, 'Your form expired. Please try again.');
  if (!local && !matchesInquiryOrigin(req, origin)) return errorResponse(403, 'Reload the form on the SRCA website and try again.');

  try {
    const pillars = await listPillars(db);
    const inquiry = validateInquiry(answers, new Set(pillars.map(pillar => String(pillar.pillar_id))));
    await saveInquiry(db, null, inquiry, { publicSubmission: true });
    if (ajax) return res.json({ ok: true });
    return res.redirect(303, '/get-involved?sent=1#inquiry');
  } catch (error) {
    if (error instanceof InquiryValidationError) return errorResponse(422, error.message, error.fields);
    if (error instanceof InquiryError && error.message === 'One or more selected pillars no longer exist.') {
      return errorResponse(422, 'Check the highlighted field.', { pillars: error.message });
    }
    console.error('Inquiry save failed:', error.code || error.name);
    return errorResponse(503, 'We could not save your inquiry. Please try again later.');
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

router.get('/privacy', async (req, res) => {
  const publishedContent = await pageContent(req, res, 'privacy');
  return res.render('public/privacy', { title: 'Privacy', publishedContent });
});
// Sign-in and invitation setup share the account system used by the workspaces.
function renderLogin(res, error, fieldSignIn) {
  if (fieldSignIn) {
    return res.status(error ? 401 : 200).render('field/sign-in', { title: 'Field sign-in', error });
  }
  const password = process.env.LOCAL_DEMO_PASSWORD;
  const demoAutofill = res.locals.localDemo && process.env.LOCAL_DEMO_AUTOFILL === 'true' && password
    ? { email: account.email, password } : null;
  return res.status(error ? 401 : 200).render('auth/login', { title: 'Admin Login', error, demoAutofill });
}

router.get('/login', (req, res) => {
  res.set('Cache-Control', 'no-store');
  const fieldSignIn = req.query.returnTo === '/field' && (res.locals.localDemo || res.locals.fieldLanPreview || res.locals.productionAuth);
  if (fieldSignIn && res.locals.fieldLanPreview && req.session.fieldPreview) return res.redirect('/field');
  if (fieldSignIn && (res.locals.demoUser || res.locals.fieldUser)) return res.redirect('/field');
  if (res.locals.demoUser) return res.redirect('/admin');
  if (res.locals.fieldUser) return res.redirect('/field');
  if (res.locals.viewerUser) return res.redirect('/my-projects');
  return renderLogin(res, undefined, fieldSignIn);
});

function startLocalSession(req, res, next, identity, destination) {
  return req.session.regenerate(error => {
    if (error) return next(error);
    Object.assign(req.session, identity);
    req.session.save(saveError => {
      if (saveError) return next(saveError);
      return res.redirect(303, destination);
    });
  });
}

router.post('/login', async (req, res, next) => {
  res.set('Cache-Control', 'no-store');
  if (res.locals.productionMode) {
    if (!res.locals.productionAuth) return productionAuth.unavailable(res);
    const diagnostic = req.app.locals.productionAuthService.newDiagnostic();
    diagnostic('login_handler');
    if (!productionAuth.validCsrf(req)) { diagnostic('csrf_failed'); return res.status(403).send('This form expired. Reload the page and try again.'); }
    try {
      const email = normalizeEmail(req.body?.email);
      diagnostic('throttle');
      if (!await req.app.locals.productionAuthService.throttle(email, req.ip)) {
        diagnostic('throttled');
        res.set('Retry-After', '900');
        return res.status(429).render('auth/login', { title: 'Log In', error: 'Unable to sign in. Please try again later.', demoAutofill: null });
      }
      const user = await productionAuth.authenticate(req.app.locals.db, email, req.body?.password, diagnostic);
      if (!user || !user.permissions.some(p => ['Access admin workspace', 'Submit field reports', 'View assigned projects'].includes(p))) {
        diagnostic(user ? 'workspace_permission_missing' : 'authentication_failed');
        return renderLogin(res, 'Email or password is incorrect.', req.body?.returnTo === '/field');
      }
      diagnostic('session_regenerate');
      await new Promise((resolve, reject) => req.session.regenerate(error => error ? reject(error) : resolve()));
      Object.assign(req.session, { userId: user.user_id, credentialVersion: user.credential_version, authExpiresAt: Date.now() + productionAuth.lifetime });
      req.session.cookie.maxAge = productionAuth.lifetime;
      await new Promise((resolve, reject) => req.session.save(error => error ? reject(error) : resolve()));
      diagnostic('session_saved');
      const destination = req.body?.returnTo === '/field' && user.permissions.includes('Submit field reports') ? '/field'
        : user.permissions.includes('Access admin workspace') ? '/admin'
        : user.permissions.includes('Submit field reports') ? '/field' : '/my-projects';
      return res.redirect(303, destination);
    } catch (error) {
      diagnostic('exception');
      console.error('Production sign-in failed:', error.code || error.name);
      if (req.session?.userId) {
        await new Promise(resolve => req.session.destroy(() => resolve()));
        res.clearCookie(productionAuth.cookieName, productionAuth.cookieOptions);
      }
      return productionAuth.unavailable(res);
    }
  }
  if (res.locals.fieldLanPreview && req.body?.returnTo === '/field' && req.body?.preview === '1') {
    return startLocalSession(req, res, next, { fieldPreview: true }, '/field');
  }
  if (!res.locals.localDemo) return res.sendStatus(404);

  const { email, password, returnTo } = req.body || {};
  const fieldSignIn = returnTo === '/field';
  const localPassword = process.env.LOCAL_DEMO_AUTOFILL === 'true' && process.env.LOCAL_DEMO_PASSWORD;
  let bootstrap = email === account.email && (password === 'test123456789' || (localPassword && password === localPassword));
  const db = localAdminDatabase(req.app);
  let userId = null;
  let identity = null;
  // Once the demo address has a database credential, its account and role
  // must be checked like any other account instead of bypassing authorization.
  if (bootstrap && db && await db.schema.withSchema('public').hasTable('local_admin_credential')) {
    const credential = await db('user_account as account')
      .join('local_admin_credential as credential', 'credential.user_id', 'account.user_id')
      .whereRaw('lower(account.email) = ?', [account.email.toLowerCase()]).first('account.user_id');
    if (credential) bootstrap = false;
  }
  if (!bootstrap && db) {
    userId = await authenticateAnyAccount(db, email, password);
    if (userId) identity = await accountIdentity(db, userId);
  }
  if (!bootstrap && (!identity || !identity.permissions.some(p => ['Access admin workspace', 'Submit field reports', 'View assigned projects'].includes(p)))) {
    return renderLogin(res, 'Email or password is incorrect.', fieldSignIn);
  }

  const sessionIdentity = bootstrap ? { demoAdmin: true } : { adminUserId: userId };
  const destination = bootstrap ? (fieldSignIn ? '/field' : '/admin')
    : fieldSignIn && identity.permissions.includes('Submit field reports') ? '/field'
    : identity.permissions.includes('Access admin workspace') ? '/admin'
    : identity.permissions.includes('Submit field reports') ? '/field' : '/my-projects';
  return startLocalSession(req, res, next, sessionIdentity, destination);
});

router.post('/logout', (req, res, next) => {
  if (res.locals.productionMode) {
    if (!res.locals.productionAuth) return productionAuth.unavailable(res);
    if (!productionAuth.validCsrf(req)) return res.sendStatus(403);
    return req.session.destroy(error => {
      if (error) return productionAuth.unavailable(res);
      res.clearCookie(productionAuth.cookieName, productionAuth.cookieOptions);
      return res.redirect(303, '/login');
    });
  }
  if (!res.locals.localDemo && !res.locals.fieldLanPreview) return res.sendStatus(404);

  return req.session.destroy(error => {
    if (error) return next(error);
    res.clearCookie(cookieName, { sameSite: 'strict' });
    res.redirect(303, req.body?.returnTo === '/field' ? '/login?returnTo=%2Ffield' : '/login');
  });
});

function renderSignup(req, res, status = 200, message, values = {}) {
  res.set('Cache-Control', 'no-store');
  return res.status(status).render('auth/signup', {
    title: 'Request Access', message, values,
    enabled: Boolean(res.locals.productionAuth || (res.locals.localDemo && localAdminDatabase(req.app))),
    setupAfterApproval: Boolean(res.locals.productionAuth),
  });
}

router.get('/signup', (req, res) => {
  if (!req.session?.accessRequestReceived) return renderSignup(req, res);
  delete req.session.accessRequestReceived;
  return renderSignup(req, res, 200, 'Thank you for requesting access. If approved, an administrator will email you a link to set up your password.');
});

function renderWorkerSetup(res, status, { worker = null, token = null, error = null } = {}) {
  // Production tokens are URL fragments, which browsers never include in a
  // Referer. Allow same-origin form submissions to send their Origin header.
  res.set({ 'Cache-Control': 'no-store', 'Referrer-Policy': res.locals.productionAuth ? 'same-origin' : 'no-referrer' });
  return res.status(status).render('auth/worker-setup', { title: 'Set up your account', worker, token, error });
}

router.get('/accept-invitation', async (req, res) => {
  if (res.locals.productionMode) {
    return renderWorkerSetup(res, 200);
  }
  const db = res.locals.localDemo && localAdminDatabase(req.app);
  const { token } = req.query;
  if (!token) return renderWorkerSetup(res, 200);
  const worker = db && await readWorkerInvitation(db, token);
  if (!worker) return renderWorkerSetup(res, 410);
  return renderWorkerSetup(res, 200, { worker, token });
});

router.post('/accept-invitation/inspect', async (req, res) => {
  if (!res.locals.productionAuth) return res.sendStatus(404);
  res.set({ 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
  if (!require('../services/production-auth').validCsrf(req)) return res.sendStatus(403);
  if (!await req.app.locals.productionAuthService.throttle(`setup-inspect:${req.ip}`, req.ip)) return res.set('Retry-After','900').sendStatus(429);
  const worker = await require('../services/production-accounts').readSetupInvitation(req.app.locals.db, req.body?.token);
  return worker ? res.json({ email: worker.email }) : res.status(410).json({ error: 'This setup link is invalid or expired. Ask your administrator for a new link.' });
});

router.post('/accept-invitation', async (req, res, next) => {
  if (res.locals.productionMode) {
    if (!require('../services/production-auth').validCsrf(req)) return res.sendStatus(403);
    const { token, password, confirmPassword } = req.body || {};
    const accounts = require('../services/production-accounts');
    if (!require('../services/passwords').validPassword(password) || password !== confirmPassword) {
      const worker = await accounts.readSetupInvitation(req.app.locals.db, token);
      return renderWorkerSetup(res, worker ? 422 : 410, { worker, token: worker ? token : null, error: 'Enter matching passwords between 15 and 128 characters.' });
    }
    if (!await req.app.locals.productionAuthService.throttle(`setup:${req.ip}`, req.ip)) return res.set('Retry-After', '900').sendStatus(429);
    if (!await accounts.acceptSetupInvitation(req.app.locals.db, token, password)) return renderWorkerSetup(res, 410);
    return res.redirect(303, '/login?setup=1');
  }
  res.set({ 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
  const db = res.locals.localDemo && localAdminDatabase(req.app);
  if (!db) return renderWorkerSetup(res, 410);
  const { token, password, confirmPassword } = req.body || {};
  if (typeof password !== 'string' || password.length < 12 || password.length > 128 || password !== confirmPassword) {
    const worker = await readWorkerInvitation(db, token);
    if (!worker) return renderWorkerSetup(res, 410);
    return renderWorkerSetup(res, 422, { worker, token, error: 'Enter matching passwords between 12 and 128 characters.' });
  }
  const workerId = await acceptWorkerInvitation(db, token, password);
  if (!workerId) return renderWorkerSetup(res, 410);
  const identity = await accountIdentity(db, workerId);
  const destination = identity.permissions.includes('Access admin workspace') ? '/admin'
    : identity.permissions.includes('Submit field reports') ? '/field' : '/my-projects';
  return startLocalSession(req, res, next, { adminUserId: workerId }, destination);
});

router.post('/signup', async (req, res) => {
  if (res.locals.productionMode) {
    if (!res.locals.productionAuth || !productionAuth.validCsrf(req)) return res.sendStatus(403);
    const value = key => typeof req.body?.[key] === 'string' ? req.body[key].trim() : '';
    const values = {
      first_name: value('first_name'), last_name: value('last_name'),
      email: normalizeEmail(value('email')), requested_role: value('requested_role'),
    };
    if (!await req.app.locals.productionAuthService.throttleAccessRequest(values.email.slice(0, 254), req.ip)) {
      return renderSignup(req, res.set('Retry-After', '900'), 429, 'Too many requests. Please try again later.', values);
    }
    const namesValid = [values.first_name, values.last_name].every(name => name.length > 0 && name.length <= 120 && !name.includes('\0'));
    if (!namesValid || !validEmail(values.email) || !REQUEST_ROLES.includes(values.requested_role)) {
      return renderSignup(req, res, 422, 'Enter your name, a valid email, and a requested role.', values);
    }
    await require('../services/production-accounts').createAccessRequest(req.app.locals.db, values);
    req.session.accessRequestReceived = true;
    return res.redirect(303, '/signup');
  }
  const db = localAdminDatabase(req.app);
  if (!res.locals.localDemo || !db) return res.sendStatus(503);
  const request = parseRequest(req.body);
  if (!request) return renderSignup(req, res, 400, 'Enter your name, a valid email, a requested role, and a password with at least 12 characters.', {
    first_name: typeof req.body?.first_name === 'string' ? req.body.first_name : '',
    last_name: typeof req.body?.last_name === 'string' ? req.body.last_name : '',
    email: typeof req.body?.email === 'string' ? req.body.email : '',
    requested_role: typeof req.body?.requested_role === 'string' ? req.body.requested_role : '',
  });

  const { first_name, last_name, email, requested_role } = request;
  try {
    if (email !== account.email) await requestAdmin(db, request);
  } catch (error) {
    if (error.code !== '55P03' && error.name !== 'KnexTimeoutError') throw error;
    return renderSignup(req, res, 503,
      'The database is busy. Please enter your password again and retry in a moment.',
      { first_name, last_name, email, requested_role });
  }
  return renderSignup(req, res, 200, 'Thanks for requesting access. Please wait for an administrator to review your request. You can sign in once it’s approved.');
});
module.exports = router;
