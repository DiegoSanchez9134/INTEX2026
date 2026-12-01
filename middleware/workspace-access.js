// Fail closed until real authentication and server-side role checks are installed.
// Never replace this guard with a client-controlled role or a shared demo password.
module.exports = function workspaceAccess(req, res) {
  res.status(503).render('errors/message', {
    title: 'Workspace unavailable',
    message: 'Staff workspaces will be available after secure sign-in and data storage are implemented.'
  });
};
