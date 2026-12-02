const express = require('express');
const requireWorkspaceAccess = require('../middleware/workspace-access');
const { buildDonorPage } = require('../services/donors');
const donorPreview = require('../data/donor-preview');
const router = express.Router();

// Every workspace route uses this guard. Later it will enforce the signed-in
// user's role; for now it only opens the placeholder screens in development.
const pages = [
  ['/profile', 'auth/profile', 'My Profile'],
  ['/admin', 'admin/overview', 'Overview'],
  ['/admin/projects', 'admin/projects', 'Projects'],
  ['/admin/projects/:id', 'admin/project-detail', 'Project'],
  ['/admin/users', 'admin/users', 'User Management'],
  ['/admin/finances', 'admin/finances', 'Finances'],
  ['/admin/content', 'admin/edit-page', 'Edit Page'],
  ['/admin/communications', 'admin/communications', 'Communications'],
  ['/field', 'field/home', 'Home'],
  ['/field/projects', 'field/projects', 'Projects'],
  ['/field/projects/:id', 'field/project-detail', 'Project'],
  ['/field/reporting', 'field/reporting', 'Reporting']
];
pages.forEach(([url, view, title]) => {
  router.get(url, requireWorkspaceAccess, (req, res) => res.render(view, { title }));
});
router.get('/admin/donors', requireWorkspaceAccess, (req, res) => {
  // The data stays fictional until a real repository and authorization exist.
  res.render('admin/donors', { title: 'Donor Page', ...buildDonorPage(donorPreview, req.query, '/admin/donors'), preview: true });
});
module.exports = router;
