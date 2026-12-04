const session = require('express-session');
const { createHmac, randomBytes, timingSafeEqual } = require('node:crypto');
const { normalizeEmail, validEmail, verifyPassword } = require('./passwords');
const { accountIdentity } = require('./admin-access');

const cookieName = '__Host-srca.sid';
const cookieOptions = { path: '/', secure: true, httpOnly: true, sameSite: 'lax' };
const lifetime = 8 * 60 * 60 * 1000;

class PostgresSessionStore extends session.Store {
  constructor(db) { super(); this.db = db; }
  get(sid, done) {
    this.db('public.auth_session').where({ sid }).where('expires_at', '>', this.db.fn.now()).first('sess')
      .then(row => done(null, row?.sess || null), done);
  }
  expires(sess) { return new Date(Math.min(new Date(sess.cookie.expires).getTime(), sess.authExpiresAt || Infinity)); }
  set(sid, sess, done) {
    this.db('public.auth_session').insert({ sid, sess, expires_at: this.expires(sess) }).onConflict('sid')
      .merge(['sess', 'expires_at']).then(() => done(), done);
  }
  touch(sid, sess, done) {
    this.db('public.auth_session').where({ sid }).update({ expires_at: this.expires(sess) }).then(() => done(), done);
  }
  destroy(sid, done) { this.db('public.auth_session').where({ sid }).delete().then(() => done(), done); }
}

function csrfFor(req) { return req.session.authCsrf ||= randomBytes(32).toString('hex'); }
function validCsrf(req) {
  const value = req.body?.auth_csrf || req.get('X-Auth-CSRF');
  return typeof value === 'string' && /^[a-f0-9]{64}$/.test(value) && typeof req.session?.authCsrf === 'string'
    && timingSafeEqual(Buffer.from(value, 'hex'), Buffer.from(req.session.authCsrf, 'hex'));
}
function sameOrigin(req, origin) {
  const supplied = req.get('Origin');
  if (supplied !== undefined) return supplied === origin;
  const referer = req.get('Referer');
  if (!/^https:\/\/[^/?#]/i.test(referer || '') || /[\s\\]/.test(referer)) return false;
  try { const url = new URL(referer); return !url.username && !url.password && url.origin === origin; }
  catch { return false; }
}
function protectedPath(path) { return /^\/(?:login|logout|signup|accept-invitation|admin|field|field-reports|photos|profile|my-projects|dev)(?:\/|$)/i.test(path); }
function unavailable(res) {
  return res.status(503).render('errors/message', { title: 'Sign-in unavailable', message: 'Sign-in is temporarily unavailable. Please try again later.' });
}

function createProductionAuth({ db, env = process.env, app }) {
  let configured = false;
  let sessions;
  const issues = [];
  try {
    let origin;
    try { origin = new URL(env.AUTH_ORIGIN); } catch { /* Report only the invalid setting. */ }
    const cidrs = (env.AUTH_TRUSTED_PROXY_CIDRS || '').split(',').map(value => value.trim()).filter(Boolean);
    if (!db) issues.push('database_not_configured');
    if (env.AUTH_ENABLED !== 'true') issues.push('auth_enabled_invalid');
    if (!/^[a-f0-9]{64}$/i.test(env.SESSION_SECRET || '')) issues.push('session_secret_invalid');
    if (!origin || origin.protocol !== 'https:' || origin.origin !== env.AUTH_ORIGIN) issues.push('auth_origin_invalid');
    if (!cidrs.length || !cidrs.every(value => /^(?:\d{1,3}\.){3}\d{1,3}\/(?:[1-9]|[12]\d|3[0-2])$/.test(value))) issues.push('trusted_proxy_cidrs_invalid');
    if (!issues.length) {
      // nginx connects over loopback; only the ALB subnet CIDRs may precede it.
      app.set('trust proxy', ['loopback', ...cidrs]);
      sessions = session({ name: cookieName, secret: env.SESSION_SECRET, store: new PostgresSessionStore(db),
        resave: false, saveUninitialized: false, rolling: false, cookie: { ...cookieOptions, maxAge: 30 * 60 * 1000 } });
      configured = true;
    }
  } catch { issues.push('auth_initialization_failed'); }
  if (!configured && app.get('env') === 'production') {
    console.error('Production authentication configuration invalid:', issues.join(', '));
  }
  app.locals.productionAuthService = configured ? { throttle: (email, ip) => throttleLogin(db, env.SESSION_SECRET, email, ip),
    throttleAccessRequest: (email, ip) => throttleLogin(db, env.SESSION_SECRET, email, ip, 'signup:'),
    origin: env.AUTH_ORIGIN,
    newDiagnostic: () => {
      if (env.AUTH_DIAGNOSTICS !== 'true') return () => {};
      const id = randomBytes(8).toString('hex');
      return stage => console.info('Production sign-in diagnostic:', id, stage);
    } } : null;
  return function productionAuth(req, res, next) {
    res.locals.productionMode = req.app.get('env') === 'production';
    res.locals.productionAuth = false;
    res.locals.authCsrf = null;
    if (!res.locals.productionMode) return next();
    if (/^\/dev(?:\/|$)/i.test(req.path)) return res.sendStatus(404);
    if (protectedPath(req.path)) res.set('Cache-Control', 'private, no-store');
    if (!configured) return protectedPath(req.path) ? unavailable(res) : next();
    if (protectedPath(req.path)) {
      if (!req.secure) return res.status(400).send('HTTPS is required.');
      if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method) && !sameOrigin(req, env.AUTH_ORIGIN)) return res.sendStatus(403);
    }
    return sessions(req, res, async error => {
      try {
        if (error) throw error;
        res.locals.productionAuth = true;
        if (req.session.userId) {
          const user = await accountIdentity(db, req.session.userId, { production: true });
          if (!user || user.credential_version !== req.session.credentialVersion || !Number.isSafeInteger(req.session.authExpiresAt) || Date.now() >= req.session.authExpiresAt) {
            await new Promise((resolve, reject) => req.session.destroy(err => err ? reject(err) : resolve()));
            res.clearCookie(cookieName, cookieOptions);
            return protectedPath(req.path) ? res.redirect(303, '/login') : next();
          }
          req.user = user;
          const identity = { userId: user.user_id, firstName: user.first_name, lastName: user.last_name,
            email: user.email, role: user.roles.join(', '), roles: user.roles, permissions: user.permissions };
          res.locals.authUser = identity;
          if (user.permissions.includes('Access admin workspace')) res.locals.demoUser = identity;
          if (user.permissions.includes('Submit field reports')) res.locals.fieldUser = identity;
          if (user.permissions.includes('View assigned projects') && !res.locals.demoUser && !res.locals.fieldUser) res.locals.viewerUser = identity;
        }
        if (req.user || /^\/(?:login|logout|signup|accept-invitation)\/?$/i.test(req.path)) res.locals.authCsrf = csrfFor(req);
        res.locals.fieldOfflineScope = userOfflineScope(req);
        // URL-encoded admin/project/profile forms have a token in their body.
        // JSON and binary CMS requests send the same token in a header.
        if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method) &&
            (/^\/(?:field\/)?profile\/?$/i.test(req.path) || /^\/admin\/(?:content|projects)(?:\/|$)/i.test(req.path)) && !validCsrf(req)) return res.sendStatus(403);
        return next();
      } catch (error) {
        console.error('Production authentication unavailable:', error.code || error.name);
        return protectedPath(req.path) ? unavailable(res) : next();
      }
    });
  };
}
function userOfflineScope(req) {
  return req.user?.permissions.includes('Submit field reports') ? `user-${req.user.user_id}` : null;
}

// Atomic counters in PostgreSQL provide one budget across every app instance.
async function throttleLogin(db, secret, email, ip, namespace = '') {
  const keys = [['ip', ip, 50], ['email', email, 10]];
  for (const [kind, value, limit] of keys) {
    const bucket = createHmac('sha256', secret).update(`${namespace}${kind}:${value}`).digest('hex');
    const result = await db.raw(`INSERT INTO public.auth_login_limit (bucket, window_start, attempts) VALUES (?, CURRENT_TIMESTAMP, 1)
      ON CONFLICT (bucket) DO UPDATE SET
        attempts = CASE WHEN auth_login_limit.window_start <= CURRENT_TIMESTAMP - interval '15 minutes' THEN 1 ELSE auth_login_limit.attempts + 1 END,
        window_start = CASE WHEN auth_login_limit.window_start <= CURRENT_TIMESTAMP - interval '15 minutes' THEN CURRENT_TIMESTAMP ELSE auth_login_limit.window_start END
      RETURNING attempts`, [bucket]);
    if (result.rows[0].attempts > limit) return false;
  }
  return true;
}
async function authenticate(db, email, password, diagnostic = () => {}) {
  email = normalizeEmail(email);
  if (!validEmail(email)) diagnostic('invalid_email_input');
  if (typeof password !== 'string') diagnostic('invalid_password_input_type');
  else if (password.length > 128 || password.includes('\0')) diagnostic('invalid_password_input_constraints');
  diagnostic('credential_lookup');
  const row = validEmail(email) ? await db('public.user_account as u')
    .join('public.account_password as p', 'p.user_id', 'u.user_id')
    .whereRaw('lower(btrim(u.email)) = ?', [email]).where({ 'u.account_status': 'Active' }).whereNull('u.removed_at')
    .first('u.user_id', 'p.password_hash', 'p.credential_version') : null;
  if (!row) diagnostic('credential_not_found');
  diagnostic('password_verification');
  if (!await verifyPassword(password, row?.password_hash)) { diagnostic('password_verification_failed'); return null; }
  diagnostic('identity_lookup');
  const user = row && await accountIdentity(db, row.user_id, { production: true });
  if (!user) { diagnostic('identity_not_found'); return null; }
  if (user.credential_version !== row.credential_version) { diagnostic('credential_version_mismatch'); return null; }
  diagnostic('identity_verified');
  return user;
}
module.exports = { createProductionAuth, PostgresSessionStore, csrfFor, validCsrf, sameOrigin, throttleLogin, authenticate,
  cookieName, cookieOptions, lifetime, unavailable };
