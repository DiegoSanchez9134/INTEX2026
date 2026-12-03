module.exports = function workspaceAccess(req, res, next) {
  res.set('Cache-Control', 'no-store');

  if (res.locals.localDemo) {
    if (res.locals.demoUser?.role === 'Admin') return next();
    if (req.path.startsWith('/field') && res.locals.fieldUser) return next();
    return res.redirect('/login');
  }

  return res.status(503).render('errors/message', {
    title: 'Workspace unavailable',
    message: 'Staff workspaces will be available after secure sign-in and data storage are implemented.'
  });
};
