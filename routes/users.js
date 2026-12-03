const express = require('express');
const { randomBytes } = require('node:crypto');
const { localAdminDatabase, pendingRequests, approveAdmin } = require('../services/admin-access');
const requireWorkspaceAccess = require('../middleware/workspace-access');
const { ROLES } = require('../services/user-policy');
const router = express.Router();

router.get('/admin/users', requireWorkspaceAccess, async (req, res) => {
  const db = localAdminDatabase(req.app);
  const requests = db ? await pendingRequests(db) : [];
  if (db) req.session.approvalToken ||= randomBytes(32).toString('hex');
  res.render('admin/users', {
    title: 'User Management', roles: ROLES, requests, approvalToken: req.session.approvalToken,
  });
});

router.post('/admin/users/:id/approve', requireWorkspaceAccess, async (req, res) => {
  const db = localAdminDatabase(req.app);
  if (!db) return res.sendStatus(503);
  if (!req.session.approvalToken || req.body?.approval_token !== req.session.approvalToken) return res.sendStatus(403);
  const id = Number(req.params.id);
  if (!/^\d+$/.test(req.params.id) || id < 1 || id > 2147483647) return res.sendStatus(404);
  const approved = await approveAdmin(db, id, res.locals.demoUser, req.session.demoAdmin === true);
  return approved ? res.redirect(303, '/admin/users') : res.sendStatus(404);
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
