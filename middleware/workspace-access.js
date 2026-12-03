const accessDenied = require('./access-denied');

module.exports = function workspaceAccess(req, res, next) {
  res.set('Cache-Control', 'no-store');

  if (res.locals.localDemo) {
    const path = req.originalUrl.split('?')[0];
    if (path.startsWith('/profile') && (res.locals.demoUser || res.locals.fieldUser || res.locals.viewerUser)) return next();
    if (path.startsWith('/field') && (res.locals.fieldUser || res.locals.demoUser)) return next();
    if (path.startsWith('/admin/users') && res.locals.demoUser && res.locals.demoUser.role !== 'Admin' && !res.locals.demoUser.permissions.includes('Manage access')) return accessDenied(req, res);
    if (res.locals.demoUser) return next();
    if (res.locals.fieldUser || res.locals.viewerUser) return accessDenied(req, res);
    return res.redirect('/login');
  }

  return res.status(503).render('errors/message', {
    title: 'Workspace unavailable',
    message: 'Staff workspaces will be available after secure sign-in and data storage are implemented.'
  });
};
