const express = require('express');
const { assignedProjects } = require('../services/field-projects');
const accessDenied = require('../middleware/access-denied');
const fieldReports = require('../services/field-reports');
const requireWorkspaceAccess = require('../middleware/workspace-access');
const editorConfig = require('../data/page-editor');
const reportPreview = require('../data/report-preview');
const fieldProjectPreview = require('../data/field-project-preview');
const { publishDatabaseContent, readPublishedContent } = require('../services/cms-content');
const { readContent, publishContent, validateChanges, storePhoto, uploadLimit } = require('../services/page-content');
const defaultInquiryEmail = require('../data/inquiry-email-template');
const { getWorkspacePillars, getWorkspaceProjects, normalizeProjectStatus } = require('../services/workspace-data');
const { displayPillarName } = require('../services/pillar-labels');
const { localAdminDatabase, updateAccountSettings } = require('../services/admin-access');
const router = express.Router();
router.use((req, res, next) => {
  if (res.locals.productionMode && /^\/(?:admin|field|profile|my-projects|dev)(?:\/|$)/i.test(req.path)) return requireWorkspaceAccess(req, res, next);
  return next();
});

const projects = [
  {
    id: 'water-access', name: 'Community Water Access', category: 'WATER & SANITATION', pillar: 'Basic Human Needs', status: 'In progress', launched: true,
    location: 'Ngalito, Solomon Islands', province: 'Western Province', lastSubmitted: 'Nov 18, 2026', submittedBy: 'Mele Talo', employees: ['Mele Talo', 'Jonah Ramo'],
    budget: 24800, spent: 16350, peopleHelped: 126,
    mission: 'Build reliable access to clean water close to home, reducing the time families spend collecting water and supporting better community health.',
    description: 'Install rainwater tanks and shared wash stations with local families, then train community members to maintain each site.',
    nextStep: 'Complete the second tank platform and schedule water quality training.'
  },
  {
    id: 'learning-centre', name: 'Village Learning Centre', category: 'EDUCATION', pillar: 'Education', status: 'Planning', launched: false,
    location: 'Auki, Malaita Province', province: 'Malaita Province', lastSubmitted: 'Nov 12, 2026', submittedBy: 'Peter Sisi', employees: ['Peter Sisi', 'Lina Fane'],
    budget: 18200, spent: 4200, peopleHelped: 84,
    mission: 'Create a welcoming, locally led place where children and adults can access learning resources and practical skills.',
    description: 'Refresh a shared community building, provide learning materials, and support weekly lessons with local educators.',
    nextStep: 'Confirm material costs with the community committee.'
  },
  {
    id: 'home-repairs', name: 'Safe Homes Initiative', category: 'HOUSING', pillar: 'Job Creation', status: 'In progress', launched: true,
    location: 'Kakabona, Guadalcanal', province: 'Guadalcanal Province', lastSubmitted: 'Nov 20, 2026', submittedBy: 'Ruth Kera', employees: ['Ruth Kera', 'Jonah Ramo', 'Lina Fane'],
    budget: 31500, spent: 22750, peopleHelped: 42,
    mission: 'Help households make essential repairs that improve safety, dignity, and resilience during severe weather.',
    description: 'Work alongside families to repair roofs and floors and reinforce vulnerable homes using locally sourced materials.',
    nextStep: 'Review the final four household assessments with village leaders.'
  }
];
const completedProjects = [
  { id: 'school-roof', name: 'Community School Roof Repairs', category: 'EDUCATION', pillar: 'Education', status: 'Completed', completed: 'February 2025', location: 'Auki, Malaita Province', province: 'Malaita Province', lastSubmitted: 'Feb 14, 2025', submittedBy: 'Lina Fane', employees: ['Lina Fane', 'Peter Sisi'], budget: 12400, spent: 11850, peopleHelped: 115, mission: 'Provide children with a safer, weatherproof place to learn.', description: 'Repaired the community school roof with local builders and durable materials.', nextStep: 'Project completed. Community maintenance guidance was shared with school leaders.' },
  { id: 'family-kits', name: 'Emergency Family Supply Kits', category: 'HUMANITARIAN AID', pillar: 'Job Creation', status: 'Completed', completed: 'August 2025', location: 'Honiara', province: 'Honiara', lastSubmitted: 'Aug 22, 2025', submittedBy: 'Mele Talo', employees: ['Mele Talo', 'Ruth Kera'], budget: 9800, spent: 9460, peopleHelped: 68, mission: 'Support local livelihoods while preparing families for emergencies.', description: 'Local makers assembled and distributed essential household kits, creating paid work while helping families prepare for severe weather.', nextStep: 'Project completed. Final distribution and receipt records were filed.' },
  { id: 'coastal-wash', name: 'South Coast Wash Stations', category: 'WATER & SANITATION', pillar: 'Basic Human Needs', status: 'Completed', completed: 'April 2026', location: 'Guadalcanal Province', province: 'Guadalcanal Province', lastSubmitted: 'Apr 10, 2026', submittedBy: 'Jonah Ramo', employees: ['Jonah Ramo', 'Mele Talo'], budget: 16700, spent: 15920, peopleHelped: 94, mission: 'Improve access to safe, convenient places for handwashing and washing household items.', description: 'Built shared wash stations near coastal homes and trained community members in upkeep.', nextStep: 'Project completed. Local maintenance contacts are in place.' },
  { id: 'garden-program', name: 'Village Garden Program', category: 'FOOD SECURITY', pillar: 'Job Creation', status: 'Completed', completed: 'October 2024', location: 'Western Province', province: 'Western Province', lastSubmitted: 'Oct 28, 2024', submittedBy: 'Peter Sisi', employees: ['Peter Sisi', 'Ruth Kera'], budget: 7200, spent: 6890, peopleHelped: 53, mission: 'Support household food security through practical, locally adapted gardening.', description: 'Provided seeds, tools, and hands-on support for community garden plots and local produce sales.', nextStep: 'Project completed. Families continue to manage the garden plots.' }
];
const pillars = ['Education', 'Job Creation', 'Basic Human Needs'];
const provinces = ['Central Province', 'Choiseul Province', 'Guadalcanal Province', 'Honiara', 'Isabel Province', 'Makira-Ulawa Province', 'Malaita Province', 'Rennell and Bellona Province', 'Temotu Province', 'Western Province'];
const mockPopulations = {
  'Central Province': 30000,
  'Choiseul Province': 31000,
  'Guadalcanal Province': 170000,
  Honiara: 100000,
  'Isabel Province': 35000,
  'Makira-Ulawa Province': 55000,
  'Malaita Province': 200000,
  'Rennell and Bellona Province': 4000,
  'Temotu Province': 25000,
  'Western Province': 88000
};
const broadRegions = [
  { label: 'Western Region', provinces: ['Western Province', 'Choiseul Province'] },
  { label: 'Central Region', provinces: ['Isabel Province', 'Central Province', 'Guadalcanal Province', 'Honiara', 'Malaita Province'] },
  { label: 'Eastern Region', provinces: ['Makira-Ulawa Province', 'Rennell and Bellona Province', 'Temotu Province'] }
];
const projectTypes = [...new Set([...projects, ...completedProjects].map(project => project.category))];
const projectStatusOptions = ['Planning', 'In progress', 'Completed'];
function selectedProjectStatuses(value) {
  const requested = Array.isArray(value) ? value : [value];
  return projectStatusOptions.filter(status => requested.includes(status));
}
const employeeProfiles = [
  { name: 'Mele Talo', id: 'mele-talo', email: 'mele.talo@example.org', tenure: '3 years, 4 months', role: 'Water program lead', hourlyWage: 18.5, accountStatus: 'Active' },
  { name: 'Jonah Ramo', id: 'jonah-ramo', email: 'jonah.ramo@example.org', tenure: '2 years, 8 months', role: 'Field coordinator', hourlyWage: 16, accountStatus: 'Active' },
  { name: 'Peter Sisi', id: 'peter-sisi', email: 'peter.sisi@example.org', tenure: '4 years, 1 month', role: 'Education coordinator', hourlyWage: 17.25, accountStatus: 'Active' },
  { name: 'Lina Fane', id: 'lina-fane', email: 'lina.fane@example.org', tenure: '1 year, 9 months', role: 'Community liaison', hourlyWage: 14.75, accountStatus: 'Active' },
  { name: 'Ruth Kera', id: 'ruth-kera', email: 'ruth.kera@example.org', tenure: '2 years, 2 months', role: 'Housing program lead', hourlyWage: 17.5, accountStatus: 'Active' }
];
function buildFinanceSummary(projectRows = [...projects, ...completedProjects], liveData = false, pillarNames = pillars) {
  const financePillars = liveData
    ? [...new Set([...pillarNames, ...projectRows.map(project => project.pillar).filter(Boolean)])]
    : pillars;
  const pillarRows = financePillars.map((pillar, index) => {
    const items = projectRows.filter(project => project.pillar === pillar);
    return { pillar, allocated: items.reduce((sum, project) => sum + project.budget, 0), spent: items.reduce((sum, project) => sum + project.spent, 0), color: ['#287b60', '#c59a35', '#43849a'][index] };
  });
  const wagesPaid = 28600;
  const projectSpend = pillarRows.reduce((sum, row) => sum + row.spent, 0);
  const fundsReceived = 150000;
  return { fundsReceived, wagesPaid, projectSpend, totalSpent: wagesPaid + projectSpend, remainingFunds: fundsReceived - wagesPaid - projectSpend, pillarRows, employees: employeeProfiles };
}
async function getAdminProjectRows(req) {
  const db = req.app.locals.db;
  if (!db) return getPreviewProjectRows();
  return getWorkspaceProjects(db);
}
function getPreviewProjectRows() {
  return reportPreview.applyApprovedReports([...projects, ...completedProjects]);
}
async function getAdminPillarNames(req) {
  const db = req.app.locals.db;
  if (!db) return pillars;
  return getWorkspacePillars(db);
}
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
function employeeReturnTo(value, fallback) {
  return typeof value === 'string' && value.startsWith('/') && !value.startsWith('//') && !value.includes('\\') ? value : fallback;
}
function isProjectReady(project) {
  return Boolean(project.name && project.category && project.pillar && project.location && project.province && project.mission && project.description && Number(project.budget || project.draftBudget) > 0 && project.employees && project.employees.length > 0 && project.latitude != null && project.longitude != null && Number.isFinite(Number(project.latitude)) && Math.abs(Number(project.latitude)) <= 90 && Number.isFinite(Number(project.longitude)) && Math.abs(Number(project.longitude)) <= 180);
}
function normalizeProjectName(name) {
  return String(name || '').normalize('NFKC').trim().replace(/\s+/g, ' ').toLocaleLowerCase();
}
function readProjectForm(body, excludeProjectId = '') {
  const name = typeof body.name === 'string' ? body.name.trim().slice(0, 100) : '';
  const pillar = pillars.includes(body.pillar) ? body.pillar : '';
  const category = pillar ? pillar.toUpperCase() : '';
  const province = provinces.includes(body.province) ? body.province : '';
  const locationName = typeof body.location === 'string' ? body.location.trim().slice(0, 100) : '';
  const mission = typeof body.mission === 'string' ? body.mission.trim().slice(0, 700) : '';
  const description = typeof body.description === 'string' ? body.description.trim().slice(0, 700) : '';
  const budgetText = typeof body.budget === 'string' ? body.budget.trim() : '';
  const budget = budgetText ? Number(budgetText) : 0;
  const latitudeText = typeof body.latitude === 'string' ? body.latitude.trim() : '';
  const longitudeText = typeof body.longitude === 'string' ? body.longitude.trim() : '';
  const latitude = latitudeText ? Number(latitudeText) : null;
  const longitude = longitudeText ? Number(longitudeText) : null;
  let formError = !name ? 'Project name is required.' : '';
  if (name && [...projects, ...completedProjects].some(project => project.id !== excludeProjectId && normalizeProjectName(project.name) === normalizeProjectName(name))) {
    formError = 'A project with this name already exists. Choose a unique project name.';
  }
  if (budgetText && (!Number.isFinite(budget) || budget <= 0)) formError = 'Enter a project budget greater than zero, or leave it blank until launch.';
  if (latitudeText && (!Number.isFinite(latitude) || Math.abs(latitude) > 90)) formError = 'Latitude must be between -90 and 90.';
  if (longitudeText && (!Number.isFinite(longitude) || Math.abs(longitude) > 180)) formError = 'Longitude must be between -180 and 180.';
  if (Boolean(latitudeText) !== Boolean(longitudeText)) formError = 'Enter both latitude and longitude, or leave both blank until launch.';
  const employeeIds = (Array.isArray(body.employees) ? body.employees : [body.employees]).filter(id => employeeProfiles.some(employee => employee.id === id));
  const project = { name, category, pillar, province, location: locationName && province ? `${locationName}, ${province}` : locationName || province, mission, description, budget: Number.isFinite(budget) ? budget : 0, latitude, longitude, employees: employeeIds.map(id => employeeProfiles.find(employee => employee.id === id).name) };
  return { project, values: { ...body, name, employees: employeeIds }, formError };
}
function buildStatistics(region, pillar, projectRows = [...projects, ...completedProjects], liveData = false, pillarNames = pillars) {
  const allProjects = projectRows;
  const matching = allProjects.filter(project => (!region || project.province === region) && (!pillar || project.pillar === pillar));
  const mapCoordinates = {
    'Western Province': [28, 40],
    'Choiseul Province': [18, 36],
    'Isabel Province': [39, 38],
    'Central Province': [56, 53],
    'Guadalcanal Province': [64, 69],
    Honiara: [64, 67],
    'Malaita Province': [75, 55],
    'Makira-Ulawa Province': [84, 72],
    'Rennell and Bellona Province': [88, 90],
    'Temotu Province': [93, 86]
  };
  const provinceOffsets = [[0, 0], [-3, -3], [3, 3], [-3, 3], [3, -3]];
  const provincePinIndexes = new Map();
  const mapPoints = matching.map(project => {
    const hasCoordinates = project.latitude != null && project.longitude != null
      && Number.isFinite(Number(project.latitude)) && Math.abs(Number(project.latitude)) <= 90
      && Number.isFinite(Number(project.longitude)) && Math.abs(Number(project.longitude)) <= 180;
    let mapX;
    let mapY;
    if (hasCoordinates) {
      // The map art spans the Solomon Islands from roughly 151°E to 171.5°E
      // and 4°S to 12.5°S. Use saved coordinates directly for the pin position.
      mapX = ((Number(project.longitude) - 151) / (171.5 - 151)) * 100;
      mapY = ((-4 - Number(project.latitude)) / (-4 - -12.5)) * 100;
    } else {
      const [baseX, baseY] = mapCoordinates[project.province] || [50, 50];
      const index = provincePinIndexes.get(project.province) || 0;
      provincePinIndexes.set(project.province, index + 1);
      const [offsetX, offsetY] = provinceOffsets[index % provinceOffsets.length];
      mapX = baseX + offsetX;
      mapY = baseY + offsetY;
    }
    const statusClass = project.status === 'Completed' ? 'finished' : project.status === 'Planning' ? 'planning' : 'current';
    return { ...project, mapX: Math.min(99, Math.max(1, mapX)), mapY: Math.min(96, Math.max(2, mapY)), hasCoordinates, statusClass };
  });
  const summarize = (key, value) => {
    const subset = matching.filter(project => project[key] === value);
    return { label: value, projects: subset.length, completed: subset.filter(project => project.status === 'Completed').length, peopleHelped: subset.reduce((sum, project) => sum + (project.peopleHelped || 0), 0) };
  };
  const regions = liveData
    ? [...new Set(matching.map(project => project.province).filter(Boolean))].map(label => ({ label, provinces: [label] }))
    : broadRegions;
  const regionRows = regions.map(region => {
    const subset = matching.filter(project => region.provinces.includes(project.province));
    const peopleHelped = subset.reduce((sum, project) => sum + (project.peopleHelped || 0), 0);
    const population = liveData ? 0 : region.provinces.reduce((sum, province) => sum + (mockPopulations[province] || 0), 0);
    return { label: region.label, projects: subset.length, completed: subset.filter(project => project.status === 'Completed').length, peopleHelped, population, reachRate: population ? Math.round(peopleHelped / population * 1000) / 10 : 0 };
  });
  const pillarLabels = liveData
    ? [...new Set([...pillarNames, ...allProjects.map(project => project.pillar).filter(Boolean)])]
    : pillars;
  const pillarRows = pillarLabels.map(value => summarize('pillar', value));
  const colors = ['#287568', '#d7ac50', '#43849a'];
  const completed = matching.filter(project => project.status === 'Completed').length;
  const cancelled = matching.filter(project => project.status === 'Cancelled').length;
  return {
    totalProjects: matching.length,
    completedProjects: completed,
    cancelledProjects: cancelled,
    activeOrPlannedProjects: matching.filter(project => project.status === 'Planning' || project.status === 'In progress').length,
    completionRate: matching.length ? Math.round(completed / matching.length * 100) : 0,
    employeeCount: liveData ? new Set(allProjects.flatMap(project => project.employees || [])).size : employeeProfiles.length,
    peopleHelped: matching.reduce((sum, project) => sum + (project.peopleHelped || 0), 0),
    mapPoints,
    employees: employeeProfiles,
    regionRows,
    pillarRows,
    maxRegionalImpact: Math.max(1, ...regionRows.map(row => row.peopleHelped)),
    maxPillarProjects: Math.max(1, ...pillarRows.map(row => row.projects)),
    maxPillarPeople: Math.max(1, ...pillarRows.map(row => row.peopleHelped)),
    pillarChartColors: colors,
    allProjects
  };
}
function statisticsLink(path, region, pillar, view = '') {
  const query = [];
  if (region) query.push(`region=${encodeURIComponent(region)}`);
  if (pillar) query.push(`pillar=${encodeURIComponent(pillar)}`);
  if (view) query.push(`view=${encodeURIComponent(view)}`);
  return query.length ? `${path}?${query.join('&')}` : path;
}

// Local mock-data project workspace. Preview and changes are unavailable in production.
router.use(['/dev/projects', '/dev/messages'], (req, res, next) => {
  if (process.env.NODE_ENV === 'production' || !res.locals.localDemo) return next('router');
  return requireWorkspaceAccess(req, res, next);
});

router.get('/dev/projects', async (req, res, next) => {
  if (process.env.NODE_ENV === 'production') return next();
  const allProjects = getPreviewProjectRows();
  const type = pillars.includes(req.query.type) ? req.query.type : '';
  const location = provinces.includes(req.query.location) ? req.query.location : '';
  const status = selectedProjectStatuses(req.query.status);
  const query = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 80) : '';
  const sort = ['recent', 'budget', 'spend', 'name'].includes(req.query.sort) ? req.query.sort : 'recent';
  const searchable = project => [project.name, project.location, project.category, project.description].join(' ').toLowerCase().includes(query.toLowerCase());
  const filteredProjects = allProjects.filter(project => (!type || project.pillar === type) && (!location || project.province === location) && (!status.length || status.includes(project.status)) && (!query || searchable(project)));
  filteredProjects.sort((a, b) => {
    if (sort === 'budget') return b.budget - a.budget;
    if (sort === 'spend') return b.spent - a.spent;
    if (sort === 'name') return String(a.name || '').localeCompare(String(b.name || ''));
    const aDate = Date.parse(a.lastSubmitted);
    const bDate = Date.parse(b.lastSubmitted);
    return (Number.isNaN(bDate) ? 0 : bDate) - (Number.isNaN(aDate) ? 0 : aDate);
  });
  res.set('Cache-Control', 'no-store');
  res.render('admin/projects', { title: 'Projects Preview', projects: filteredProjects, allProjects, activeProjectCount: allProjects.filter(project => !['Completed', 'Cancelled'].includes(project.status)).length, completedProjects: allProjects.filter(project => project.status === 'Completed'), provinces, projectTypes: pillars, employeeProfiles, selectedType: type, selectedLocation: location, selectedStatus: status, searchQuery: query, selectedSort: sort, preview: true });
});
router.get('/dev/finances', (req, res, next) => {
  if (process.env.NODE_ENV === 'production') return next();
  return res.redirect('/dev/statistics');
});
router.get('/dev/statistics', async (req, res, next) => {
  if (process.env.NODE_ENV === 'production') return next();
  const projectRows = getPreviewProjectRows();
  res.set('Cache-Control', 'no-store');
  res.render('admin/statistics', { title: 'Statistics Preview', ...buildStatistics('', '', projectRows), pillarFinanceRows: buildFinanceSummary(projectRows).pillarRows, preview: true, showEmployees: req.query.view === 'employees', showMap: false, employeeDirectoryUrl: statisticsLink('/dev/statistics', '', '', 'employees'), mapUrl: statisticsLink('/dev/statistics', '', '', 'map'), backToStatisticsUrl: statisticsLink('/dev/statistics', '', '') });
});
router.get('/dev/projects/new', (req, res, next) => {
  if (process.env.NODE_ENV === 'production') return next();
  res.set('Cache-Control', 'no-store');
  res.render('admin/project-create', { title: 'Create a project', preview: true, editMode: false, provinces, pillars, projectTypes, employeeProfiles, formError: '', values: {} });
});
router.post('/dev/projects', (req, res, next) => {
  if (process.env.NODE_ENV === 'production') return next();
  const { project, values, formError } = readProjectForm(req.body);
  if (formError) return res.status(400).set('Cache-Control', 'no-store').render('admin/project-create', { title: 'Create a project', preview: true, editMode: false, provinces, pillars, projectTypes, employeeProfiles, formError, values });
  const idBase = project.name.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 55) || 'new-project';
  let id = idBase;
  let suffix = 2;
  while ([...projects, ...completedProjects].some(item => item.id === id)) id = `${idBase}-${suffix++}`;
  projects.push({ ...project, id, status: 'Planning', launched: false, peopleHelped: 0, lastSubmitted: 'No forms submitted', submittedBy: '—', spent: 0, nextStep: 'Add a first field update after launch.' });
  res.redirect(`/dev/projects/${id}`);
});
router.get('/dev/projects/:id/edit', (req, res, next) => {
  if (process.env.NODE_ENV === 'production') return next();
  const project = projects.find(item => item.id === req.params.id);
  if (!project) return res.status(404).render('errors/message', { title: 'Project not found', message: 'We could not find that planned project.' });
  if (project.status !== 'Planning') return res.status(400).render('errors/message', { title: 'Project already launched', message: 'Only projects in Planning can be edited.' });
  res.set('Cache-Control', 'no-store');
  const values = { projectId: project.id, name: project.name, pillar: project.pillar, province: project.province, location: project.location.split(',')[0].trim(), budget: project.budget || '', latitude: project.latitude ?? '', longitude: project.longitude ?? '', mission: project.mission, description: project.description, employees: employeeProfiles.filter(employee => project.employees.includes(employee.name)).map(employee => employee.id) };
  res.render('admin/project-create', { title: 'Edit planned project', preview: true, editMode: true, provinces, pillars, employeeProfiles, formError: '', values });
});
router.post('/dev/projects/:id', (req, res, next) => {
  if (process.env.NODE_ENV === 'production') return next();
  const existing = projects.find(item => item.id === req.params.id);
  if (!existing) return res.status(404).render('errors/message', { title: 'Project not found', message: 'We could not find that planned project.' });
  if (existing.status !== 'Planning') return res.status(400).render('errors/message', { title: 'Project already launched', message: 'Only projects in Planning can be edited.' });
  const { project, values, formError } = readProjectForm(req.body, existing.id);
  if (formError) return res.status(400).set('Cache-Control', 'no-store').render('admin/project-create', { title: 'Edit planned project', preview: true, editMode: true, provinces, pillars, projectTypes, employeeProfiles, formError, values: { ...values, projectId: existing.id } });
  Object.assign(existing, project);
  res.redirect(`/dev/projects/${existing.id}`);
});
router.post('/dev/projects/:id/launch', (req, res, next) => {
  if (process.env.NODE_ENV === 'production') return next();
  const project = projects.find(item => item.id === req.params.id);
  if (!project) return res.status(404).render('errors/message', { title: 'Project not found', message: 'We could not find that project.' });
  if (project.status !== 'Planning') return res.status(400).render('errors/message', { title: 'Project already launched', message: 'Only projects in Planning can be launched.' });
  if (!isProjectReady(project)) return res.status(400).render('errors/message', { title: 'Project details incomplete', message: 'Complete the project pillar, province, village or town, coordinates, mission, details, budget, and employee assignments before launch.' });
  project.status = 'In progress';
  project.launched = true;
  project.launchedAt = new Date().toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });
  res.redirect(`/dev/projects/${project.id}`);
});
router.post('/dev/projects/:id/status', (req, res, next) => {
  if (process.env.NODE_ENV === 'production') return next();
  const status = String(req.body.status || '');
  if (!projectStatusOptions.includes(status)) return res.status(400).render('errors/message', { title: 'Invalid project status', message: 'Choose Planning, In progress, or Completed.' });
  const project = [...projects, ...completedProjects].find(item => item.id === req.params.id);
  if (!project) return res.status(404).render('errors/message', { title: 'Project not found', message: 'We could not find that project.' });
  if (project.status === 'Planning' && status === 'In progress' && !isProjectReady(project)) return res.status(400).render('errors/message', { title: 'Project details incomplete', message: 'Complete all required project details before moving it to In progress.' });
  project.status = status;
  project.launched = status !== 'Planning';
  if (status === 'Completed' && !project.completed) project.completed = new Date().toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
  if (status !== 'Completed') delete project.completed;
  return res.redirect(303, `/dev/projects/${project.id}`);
});
router.post('/dev/projects/:id/delete', (req, res, next) => {
  if (process.env.NODE_ENV === 'production') return next();
  const projectIndex = projects.findIndex(item => item.id === req.params.id);
  if (projectIndex < 0) return res.status(404).render('errors/message', { title: 'Project not found', message: 'We could not find that planned project.' });
  if (projects[projectIndex].status !== 'Planning') return res.status(400).render('errors/message', { title: 'Project cannot be deleted', message: 'Only projects in Planning can be deleted.' });
  projects.splice(projectIndex, 1);
  res.redirect('/dev/projects');
});
router.get('/dev/projects/:id', async (req, res, next) => {
  if (process.env.NODE_ENV === 'production') return next();
  const project = getPreviewProjectRows().find(item => item.id === req.params.id);
  if (!project) return res.status(404).render('errors/message', { title: 'Project not found', message: 'We could not find that project.' });
  project.city = String(project.location || '').split(',')[0].trim();
  project.region = broadRegions.find(region => region.provinces.includes(project.province))?.label || '';
  res.set('Cache-Control', 'no-store');
  res.render('admin/project-detail', { title: project.name, project, team: getEmployeeProfiles(project.employees), preview: true, projectReady: isProjectReady(project) });
});
router.get('/dev/messages/:id', (req, res, next) => {
  if (process.env.NODE_ENV === 'production') return next();
  const employee = employeeProfiles.find(profile => profile.id === req.params.id);
  if (!employee) return res.status(404).render('errors/message', { title: 'Chat not found', message: 'We could not find that mock chat.' });
  res.set('Cache-Control', 'no-store');
  res.render('admin/mock-chat', { title: `Chat with ${employee.name}`, employee, preview: true });
});
router.get('/dev/employees/:id', (req, res, next) => {
  if (process.env.NODE_ENV === 'production') return next();
  const employee = employeeProfiles.find(profile => profile.id === req.params.id);
  if (!employee) return res.status(404).render('errors/message', { title: 'Employee not found', message: 'We could not find that employee.' });
  const profile = getEmployeeProfiles([employee.name])[0];
  res.set('Cache-Control', 'no-store');
  res.render('admin/employee-profile', { title: employee.name, employee: profile, preview: true, returnTo: employeeReturnTo(req.query.returnTo, '/dev/statistics?view=employees') });
});

router.get('/field', (req, res, next) => {
  res.set('Cache-Control', 'no-store');
  if (res.locals.fieldLanPreview) {
    if (!req.session.fieldPreview) return res.redirect('/login?returnTo=%2Ffield');
    const showPast = req.query.tab === 'past';
    return res.render('field/home', { title: 'My projects', showPast, assigned: [] });
  }
  if (!res.locals.localDemo && !res.locals.productionAuth) return requireWorkspaceAccess(req, res, next);
  const user = res.locals.fieldUser || res.locals.demoUser;
  if (!user) return res.redirect('/login?returnTo=%2Ffield');

  const showPast = req.query.tab === 'past';
  return Promise.all([assignedProjects(req.app.locals.db, user, false), assignedProjects(req.app.locals.db, user, true)])
    .then(([current, past]) => res.render('field/home', { title: 'My projects', showPast, assigned: showPast ? past : current, projectSnapshot: { current, past } }))
    .catch(error => {
      console.error('Field projects unavailable:', error.code || error.name);
      return res.status(503).render('field/home', { title: 'My projects', showPast, assigned: null });
    });
});

router.get('/field/projects', (_req, res) => res.redirect('/field'));

router.get('/field/projects/:id', async (req, res, next) => {
  if (res.locals.fieldLanPreview) {
    res.set('Cache-Control', 'no-store');
    if (!req.session.fieldPreview) return res.redirect('/login?returnTo=%2Ffield');
    return res.sendStatus(404);
  }
  if (!res.locals.fieldUser && !res.locals.demoUser) return requireWorkspaceAccess(req, res, () => accessDenied(req, res));
  res.set('Cache-Control', 'no-store');
  if (!req.app.locals.db) return res.render('field/project-detail', { title: 'Project', project: null });
  const id = Number(req.params.id);
  if (!/^\d+$/.test(req.params.id) || id < 1 || id > 2147483647) return res.sendStatus(404);
  try {
    const user = res.locals.fieldUser || res.locals.demoUser;
    const [current, past] = await Promise.all([assignedProjects(req.app.locals.db, user, false), assignedProjects(req.app.locals.db, user, true)]);
    const project = [...(current || []), ...(past || [])].find(item => Number(item.id) === id);
    if (!project) return res.sendStatus(404);
    const db = req.user ? req.app.locals.db : req.app.locals.localUserDirectoryDb;
    const actorId = req.user?.user_id || req.session?.fieldUserId || req.session?.adminUserId;
    const actor = actorId ? { id: actorId, source: 'verified' } : db && req.app.locals.localUserActorId ? { id: req.app.locals.localUserActorId, source: 'demo' } : null;
    const staff = await req.app.locals.db('worker_project_assignment as a').join('user_account as u', 'u.user_id', 'a.user_id').where({ 'a.project_id': id, 'a.assignment_status': 'Active', 'u.account_status': 'Active' }).whereExists(req.app.locals.db('user_role as ur').join('role as r', 'r.role_id', 'ur.role_id').select(req.app.locals.db.raw('1')).whereRaw('ur.user_id = u.user_id').whereIn('r.role_name', ['Worker', 'Field Staff'])).whereNull('u.removed_at').where('a.assigned_date', '<=', req.app.locals.db.raw('CURRENT_DATE')).where(q => q.whereNull('a.end_date').orWhere('a.end_date', '>=', req.app.locals.db.raw('CURRENT_DATE'))).distinct('u.user_id', 'u.first_name', 'u.last_name', 'u.email').orderBy('u.last_name').orderBy('u.first_name');
    const [options, items] = db && actor ? await Promise.all([fieldReports.projects(db, actor), fieldReports.listReports(db, actor, false, id)]) : [[], []];
    if (res.locals.localDemo && id === fieldProjectPreview.id) {
      const previewPhones = new Map(fieldProjectPreview.workers.map(worker => [worker.email, worker.phone]));
      for (const person of staff) person.phone = previewPhones.get(person.email);
    }
    return res.render('field/project-detail', { title: project.name, project, items, staff, canReport: options.some(item => Number(item.project_id) === id), reportingAvailable: Boolean(db && actor) });
  } catch (error) { return next(error); }
});

// Workspace routes use the shared workspace guard.
const pages = [
  ['/admin/users', 'admin/users', 'User Management'],
  ['/field/reporting', 'field/reporting', 'Reporting']
];
pages.forEach(([url, view, title]) => {
  router.get(url, requireWorkspaceAccess, (req, res) => res.render(view, { title, projects, allProjects: [...projects, ...completedProjects], activeProjectCount: projects.length, completedProjects, provinces, projectTypes, employeeProfiles, selectedType: '', selectedLocation: '', selectedStatus: '', searchQuery: '', selectedSort: 'recent' }));
});
router.get(['/profile', '/field/profile'], requireWorkspaceAccess, (req, res) => {
  res.set('Cache-Control', 'no-store');
  return res.render(res.locals.demoUser ? 'auth/profile' : 'auth/profile-simple', {
    title: 'My Profile',
    profileMessage: req.query.updated === '1' ? 'Your account settings were updated.' : '',
    profileError: '',
    settingsAvailable: Boolean(res.locals.productionAuth || localAdminDatabase(req.app) && req.session.adminUserId),
  });
});

// Restrict the database query itself, and recheck it on each detail request.
async function viewerProjects(db, userId) {
    const projects = await db('project as p')
      .leftJoin('pillar as pil', 'pil.pillar_id', 'p.pillar_id')
      .whereExists(db('worker_project_assignment as a').select(db.raw('1'))
        .whereRaw('a.project_id = p.project_id').where({ 'a.user_id': userId, 'a.assignment_status': 'Active' })
        .where('a.assigned_date', '<=', db.raw('CURRENT_DATE'))
        .where(q => q.whereNull('a.end_date').orWhere('a.end_date', '>=', db.raw('CURRENT_DATE'))))
      .select('p.project_id', 'p.project_name', 'p.description', 'p.next_step', 'p.project_status', 'p.city_or_village', 'p.region_or_island', 'p.country', 'pil.pillar_name')
      .orderBy('p.project_name');
    const ids = projects.map(project => project.project_id);
    const updates = ids.length ? await db('field_report as r')
      .join('field_report_detail as d', 'd.report_id', 'r.report_id')
      .whereIn('r.project_id', ids).where({ 'r.report_status': 'Approved', 'd.report_type': 'general' })
      .distinctOn('r.project_id').select('r.project_id', 'r.submitted_at', 'd.note')
      .orderBy('r.project_id').orderBy('r.submitted_at', 'desc').orderBy('r.report_id', 'desc') : [];
    const latest = new Map(updates.map(update => [update.project_id, update]));
    return projects.map(project => {
      const update = latest.get(project.project_id);
      return { id: String(project.project_id), name: project.project_name, description: project.description || '',
        nextStep: project.next_step || '', status: normalizeProjectStatus(project.project_status),
        pillar: displayPillarName(project.pillar_name), category: project.pillar_name || '',
        location: [project.city_or_village, project.region_or_island].filter(Boolean).join(', ') || project.country || 'Location unavailable',
        province: project.region_or_island, update, lastSubmitted: update?.submitted_at
          ? new Date(update.submitted_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }) : 'No approved updates',
        budget: 0, spent: 0, employees: [] };
    });
}
function requireViewer(req, res, next) {
  if (!res.locals.localDemo && !res.locals.productionAuth) return requireWorkspaceAccess(req, res, next);
  if (!res.locals.viewerUser) return res.locals.demoUser || res.locals.fieldUser ? accessDenied(req, res) : res.redirect('/login');
  if (!req.app.locals.db) return res.sendStatus(503);
  res.set('Cache-Control', 'no-store');
  return next();
}
router.get('/my-projects', requireViewer, async (req, res, next) => {
  try {
    const allProjects = await viewerProjects(req.app.locals.db, res.locals.viewerUser.userId);
    const projectTypes = [...new Set(allProjects.map(project => project.pillar).filter(Boolean))].sort();
    const selectedType = projectTypes.includes(req.query.type) ? req.query.type : '';
    const selectedStatus = selectedProjectStatuses(req.query.status);
    const searchQuery = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 80) : '';
    const selectedSort = req.query.sort === 'name' ? 'name' : 'recent';
    const visible = allProjects.filter(project => (!selectedType || project.pillar === selectedType) && (!selectedStatus.length || selectedStatus.includes(project.status))
      && [project.name, project.location, project.description].join(' ').toLowerCase().includes(searchQuery.toLowerCase()));
    visible.sort((a, b) => selectedSort === 'name' ? a.name.localeCompare(b.name)
      : (new Date(b.update?.submitted_at || 0) - new Date(a.update?.submitted_at || 0)) || a.name.localeCompare(b.name));
    return res.render('admin/projects', { title: 'Projects', workspaceDescription: 'Explore the projects assigned to you and their latest updates.',
      readOnly: true, liveData: true, preview: false, projects: visible, allProjects, projectTypes, employeeProfiles: [],
      activeProjectCount: allProjects.filter(project => !['Completed', 'Cancelled'].includes(project.status)).length,
      completedProjects: allProjects.filter(project => project.status === 'Completed'), selectedType, selectedStatus, searchQuery, selectedSort, selectedLocation: '' });
  } catch (error) { return next(error); }
});
router.get('/my-projects/:id', requireViewer, async (req, res, next) => {
  try {
    const project = (await viewerProjects(req.app.locals.db, res.locals.viewerUser.userId)).find(item => item.id === req.params.id);
    if (!project) return res.status(404).render('errors/message', { title: 'Project not found', message: 'We could not find that project.' });
    return res.render('auth/project-detail', { title: project.name, workspaceDescription: 'Review the latest progress on your assigned project.', readOnly: true, project });
  } catch (error) { return next(error); }
});
router.post(['/profile', '/field/profile'], requireWorkspaceAccess, async (req, res, next) => {
  res.set('Cache-Control', 'no-store');
  const { email, currentPassword, newPassword, confirmPassword } = req.body || {};
  const renderError = (status, message) => res.status(status).render(res.locals.demoUser ? 'auth/profile' : 'auth/profile-simple', {    title: 'My Profile', profileMessage: '', profileError: message,
    settingsAvailable: Boolean(res.locals.productionAuth || localAdminDatabase(req.app) && req.session.adminUserId),
  });
  if (newPassword && newPassword !== confirmPassword) return renderError(422, 'The new passwords do not match.');
  if (res.locals.productionAuth) {
    try {
      if (!await req.app.locals.productionAuthService.throttle(`profile:${req.user.user_id}`, req.ip)) return res.set('Retry-After', '900').sendStatus(429);
      await require('../services/production-accounts').updateProfile(req.app.locals.db, req.user.user_id, { email, currentPassword, newPassword });
      await new Promise((resolve, reject) => req.session.destroy(error => error ? reject(error) : resolve()));
      const { cookieName, cookieOptions } = require('../services/production-auth');
      return res.clearCookie(cookieName, cookieOptions).redirect(303, '/login?updated=1');
    } catch (error) {
      if (error.code === '23505') return renderError(409, 'That email address is already in use.');
      if (error.status) return renderError(error.status, error.message);
      return next(error);
    }
  }
  const db = localAdminDatabase(req.app);
  if (!db || !req.session.adminUserId) return renderError(403, 'Account changes are available after signing in with a database-backed staff account.');
  try {
    await updateAccountSettings(db, req.session.adminUserId, { email, currentPassword, newPassword });
    return res.redirect(303, `${req.path === '/field/profile' ? '/field/profile' : '/profile'}?updated=1`);  } catch (error) {
    if (error.status) return renderError(error.status, error.message);
    return next(error);
  }
});
router.get('/admin/communications', requireWorkspaceAccess, (_req, res) => res.redirect('/admin/projects'));
router.get('/admin', requireWorkspaceAccess, (_req, res) => res.redirect('/admin/projects'));
router.get('/admin/projects', requireWorkspaceAccess, async (req, res) => {
  const liveData = Boolean(req.app.locals.db);
  const allProjects = await getAdminProjectRows(req);
  const liveProvinces = [...new Set(allProjects.map(project => project.province).filter(Boolean))].sort();
  const availableProvinces = liveData ? liveProvinces : provinces;
  const type = pillars.includes(req.query.type) ? req.query.type : '';
  const location = availableProvinces.includes(req.query.location) ? req.query.location : '';
  const status = selectedProjectStatuses(req.query.status);
  const query = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 80) : '';
  const sort = ['recent', 'budget', 'spend', 'name'].includes(req.query.sort) ? req.query.sort : 'recent';
  const searchable = project => [project.name, project.location, project.category, project.description].join(' ').toLowerCase().includes(query.toLowerCase());
  const filteredProjects = allProjects.filter(project => (!type || project.pillar === type) && (!location || project.province === location) && (!status.length || status.includes(project.status)) && (!query || searchable(project)));
  filteredProjects.sort((a, b) => {
    if (sort === 'budget') return b.budget - a.budget;
    if (sort === 'spend') return b.spent - a.spent;
    if (sort === 'name') return String(a.name || '').localeCompare(String(b.name || ''));
    const aDate = Date.parse(a.lastSubmitted);
    const bDate = Date.parse(b.lastSubmitted);
    return (Number.isNaN(bDate) ? 0 : bDate) - (Number.isNaN(aDate) ? 0 : aDate);
  });
  const completed = allProjects.filter(project => project.status === 'Completed');
  res.set('Cache-Control', 'no-store');
  res.render('admin/projects', {
    title: 'Projects', projects: filteredProjects, allProjects,
    activeProjectCount: allProjects.filter(project => !['Completed', 'Cancelled'].includes(project.status)).length, completedProjects: completed,
    provinces: availableProvinces, projectTypes: pillars,
    employeeProfiles: liveData ? [] : employeeProfiles,
    selectedType: type, selectedLocation: location, selectedStatus: status,
    searchQuery: query, selectedSort: sort, preview: false, liveData
  });
});
async function liveProjectFormLookups(db) {
  const [pillarRows, employees] = await Promise.all([
    db('pillar').select('pillar_id', 'pillar_name').where('is_active', true).orderBy('pillar_id'),
    db('user_account as account')
      .join('user_role as access', 'access.user_id', 'account.user_id')
      .join('role', 'role.role_id', 'access.role_id')
      .select('account.user_id as id', 'account.email')
      .select(db.raw("TRIM(CONCAT(account.first_name, ' ', account.last_name)) AS name"))
      .where('account.account_status', 'Active').where('role.role_name', 'Worker').whereNull('account.removed_at')
      .orderBy('account.last_name').orderBy('account.first_name')
  ]);
  return {
    pillarOptions: pillarRows.map(row => ({ value: row.pillar_id, label: displayPillarName(row.pillar_name) })),
    employeeProfiles: employees.map(employee => ({ ...employee, id: String(employee.id) })),
  };
}
async function projectCreationActor(req, db) {
  const actorId = req.user?.user_id || req.session.adminUserId || (req.res?.locals.localDemo ? req.app.locals.localProjectActorId : null);
  if (req.res?.locals.productionAuth) return await require('../services/access-control').hasPermission(db, actorId, 'Manage projects') && await require('../services/access-control').hasPermission(db, actorId, 'Manage assignments') ? actorId : null;
  if (!actorId) return null;
  const actor = await db('user_account as account')
    .join('user_role as access', 'access.user_id', 'account.user_id')
    .join('role', 'role.role_id', 'access.role_id')
    .where({ 'account.user_id': actorId, 'account.account_status': 'Active' })
    .whereIn('role.role_name', ['Leadership / Administrator', 'Tech/Admin Staff', 'Board Member'])
    .whereNull('account.removed_at').first('account.user_id');
  return actor?.user_id || null;
}
router.get('/admin/projects/new', requireWorkspaceAccess, async (req, res, next) => {
  const db = req.app.locals.db;
  if (!db) return res.redirect('/dev/projects/new');
  try {
    if (!await projectCreationActor(req, db)) return res.status(403).render('errors/message', { title: 'Staff account required', message: 'Sign in with a database-backed administrator account, or configure a local administrator actor for the demo login.' });
    const lookups = await liveProjectFormLookups(db);
    return res.set('Cache-Control', 'no-store').render('admin/project-create', {
      title: 'Create a project', liveData: true, editMode: false, provinces, values: {}, formError: '', ...lookups,
    });
  } catch (error) { return next(error); }
});
router.post(['/admin/projects', '/admin/projects/:id'], requireWorkspaceAccess, async (req, res, next) => {
  const db = req.app.locals.db;
  if (!db) return res.status(404).render('errors/message', { title: 'Project creation unavailable', message: 'Use the local project preview to create sample projects.' });
  const projectId = req.params.id ? Number(req.params.id) : null;
  if (req.params.id && (!/^[1-9]\d{0,9}$/.test(req.params.id) || projectId > 2147483647)) return res.sendStatus(404);
  const renderFormError = async (status, message, values) => {
    const lookups = await liveProjectFormLookups(db);
    return res.status(status).set('Cache-Control', 'no-store').render('admin/project-create', {
      title: projectId ? 'Edit planned project' : 'Create a project', liveData: true, editMode: Boolean(projectId), provinces, values, formError: message, ...lookups,
    });
  };
  let actorId;
  try { actorId = await projectCreationActor(req, db); }
  catch (error) { return next(error); }
  if (!actorId) return res.status(403).render('errors/message', { title: 'Staff account required', message: 'Sign in with a database-backed administrator account, or configure a local administrator actor for the demo login.' });

  const body = req.body || {};
  const text = key => typeof body[key] === 'string' ? body[key].trim() : '';
  const name = text('name').slice(0, 100);
  const pillarText = text('pillar');
  const province = provinces.includes(text('province')) ? text('province') : '';
  const village = text('location').slice(0, 100);
  const mission = text('mission').slice(0, 700);
  const description = text('description').slice(0, 700);
  const budgetText = text('budget');
  const latitudeText = text('latitude');
  const longitudeText = text('longitude');
  const budget = budgetText ? Number(budgetText) : null;
  const latitude = latitudeText ? Number(latitudeText) : null;
  const longitude = longitudeText ? Number(longitudeText) : null;
  const employeeIds = (Array.isArray(body.employees) ? body.employees : body.employees ? [body.employees] : []).map(String);
  const values = { name, pillar: pillarText, province, location: village, mission, description, budget: budgetText, latitude: latitudeText, longitude: longitudeText, employees: employeeIds, projectId };
  if (!name) return renderFormError(422, 'Project name is required.', values);
  if (text('name').length > 100) return renderFormError(422, 'Project name must be 100 characters or fewer.', values);
  if (budgetText && (!Number.isFinite(budget) || budget <= 0)) return renderFormError(422, 'Enter a budget greater than zero, or leave it blank for now.', values);
  if (Boolean(latitudeText) !== Boolean(longitudeText)) return renderFormError(422, 'Enter both coordinates or leave both blank.', values);
  if (latitudeText && (!Number.isFinite(latitude) || Math.abs(latitude) > 90)) return renderFormError(422, 'Latitude must be between -90 and 90.', values);
  if (longitudeText && (!Number.isFinite(longitude) || Math.abs(longitude) > 180)) return renderFormError(422, 'Longitude must be between -180 and 180.', values);
  if (pillarText && !/^\d+$/.test(pillarText)) return renderFormError(422, 'Choose a valid project pillar.', values);
  if (employeeIds.some(id => !/^\d+$/.test(id))) return renderFormError(422, 'Choose valid team members.', values);

  try {
    const savedProjectId = await db.transaction(async trx => {
      await trx.raw('LOCK TABLE public.project IN SHARE ROW EXCLUSIVE MODE');
      const existing = projectId ? await trx('project').where({ project_id: projectId, project_status: 'Planned' }).first('project_id') : null;
      if (projectId && !existing) {
        const error = new Error('Only Planning projects can be edited.');
        error.status = 404;
        throw error;
      }
      const duplicate = await trx('project').whereRaw('lower(btrim(project_name)) = lower(btrim(?))', [name])
        .modify(query => { if (projectId) query.whereNot('project_id', projectId); }).first('project_id');
      if (duplicate) {
        const error = new Error('A project with this name already exists. Choose a unique name.');
        error.status = 409;
        throw error;
      }
      if (pillarText && !await trx('pillar').where({ pillar_id: Number(pillarText), is_active: true }).first('pillar_id')) {
        const error = new Error('That project pillar is unavailable. Choose another.');
        error.status = 422;
        throw error;
      }
      if (employeeIds.length) {
        const validWorkers = await trx('user_account as account')
          .join('user_role as access', 'access.user_id', 'account.user_id')
          .join('role', 'role.role_id', 'access.role_id')
          .whereIn('account.user_id', employeeIds.map(Number)).where('account.account_status', 'Active')
          .where('role.role_name', 'Worker').whereNull('account.removed_at').distinct('account.user_id');
        if (validWorkers.length !== new Set(employeeIds).size) {
          const error = new Error('One or more selected team members are no longer available.');
          error.status = 422;
          throw error;
        }
      }
      const projectFields = {
        project_name: name,
        pillar_id: pillarText ? Number(pillarText) : null,
        region_or_island: province || null,
        city_or_village: village || null,
        specific_location: null,
        latitude,
        longitude,
        mission: mission || null,
        description: description || null,
        project_status: 'Planned',
      };
      const [saved] = projectId
        ? await trx('project').where({ project_id: projectId }).update({ ...projectFields, updated_at: trx.fn.now() }).returning('project_id')
        : await trx('project').insert({ ...projectFields, created_by: actorId }).returning('project_id');
      const savedId = projectId || saved.project_id;
      await trx('project_budget').where({ project_id: savedId, budget_status: 'Draft' }).del();
      if (budget !== null) await trx('project_budget').insert({ project_id: savedId, approved_amount: budget, budget_status: 'Draft' });
      const currentAssignments = await trx('worker_project_assignment').where({ project_id: savedId, assignment_status: 'Active' });
      const removedAssignments = currentAssignments.filter(row => !employeeIds.includes(String(row.user_id)));
      if (removedAssignments.length) await trx('worker_project_assignment').whereIn('assignment_id', removedAssignments.map(row => row.assignment_id)).update({ assignment_status: 'Inactive', end_date: trx.raw('GREATEST(CURRENT_DATE, assigned_date)') });
      const addedIds = [...new Set(employeeIds)].filter(userId => !currentAssignments.some(row => row.user_id === Number(userId)));
      if (addedIds.length) await trx('worker_project_assignment').insert(addedIds.map(userId => ({
        user_id: Number(userId), project_id: savedId, assignment_role: 'Project team', assignment_status: 'Active',
      })));
      await trx('audit_log').insert({ user_id: actorId, entity_name: 'project', record_id: savedId, action_type: projectId ? 'Updated' : 'Created', change_summary: 'Planning project and team saved.' });
      return savedId;
    });
    return res.redirect(303, `/admin/projects/${savedProjectId}`);
  } catch (error) {
    if (error.status) return renderFormError(error.status, error.message, values);
    return next(error);
  }
});
router.get('/admin/finances', requireWorkspaceAccess, (req, res) => {
  res.redirect('/admin/statistics');
});
router.get('/admin/projects/:id/edit', requireWorkspaceAccess, async (req, res, next) => {
  const db = req.app.locals.db;
  const id = Number(req.params.id);
  if (!db || !/^\d+$/.test(req.params.id) || !Number.isSafeInteger(id) || id < 1) return res.sendStatus(404);
  try {
    const [rows, lookups, assignmentRows] = await Promise.all([
      getAdminProjectRows(req),
      liveProjectFormLookups(db),
      db('worker_project_assignment').select('user_id').where({ project_id: id, assignment_status: 'Active' }).whereNull('end_date'),
    ]);
    const project = rows.find(row => row.id === String(id));
    if (!project) return res.sendStatus(404);
    if (project.status !== 'Planning') return res.status(400).render('errors/message', { title: 'Project already launched', message: 'Only Planning projects can be edited.' });
    const values = {
      projectId: id, name: project.name, pillar: project.pillarId || '', province: project.province,
      location: project.village, budget: project.draftBudget || '', latitude: project.latitude ?? '',
      longitude: project.longitude ?? '', mission: project.mission || '', description: project.description || '',
      employees: assignmentRows.map(row => String(row.user_id)),
    };
    return res.set('Cache-Control', 'no-store').render('admin/project-create', {
      title: 'Edit planned project', liveData: true, editMode: true, provinces, values, formError: '', ...lookups,
    });
  } catch (error) { return next(error); }
});
async function changeProjectStatus(req, id, status, launching = false) {
  return req.app.locals.db.transaction(async trx => {
    const current = await trx('project').where({ project_id: id }).forUpdate().first();
    if (!current) throw Object.assign(new Error('This project could not be found.'), { status: 404 });
    const project = (await getWorkspaceProjects(trx)).find(row => row.id === String(id));
    if (launching && project.status !== 'Planning') throw Object.assign(new Error('Only Planning projects can be launched.'), { status: 409 });
    if (project.status === 'Planning' && status === 'In progress' && !isProjectReady(project)) throw Object.assign(new Error('Complete all project details and assign a worker before launch.'), { status: 400 });
    // Historical reporting/financial records prevent returning to an editable draft.
    if (project.status !== 'Planning' && status === 'Planning') {
      const historical = await trx('field_report').where({ project_id: id }).first() || await trx('expense').where({ project_id: id }).first() || await trx('donation_allocation').where({ project_id: id }).first();
      if (historical) throw Object.assign(new Error('A project with reports or financial records cannot return to Planning.'), { status: 409 });
    }
    await trx('project').where({ project_id: id }).update({ project_status: { Planning: 'Planned', 'In progress': 'Active', Completed: 'Completed' }[status], updated_at: trx.fn.now() });
    await trx('audit_log').insert({ user_id: req.user?.user_id || req.session.adminUserId || req.app.locals.localProjectActorId || null, entity_name: 'project', record_id: id, action_type: 'Updated', change_summary: `Project status: ${project.status} to ${status}.` });
  });
}
router.post('/admin/projects/:id/launch', requireWorkspaceAccess, async (req, res, next) => {
  const db = req.app.locals.db;
  const id = Number(req.params.id);
  if (!db || !/^\d+$/.test(req.params.id) || !Number.isSafeInteger(id) || id < 1) return res.sendStatus(404);
  try {
    await changeProjectStatus(req, id, 'In progress', true);
    return res.redirect(303, `/admin/projects/${id}`);
  } catch (error) { if (error.status) return res.status(error.status).render('errors/message', { title: 'Project not changed', message: error.message }); return next(error); }
});
router.post('/admin/projects/:id/status', requireWorkspaceAccess, async (req, res, next) => {
  const status = String(req.body.status || '');
  if (!projectStatusOptions.includes(status)) return res.status(400).render('errors/message', { title: 'Invalid project status', message: 'Choose Planning, In progress, or Completed.' });
  const db = req.app.locals.db;
  const id = Number(req.params.id);
  try {
    if (!db) {
      const project = [...projects, ...completedProjects].find(item => item.id === req.params.id);
      if (!project) return res.sendStatus(404);
      if (project.status === 'Planning' && status === 'In progress' && !isProjectReady(project)) return res.status(400).render('errors/message', { title: 'Project details incomplete', message: 'Complete all required project details before moving it to In progress.' });
      project.status = status;
      project.launched = status !== 'Planning';
      if (status === 'Completed' && !project.completed) project.completed = new Date().toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
      if (status !== 'Completed') delete project.completed;
      return res.redirect(303, `/admin/projects/${project.id}`);
    }
    if (!/^\d+$/.test(req.params.id) || !Number.isSafeInteger(id) || id < 1) return res.sendStatus(404);
    await changeProjectStatus(req, id, status);
    return res.redirect(303, `/admin/projects/${id}`);
  } catch (error) { if (error.status) return res.status(error.status).render('errors/message', { title: 'Project not changed', message: error.message }); return next(error); }
});
router.post('/admin/projects/:id/delete', requireWorkspaceAccess, async (req, res, next) => {
  const db = req.app.locals.db;
  const id = Number(req.params.id);
  if (!db || !/^\d+$/.test(req.params.id) || !Number.isSafeInteger(id) || id < 1) return res.sendStatus(404);
  try {
    await db.transaction(async trx => {
      const project = await trx('project').where({ project_id: id, project_status: 'Planned' }).forUpdate().first('project_id');
      if (!project) {
        const error = new Error('Only Planning projects can be deleted.');
        error.status = 409;
        throw error;
      }
      const [report, expense, allocation] = await Promise.all([
        trx('field_report').where({ project_id: id }).first('report_id'),
        trx('expense').where({ project_id: id }).first('expense_id'),
        trx('donation_allocation').where({ project_id: id }).first('allocation_id'),
      ]);
      if (report || expense || allocation) {
        const error = new Error('This project has reports or financial records and cannot be deleted.');
        error.status = 409;
        throw error;
      }
      const formVersions = trx('project_form_version').select('form_version_id').where({ project_id: id });
      await trx('project_form_question').whereIn('form_version_id', formVersions).del();
      await trx('project_form_version').where({ project_id: id }).del();
      await trx('worker_project_assignment').where({ project_id: id }).del();
      await trx('project_budget').where({ project_id: id }).del();
      await trx('project_milestone').where({ project_id: id }).del();
      await trx('project').where({ project_id: id }).del();
      await trx('audit_log').insert({ user_id: req.user?.user_id || req.session.adminUserId || req.app.locals.localProjectActorId || null, entity_name: 'project', record_id: id, action_type: 'Deleted', change_summary: 'Eligible Planning project deleted.' });
    });
    return res.redirect(303, '/admin/projects');
  } catch (error) {
    if (error.status) return res.status(error.status).render('errors/message', { title: 'Project could not be deleted', message: error.message });
    return next(error);
  }
});
router.get('/admin/projects/:id', requireWorkspaceAccess, async (req, res) => {
  const liveData = Boolean(req.app.locals.db);
  const project = (await getAdminProjectRows(req)).find(item => item.id === req.params.id);
  if (!project) return res.status(404).render('errors/message', { title: 'Project not found', message: 'We could not find that project.' });
  project.city = project.village || String(project.location || '').split(',')[0].trim();
  project.region = broadRegions.find(region => region.provinces.includes(project.province))?.label || '';
  const team = liveData
    ? project.employees.map(name => ({ name, role: 'Assigned project member' }))
    : getEmployeeProfiles(project.employees);
  res.render('admin/project-detail', { title: project.name, project, team, liveData, currencyLabel: liveData ? (process.env.WORKSPACE_CURRENCY_CODE || 'SBD').toUpperCase() : '$', projectReady: isProjectReady(project) });
});
router.get('/admin/content', requireWorkspaceAccess, async (req, res) => {
  const saved = res.locals.productionAuth ? {} : readContent().involved || {};
  const emailTemplate = {
    subject: saved['email-subject'] || defaultInquiryEmail.subject,
    body: saved['email-body'] || defaultInquiryEmail.body,
  };
  if (req.app.locals.db) {
    try {
      const published = await readPublishedContent(req.app.locals.db, 'involved');
      emailTemplate.subject = published['email-subject'] || emailTemplate.subject;
      emailTemplate.body = published['email-body'] || emailTemplate.body;
    } catch (error) {
      console.error('Email template read failed:', error.code || error.name);
    }
  }
  res.render('admin/edit-page', { title: 'Edit Page', editorConfig, emailTemplate });
});

router.post('/admin/content/photos', requireWorkspaceAccess, express.raw({
  type: ['image/jpeg', 'image/png', 'image/webp'],
  limit: uploadLimit
}), async (req, res) => {
  if (res.locals.productionAuth) {
    try {
      const storage = req.app.locals.cmsMedia || require('../services/cms-media').createCmsMedia();
      const src = await storage.upload(req.app.locals.db, req.body, req.user.user_id);
      return res.status(201).json({ src });
    } catch (error) {
      console.error('CMS image save failed:', error.code || error.name);
      return res.status(error.status || 503).json({ message: error.status ? error.message : 'The image could not be saved. Please try again.' });
    }
  }
  const src = storePhoto(req.body);
  if (!src) return res.status(400).json({ message: 'Choose a JPEG, PNG, or WebP photo up to 5 MB.' });
  return res.status(201).json({ src });
});

router.post('/admin/content/publish', requireWorkspaceAccess, express.json({ limit: '256kb' }), async (req, res) => {
  let publicMedia = new Set();
  if (res.locals.productionAuth) {
    const rows = await req.app.locals.db('media_asset').whereLike('storage_key', 'cms-public/%').select('file_url');
    publicMedia = new Set(rows.map(row => row.file_url));
  }
  const changes = validateChanges(req.body, publicMedia, { allowLocalUploads: !res.locals.productionAuth });
  if (!changes || !Object.values(changes).some(fields => Object.keys(fields).length)) {
    return res.status(400).json({ message: 'There are no valid changes to publish.' });
  }
  const { db, localDatabase } = req.app.locals;
  if (db && !localDatabase && !res.locals.productionAuth) {
    return res.status(503).json({ message: 'Demo publishing requires a local database.' });
  }
  try {
    if (db) await publishDatabaseContent(db, changes, req.user?.user_id || res.locals.demoUser.userId, { production: Boolean(res.locals.productionAuth) });
    else publishContent(changes);
    return res.json({ message: 'Changes published to the website.' });
  } catch (error) {
    console.error('CMS publish failed:', error.code || error.name);
    return res.status(503).json({ message: 'Changes could not be saved. Please try again.' });
  }
});

router.get('/admin/employees/:id', requireWorkspaceAccess, (req, res) => {
  const employee = employeeProfiles.find(profile => profile.id === req.params.id);
  if (!employee) return res.status(404).render('errors/message', { title: 'Employee not found', message: 'We could not find that employee.' });
  const profile = getEmployeeProfiles([employee.name])[0];
  res.render('admin/employee-profile', { title: employee.name, employee: profile, preview: false, returnTo: employeeReturnTo(req.query.returnTo, '/admin/statistics?view=employees') });
});
router.get('/admin/messages/:id', requireWorkspaceAccess, (req, res) => {
  const employee = employeeProfiles.find(profile => profile.id === req.params.id);
  if (!employee) return res.status(404).render('errors/message', { title: 'Chat not found', message: 'We could not find that mock chat.' });
  res.render('admin/mock-chat', { title: `Chat with ${employee.name}`, employee, preview: false });
});
router.get('/admin/statistics', requireWorkspaceAccess, async (req, res) => {
  const liveData = Boolean(req.app.locals.db);
  const projectRows = liveData ? await getAdminProjectRows(req) : getPreviewProjectRows();
  const pillarNames = liveData ? await getAdminPillarNames(req) : pillars;
  const currencyLabel = liveData ? (process.env.WORKSPACE_CURRENCY_CODE || 'SBD').toUpperCase() : '$';
  res.render('admin/statistics', {
    title: 'Statistics', ...buildStatistics('', '', projectRows, liveData, pillarNames),
    pillarFinanceRows: buildFinanceSummary(projectRows, liveData, pillarNames).pillarRows,
    preview: false, liveData, currencyLabel,
    showEmployees: !liveData && req.query.view === 'employees', showMap: false,
    employeeDirectoryUrl: statisticsLink('/admin/statistics', '', '', 'employees'),
    mapUrl: statisticsLink('/admin/statistics', '', '', 'map'),
    backToStatisticsUrl: statisticsLink('/admin/statistics', '', '')
  });
});
router.getAdminProjectRows = getAdminProjectRows;
module.exports = router;
