// Temporary navigation-only access for development. This central guard must be
// replaced with real session and role checks before connecting real data.
module.exports = function workspaceAccess(req, res, next) {
  if (req.app.get('env') === 'development') {
    res.set('Cache-Control', 'no-store');
    return next();
  }
  return res.status(503).render('errors/message', {
    title: 'Workspace unavailable',
    message: 'Staff workspaces will be available after secure sign-in and data storage are implemented.'
  });
};
