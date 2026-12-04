const session = require('express-session');
const { localAdminDatabase, accountIdentity } = require('../services/admin-access');
const { randomBytes } = require('node:crypto');

const cookieName = 'srca.demo';
const account = Object.freeze({
  firstName: 'Test',
  lastName: 'Tester',
  email: 'test@test.com',
  role: 'Admin'
});

let localSession;
function getLocalSession() {
  return localSession ||= session({
    name: cookieName,
    secret: randomBytes(32).toString('hex'),
    resave: false,
    saveUninitialized: false,
    cookie: { httpOnly: true, sameSite: 'strict', maxAge: 8 * 60 * 60 * 1000 }
  });
}

// Local sessions are limited to the development and field preview paths below.
function demoSession(req, res, next) {
  const address = req.socket.remoteAddress;
  const loopback = ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(address);
  res.locals.localDemo = req.app.get('env') === 'development' && loopback;
  const ipv4 = address?.replace(/^::ffff:/, '') || '';
  const privateNetwork = /^(?:10\.|192\.168\.|172\.(?:1[6-9]|2[0-9]|3[01])\.)/.test(ipv4);
  res.locals.fieldLanPreview = req.app.get('env') === 'development'
    && process.env.LOCAL_FIELD_LAN_PREVIEW === 'true' && privateNetwork;
  res.locals.demoUser = null;
  res.locals.fieldUser = null;
  res.locals.viewerUser = null;
  res.locals.fieldPreview = false;
  if (!res.locals.localDemo && !res.locals.fieldLanPreview) return next();

  return getLocalSession()(req, res, error => {
    if (error) return next(error);
    if (res.locals.fieldLanPreview) {
      res.locals.fieldPreview = Boolean(req.session.fieldPreview);
      return next();
    }
    if (req.session.demoAdmin) {
      res.locals.demoUser = account;
      return next();
    }

    const db = localAdminDatabase(req.app);
    const fieldWorker = Boolean(req.session.fieldUserId);
    const userId = fieldWorker ? req.session.fieldUserId : req.session.adminUserId;
    if (!db || !userId) return next();
    // Reload the account so changed roles and permissions take effect on the next request.
    accountIdentity(db, userId).then(user => {
      if (user) {
        const identity = {
          userId: user.user_id, firstName: user.first_name, lastName: user.last_name,
          email: user.email, role: user.roles.join(', '), roles: user.roles, permissions: user.permissions,
        };
        if (user.permissions.includes('Access admin workspace')) res.locals.demoUser = identity;
        if (user.permissions.includes('Submit field reports')) res.locals.fieldUser = identity;
        if (user.permissions.includes('View assigned projects') && user.roles.some(role => role === 'Partner' || role === 'Donor')) res.locals.viewerUser = identity;
      }
      next();
    }).catch(next);
  });
}

module.exports = { demoSession, account, cookieName };
