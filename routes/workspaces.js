const express = require('express');
const requireWorkspaceAccess = require('../middleware/workspace-access');
const { buildDonorPage } = require('../services/donors');
const donorPreview = require('../data/donor-preview');
const editorConfig = require('../data/page-editor');
const { publishContent, validateChanges, storePhoto, uploadLimit } = require('../services/page-content');
const router = express.Router();

const projects = [
  {
    id: 'water-access', name: 'Community Water Access', category: 'WATER & SANITATION', status: 'In progress', launched: true,
    location: 'Ngalito, Solomon Islands', province: 'Western Province', lastSubmitted: 'Nov 18, 2026', submittedBy: 'Mele Talo', employees: ['Mele Talo', 'Jonah Ramo'],
    budget: 24800, spent: 16350,
    mission: 'Build reliable access to clean water close to home, reducing the time families spend collecting water and supporting better community health.',
    description: 'Install rainwater tanks and shared wash stations with local families, then train community members to maintain each site.',
    nextStep: 'Complete the second tank platform and schedule water quality training.'
  },
  {
    id: 'learning-centre', name: 'Village Learning Centre', category: 'EDUCATION', status: 'Planning', launched: false,
    location: 'Auki, Malaita Province', province: 'Malaita Province', lastSubmitted: 'Nov 12, 2026', submittedBy: 'Peter Sisi', employees: ['Peter Sisi', 'Lina Fane'],
    budget: 18200, spent: 4200,
    mission: 'Create a welcoming, locally led place where children and adults can access learning resources and practical skills.',
    description: 'Refresh a shared community building, provide learning materials, and support weekly lessons with local educators.',
    nextStep: 'Confirm material costs with the community committee.'
  },
  {
    id: 'home-repairs', name: 'Safe Homes Initiative', category: 'HOUSING', status: 'In progress', launched: true,
    location: 'Kakabona, Guadalcanal', province: 'Guadalcanal Province', lastSubmitted: 'Nov 20, 2026', submittedBy: 'Ruth Kera', employees: ['Ruth Kera', 'Jonah Ramo', 'Lina Fane'],
    budget: 31500, spent: 22750,
    mission: 'Help households make essential repairs that improve safety, dignity, and resilience during severe weather.',
    description: 'Work alongside families to repair roofs and floors and reinforce vulnerable homes using locally sourced materials.',
    nextStep: 'Review the final four household assessments with village leaders.'
  }
];
const completedProjects = [
  { id: 'school-roof', name: 'Community School Roof Repairs', category: 'EDUCATION', status: 'Completed', completed: 'February 2025', location: 'Auki, Malaita Province', province: 'Malaita Province', lastSubmitted: 'Feb 14, 2025', submittedBy: 'Lina Fane', employees: ['Lina Fane', 'Peter Sisi'], budget: 12400, spent: 11850, mission: 'Provide children with a safer, weatherproof place to learn.', description: 'Repaired the community school roof with local builders and durable materials.', nextStep: 'Project completed. Community maintenance guidance was shared with school leaders.' },
  { id: 'family-kits', name: 'Emergency Family Supply Kits', category: 'HUMANITARIAN AID', status: 'Completed', completed: 'August 2025', location: 'Honiara', province: 'Honiara', lastSubmitted: 'Aug 22, 2025', submittedBy: 'Mele Talo', employees: ['Mele Talo', 'Ruth Kera'], budget: 9800, spent: 9460, mission: 'Help families access essential supplies during emergencies.', description: 'Prepared and distributed locally sourced household supply kits to families affected by severe weather.', nextStep: 'Project completed. Final distribution and receipt records were filed.' },
  { id: 'coastal-wash', name: 'South Coast Wash Stations', category: 'WATER & SANITATION', status: 'Completed', completed: 'April 2026', location: 'Guadalcanal Province', province: 'Guadalcanal Province', lastSubmitted: 'Apr 10, 2026', submittedBy: 'Jonah Ramo', employees: ['Jonah Ramo', 'Mele Talo'], budget: 16700, spent: 15920, mission: 'Improve access to safe, convenient places for handwashing and washing household items.', description: 'Built shared wash stations near coastal homes and trained community members in upkeep.', nextStep: 'Project completed. Local maintenance contacts are in place.' },
  { id: 'garden-program', name: 'Village Garden Program', category: 'FOOD SECURITY', status: 'Completed', completed: 'October 2024', location: 'Western Province', province: 'Western Province', lastSubmitted: 'Oct 28, 2024', submittedBy: 'Peter Sisi', employees: ['Peter Sisi', 'Ruth Kera'], budget: 7200, spent: 6890, mission: 'Support household food security through practical, locally adapted gardening.', description: 'Provided seeds, tools, and hands-on support for community garden plots.', nextStep: 'Project completed. Families continue to manage the garden plots.' }
];
const provinces = ['Central Province', 'Choiseul Province', 'Guadalcanal Province', 'Honiara', 'Isabel Province', 'Makira-Ulawa Province', 'Malaita Province', 'Rennell and Bellona Province', 'Temotu Province', 'Western Province'];
const projectTypes = [...new Set([...projects, ...completedProjects].map(project => project.category))];
const employeeProfiles = [
  { name: 'Mele Talo', id: 'mele-talo', email: 'mele.talo@example.org', tenure: '3 years, 4 months' },
  { name: 'Jonah Ramo', id: 'jonah-ramo', email: 'jonah.ramo@example.org', tenure: '2 years, 8 months' },
  { name: 'Peter Sisi', id: 'peter-sisi', email: 'peter.sisi@example.org', tenure: '4 years, 1 month' },
  { name: 'Lina Fane', id: 'lina-fane', email: 'lina.fane@example.org', tenure: '1 year, 9 months' },
  { name: 'Ruth Kera', id: 'ruth-kera', email: 'ruth.kera@example.org', tenure: '2 years, 2 months' }
];
function getEmployeeProfiles(names) {
  return names.map(name => {
    const employee = employeeProfiles.find(profile => profile.name === name);
    const managedProjects = [
      ...projects.filter(project => project.employees.includes(name)).map(project => ({ ...project, completed: null })),
      ...completedProjects.filter(project => project.employees.includes(name))
    ];
    return { ...employee, managedProjects };
  });
}
function isProjectReady(project) {
  return Boolean(project.name && project.category && project.location && project.province && project.mission && project.description && Number(project.budget) > 0 && project.employees && project.employees.length > 0);
}
function readProjectForm(body) {
  const name = typeof body.name === 'string' ? body.name.trim().slice(0, 100) : '';
  const category = projectTypes.includes(body.category) ? body.category : '';
  const province = provinces.includes(body.province) ? body.province : '';
  const locationName = typeof body.location === 'string' ? body.location.trim().slice(0, 100) : '';
  const mission = typeof body.mission === 'string' ? body.mission.trim().slice(0, 700) : '';
  const description = typeof body.description === 'string' ? body.description.trim().slice(0, 700) : '';
  const budget = Number(body.budget);
  const employeeIds = (Array.isArray(body.employees) ? body.employees : [body.employees]).filter(id => employeeProfiles.some(employee => employee.id === id));
  const project = { name, category, province, location: locationName && province ? `${locationName}, ${province}` : '', mission, description, budget, employees: employeeIds.map(id => employeeProfiles.find(employee => employee.id === id).name) };
  return { project, values: { ...body, employees: employeeIds } };
}

// Local mock-data project workspace. Preview and changes are unavailable in production.
router.use(['/dev/projects', '/dev/messages'], (req, res, next) => {
  if (process.env.NODE_ENV === 'production' || !res.locals.localDemo) return next('router');
  return requireWorkspaceAccess(req, res, next);
});

router.get('/dev/projects', (req, res, next) => {
  if (process.env.NODE_ENV === 'production') return next();
  const allProjects = [...projects, ...completedProjects];
  const type = projectTypes.includes(req.query.type) ? req.query.type : '';
  const location = provinces.includes(req.query.location) ? req.query.location : '';
  const status = ['Planning', 'In progress', 'Completed'].includes(req.query.status) ? req.query.status : '';
  const query = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 80) : '';
  const sort = ['recent', 'budget', 'spend', 'name'].includes(req.query.sort) ? req.query.sort : 'recent';
  const searchable = project => [project.name, project.location, project.category, project.description].join(' ').toLowerCase().includes(query.toLowerCase());
  const filteredProjects = allProjects.filter(project => (!type || project.category === type) && (!location || project.province === location) && (!status || project.status === status) && (!query || searchable(project)));
  filteredProjects.sort((a, b) => {
    if (sort === 'budget') return b.budget - a.budget;
    if (sort === 'spend') return b.spent - a.spent;
    if (sort === 'name') return a.name.localeCompare(b.name);
    const aDate = Date.parse(a.lastSubmitted);
    const bDate = Date.parse(b.lastSubmitted);
    return (Number.isNaN(bDate) ? 0 : bDate) - (Number.isNaN(aDate) ? 0 : aDate);
  });
  res.set('Cache-Control', 'no-store');
  res.render('admin/projects', { title: 'Projects Preview', projects: filteredProjects, allProjects, activeProjectCount: projects.length, completedProjects, provinces, projectTypes, selectedType: type, selectedLocation: location, selectedStatus: status, searchQuery: query, selectedSort: sort, preview: true });
});
router.get('/dev/projects/new', (req, res, next) => {
  if (process.env.NODE_ENV === 'production') return next();
  res.set('Cache-Control', 'no-store');
  res.render('admin/project-create', { title: 'Create a project', preview: true, editMode: false, provinces, projectTypes, employeeProfiles, formError: '', values: {} });
});
router.post('/dev/projects', (req, res, next) => {
  if (process.env.NODE_ENV === 'production') return next();
  const { project, values } = readProjectForm(req.body);
  if (!isProjectReady(project)) {
    res.status(400).set('Cache-Control', 'no-store').render('admin/project-create', { title: 'Create a project', preview: true, editMode: false, provinces, projectTypes, employeeProfiles, formError: 'Complete every field, choose at least one employee, and enter a budget greater than zero.', values });
    return;
  }
  const idBase = project.name.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 55) || 'new-project';
  let id = idBase;
  let suffix = 2;
  while ([...projects, ...completedProjects].some(item => item.id === id)) id = `${idBase}-${suffix++}`;
  projects.push({ ...project, id, status: 'Planning', launched: false, lastSubmitted: 'No forms submitted', submittedBy: '—', spent: 0, nextStep: 'Add a first field update after launch.' });
  res.redirect(`/dev/projects/${id}`);
});
router.get('/dev/projects/:id/edit', (req, res, next) => {
  if (process.env.NODE_ENV === 'production') return next();
  const project = projects.find(item => item.id === req.params.id);
  if (!project) return res.status(404).render('errors/message', { title: 'Project not found', message: 'We could not find that planned project.' });
  if (project.status !== 'Planning') return res.status(400).render('errors/message', { title: 'Project already launched', message: 'Only projects in Planning can be edited.' });
  res.set('Cache-Control', 'no-store');
  const values = { projectId: project.id, name: project.name, category: project.category, province: project.province, location: project.location.split(',')[0].trim(), budget: project.budget, mission: project.mission, description: project.description, employees: employeeProfiles.filter(employee => project.employees.includes(employee.name)).map(employee => employee.id) };
  res.render('admin/project-create', { title: 'Edit planned project', preview: true, editMode: true, provinces, projectTypes, employeeProfiles, formError: '', values });
});
router.post('/dev/projects/:id', (req, res, next) => {
  if (process.env.NODE_ENV === 'production') return next();
  const existing = projects.find(item => item.id === req.params.id);
  if (!existing) return res.status(404).render('errors/message', { title: 'Project not found', message: 'We could not find that planned project.' });
  if (existing.status !== 'Planning') return res.status(400).render('errors/message', { title: 'Project already launched', message: 'Only projects in Planning can be edited.' });
  const { project, values } = readProjectForm(req.body);
  if (!isProjectReady(project)) return res.status(400).set('Cache-Control', 'no-store').render('admin/project-create', { title: 'Edit planned project', preview: true, editMode: true, provinces, projectTypes, employeeProfiles, formError: 'Complete every field, choose at least one employee, and enter a budget greater than zero.', values: { ...values, projectId: existing.id } });
  Object.assign(existing, project);
  res.redirect(`/dev/projects/${existing.id}`);
});
router.post('/dev/projects/:id/launch', (req, res, next) => {
  if (process.env.NODE_ENV === 'production') return next();
  const project = projects.find(item => item.id === req.params.id);
  if (!project) return res.status(404).render('errors/message', { title: 'Project not found', message: 'We could not find that project.' });
  if (project.status !== 'Planning') return res.status(400).render('errors/message', { title: 'Project already launched', message: 'Only projects in Planning can be launched.' });
  project.status = 'In progress';
  project.launched = true;
  project.launchedAt = new Date().toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });
  res.redirect(`/dev/projects/${project.id}`);
});
router.get('/dev/projects/:id', (req, res, next) => {
  if (process.env.NODE_ENV === 'production') return next();
  const project = [...projects, ...completedProjects].find(item => item.id === req.params.id);
  if (!project) return res.status(404).render('errors/message', { title: 'Project not found', message: 'We could not find that project.' });
  res.set('Cache-Control', 'no-store');
  res.render('admin/project-detail', { title: project.name, project, team: getEmployeeProfiles(project.employees), preview: true });
});
router.get('/dev/messages/:id', (req, res, next) => {
  if (process.env.NODE_ENV === 'production') return next();
  const employee = employeeProfiles.find(profile => profile.id === req.params.id);
  if (!employee) return res.status(404).render('errors/message', { title: 'Chat not found', message: 'We could not find that mock chat.' });
  res.set('Cache-Control', 'no-store');
  res.render('admin/mock-chat', { title: `Chat with ${employee.name}`, employee, preview: true });
});

// Workspace routes use the shared workspace guard.
const pages = [
  ['/profile', 'auth/profile', 'My Profile'],
  ['/admin', 'admin/overview', 'Overview'],
  ['/admin/projects', 'admin/projects', 'Projects'],
  ['/admin/statistics', 'admin/statistics', 'Statistics'],
  ['/admin/users', 'admin/users', 'User Management'],
  ['/admin/finances', 'admin/finances', 'Finances'],
  ['/admin/communications', 'admin/communications', 'Communications'],
  ['/field', 'field/home', 'Home'],
  ['/field/projects', 'field/projects', 'Projects'],
  ['/field/projects/:id', 'field/project-detail', 'Project'],
  ['/field/reporting', 'field/reporting', 'Reporting']
];
pages.forEach(([url, view, title]) => {
  router.get(url, requireWorkspaceAccess, (req, res) => res.render(view, { title, projects, allProjects: [...projects, ...completedProjects], activeProjectCount: projects.length, completedProjects, provinces, projectTypes, selectedType: '', selectedLocation: '', selectedStatus: '', searchQuery: '', selectedSort: 'recent' }));
});
router.get('/admin/projects/:id', requireWorkspaceAccess, (req, res) => {
  const project = [...projects, ...completedProjects].find(item => item.id === req.params.id);
  if (!project) return res.status(404).render('errors/message', { title: 'Project not found', message: 'We could not find that project.' });
  res.render('admin/project-detail', { title: project.name, project, team: getEmployeeProfiles(project.employees), projectReady: isProjectReady(project) });
});
router.get('/admin/content', requireWorkspaceAccess, (req, res) => {
  res.render('admin/edit-page', { title: 'Edit Page', editorConfig });
});

router.post('/admin/content/photos', requireWorkspaceAccess, express.raw({
  type: ['image/jpeg', 'image/png', 'image/webp'],
  limit: uploadLimit
}), (req, res) => {
  const src = storePhoto(req.body);
  if (!src) return res.status(400).json({ message: 'Choose a JPEG, PNG, or WebP photo up to 5 MB.' });
  return res.status(201).json({ src });
});

router.post('/admin/content/publish', requireWorkspaceAccess, express.json({ limit: '256kb' }), (req, res) => {
  const changes = validateChanges(req.body);
  if (!changes || !Object.values(changes).some(fields => Object.keys(fields).length)) {
    return res.status(400).json({ message: 'There are no valid changes to publish.' });
  }
  publishContent(changes);
  return res.json({ message: 'Changes published to the local website.' });
});

router.get('/admin/donors', requireWorkspaceAccess, (req, res) => {
  // The data stays fictional until a real repository and authorization exist.
  res.render('admin/donors', { title: 'Donor Page', ...buildDonorPage(donorPreview, req.query, '/admin/donors'), preview: true });
});
module.exports = router;
