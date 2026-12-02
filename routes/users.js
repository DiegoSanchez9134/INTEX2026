const express = require('express');
const requireWorkspaceAccess = require('../middleware/workspace-access');
const { ROLES } = require('../services/user-policy');
const router = express.Router();

// The current session is a local demo, not a verified account. Do not attach
// PostgreSQL reads or writes until the real session, schema and CSRF are ready.
router.get('/admin/users', requireWorkspaceAccess, (req, res) => {
  res.render('admin/users', { title: 'User Management', roles: ROLES });
});
function unavailable(req, res) {
  res.set('Cache-Control', 'no-store');
  return res.status(503).render('errors/message', {
    title: 'User accounts unavailable',
    message: 'Account operations require the approved database schema and secure staff authentication.'
  });
}
router.get('/admin/users/:id', unavailable);
router.post(['/admin/users', '/admin/users/:id/update', '/admin/users/:id/delete'], unavailable);
module.exports = router;
