const express = require('express');
const requireWorkspaceAccess = require('../middleware/workspace-access');
const router = express.Router();

// Routes and templates are in place, but remain closed until real identity,
// authorization and persistence are connected. The guard always ends the response.
const pages = [
  ['/profile', 'auth/profile', 'My Profile'],
  ['/admin', 'admin/overview', 'Overview'],
  ['/admin/projects', 'admin/projects', 'Projects'],
  ['/admin/projects/:id', 'admin/project-detail', 'Project'],
  ['/admin/users', 'admin/users', 'User Management'],
  ['/admin/donors', 'admin/donors', 'Donor Page'],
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
module.exports = router;
