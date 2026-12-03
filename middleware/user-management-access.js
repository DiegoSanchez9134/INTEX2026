const { hasPermission } = require('../services/access-control');

// This adapter must receive an ID from a real server-side authentication
// implementation. Never derive getVerifiedUserId from request parameters,
// headers, form values, or an unverified client-side identity.
function createVerifiedUserAccess({ db, getVerifiedUserId }) {
  if (!db || typeof getVerifiedUserId !== 'function') throw new Error('A database and verified identity resolver are required.');
  return async function verifiedUserAccess(req, res, next) {
    res.set('Cache-Control', 'no-store');
    try {
      const id = await getVerifiedUserId(req);
      if (!Number.isSafeInteger(id) || id < 1 || !req.session) return res.status(401).render('errors/message', { title: 'Sign-in required', message: 'Sign in to manage user accounts.' });
      if (!await hasPermission(db, id, 'Manage access')) return res.status(403).render('errors/message', { title: 'Access denied', message: 'Your account does not have permission to manage users.' });
      req.userManagementContext = { db, actor: { id, source: 'verified' } };
      return next();
    } catch (error) { return next(error); }
  };
}
module.exports = { createVerifiedUserAccess };
