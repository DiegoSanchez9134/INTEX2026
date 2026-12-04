// Public and workspace routes, navigation and report review flows.
const test = require('node:test');
const assert = require('node:assert/strict');
const app = require('../index');
const ejs = require('ejs');
const path = require('node:path');
const { ROLES } = require('../services/user-policy');

let server, base;
test.before(async () => {
  server = app.listen(0);
  await new Promise(resolve => server.once('listening', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});
test.after(() => server.close());

test('public routes render the same three navigation links', async () => {
  for (const route of ['/', '/about', '/get-involved', '/privacy', '/signup', '/accept-invitation']) {
    const response = await fetch(base + route);
    assert.equal(response.status, 200, route);
    const html = await response.text();
    const nav = html.match(/<nav class="public-nav"[\s\S]*?<\/nav>/)[0];
    assert.deepEqual([...nav.matchAll(/href="([^"]+)"/g)].map(x => x[1]), ['/', '/get-involved', '/about']);
    const header = html.match(/<header class="site-header"[\s\S]*?<\/header>/)[0];
    const footer = html.match(/<footer class="site-footer"[\s\S]*?<\/footer>/)[0];
    assert.doesNotMatch(header, /href="\/(?:login|admin|field)"/);
    assert.doesNotMatch(footer, /href="\/login"/);
  }
  const login = await (await fetch(base + '/login')).text();
  assert.match(login, /name="email"/); assert.match(login, /name="password"/);
  assert.doesNotMatch(login, /<nav class="public-nav"/);
});
const workspacePaths = ['/profile', '/admin', '/admin/projects', '/admin/projects/water-access', '/admin/statistics', '/admin/users', '/admin/partner-inquiries', '/admin/finances', '/admin/content', '/admin/communications', '/field', '/field/projects', '/field/projects/1', '/field/reporting'];
test('the local demo admin can sign in, open both workspaces, and log out', async () => {
  for (const route of ['/admin', '/dev/projects']) {
    const unauthenticated = await fetch(base + route, { redirect: 'manual' });
    assert.equal(unauthenticated.headers.get('location'), '/login', route);
  }

  const signIn = password => fetch(base + '/login', {
    method: 'POST',
    body: new URLSearchParams({ email: 'test@test.com', password }),
    redirect: 'manual'
  });
  const incorrect = await signIn('wrong-password');
  assert.equal(incorrect.status, 401);
  assert.match(await incorrect.text(), /Email or password is incorrect\./);
  assert.equal(incorrect.headers.get('set-cookie'), null);

  const correct = await signIn('test123456789');
  assert.equal(correct.status, 303);
  assert.equal(correct.headers.get('location'), '/admin');
  const cookie = correct.headers.get('set-cookie').split(';')[0];
  const headers = { cookie };
  for (const route of [...workspacePaths, '/dev/projects', '/dev/projects/new']) {
    const response = await fetch(base + route, { headers });
    assert.equal(response.status, 200, route);
    assert.equal(response.headers.get('cache-control'), 'no-store', route);
    assert.doesNotMatch(await response.text(), /Development access is open/, route);
  }
  const dashboard = await (await fetch(base + '/admin', { headers })).text();
  assert.match(dashboard, /Test Tester<\/strong> · Admin/);
  assert.match(dashboard, /href="\/admin\/projects"/);
  assert.match(dashboard, /class="admin-public-link"/);
  assert.match(dashboard, /class="admin-header-actions"[\s\S]*Log Out[\s\S]*class="workspace-heading"/);
  const profile = await (await fetch(base + '/profile', { headers })).text();
  assert.match(profile, /profile-account-summary[\s\S]*test@test.com[\s\S]*Admin/);
  const inquiries = await (await fetch(base + '/admin/partner-inquiries', { headers })).text();
  assert.match(inquiries, /Fictional preview/);
  assert.match(inquiries, /Active Inquiries/);
  const logout = await fetch(base + '/logout', { method: 'POST', headers, redirect: 'manual' });
  assert.equal(logout.status, 303);
  assert.equal(logout.headers.get('location'), '/login');
  for (const route of ['/admin', '/field']) {
    const signedOut = await fetch(base + route, { headers, redirect: 'manual' });
    assert.equal(signedOut.headers.get('location'), route === '/field' ? '/login?returnTo=%2Ffield' : '/login');
  }
});
test('Planning projects can be saved with a unique name, edited, launched, and deleted before launch', async () => {
  const signIn = await fetch(base + '/login', { method: 'POST', body: new URLSearchParams({ email: 'test@test.com', password: 'test123456789' }), redirect: 'manual' });
  const headers = { cookie: signIn.headers.get('set-cookie').split(';')[0] };
  const createForm = await (await fetch(base + '/dev/projects/new', { headers })).text();
  assert.doesNotMatch(createForm, /name="category"|>Project type</);
  assert.match(createForm, /Optional in Planning · required to launch/);

  const duplicate = await fetch(base + '/dev/projects', { method: 'POST', headers, body: new URLSearchParams({ name: '  COMMUNITY   WATER ACCESS ' }), redirect: 'manual' });
  assert.equal(duplicate.status, 400);
  assert.match(await duplicate.text(), /Choose a unique project name/);
  const draft = await fetch(base + '/dev/projects', { method: 'POST', headers, body: new URLSearchParams({ name: 'Mobile Test Planning Project' }), redirect: 'manual' });
  assert.equal(draft.status, 302);
  const projectUrl = draft.headers.get('location');
  let detail = await (await fetch(base + projectUrl, { headers })).text();
  assert.match(detail, /Planning/);
  assert.match(detail, /Coordinates not set/);
  assert.match(detail, /Complete all project details before launch/);
  const blockedLaunch = await fetch(base + `${projectUrl}/launch`, { method: 'POST', headers });
  assert.equal(blockedLaunch.status, 400);

  const edit = await fetch(base + projectUrl, { method: 'POST', headers, body: new URLSearchParams({
    name: 'Mobile Test Planning Project', pillar: 'Education', province: 'Malaita Province', location: 'Auki', budget: '1000',
    latitude: '-8.767', longitude: '160.697', mission: 'Support learning.', description: 'Create a learning space.', employees: 'peter-sisi'
  }), redirect: 'manual' });
  assert.equal(edit.status, 302);
  const launched = await fetch(base + `${projectUrl}/launch`, { method: 'POST', headers, redirect: 'manual' });
  assert.equal(launched.status, 302);
  detail = await (await fetch(base + projectUrl, { headers })).text();
  assert.match(detail, /In progress/);
  assert.equal((await fetch(base + `${projectUrl}/delete`, { method: 'POST', headers })).status, 400);

  const temporary = await fetch(base + '/dev/projects', { method: 'POST', headers, body: new URLSearchParams({ name: 'Delete This Planning Project' }), redirect: 'manual' });
  const deleted = await fetch(base + `${temporary.headers.get('location')}/delete`, { method: 'POST', headers, redirect: 'manual' });
  assert.equal(deleted.status, 302);
  const projectList = await (await fetch(base + '/dev/projects', { headers })).text();
  assert.doesNotMatch(projectList, /Delete This Planning Project/);
  for (const statusClass of ['project-status-planning', 'project-status-in-progress', 'project-status-completed']) assert.match(projectList, new RegExp(statusClass));
});
test('Report Reviews queues pending projects and preserves reviewed details outside the queue', async () => {
  const signIn = await fetch(base + '/login', { method: 'POST', body: new URLSearchParams({ email: 'test@test.com', password: 'test123456789' }), redirect: 'manual' });
  const headers = { cookie: signIn.headers.get('set-cookie').split(';')[0] };
  const page = await (await fetch(base + '/admin/report-reviews', { headers })).text();
  assert.match(page, /Sample preview/);
  assert.match(page, /Projects awaiting review/);
  assert.match(page, /Community Water Access/);
  assert.doesNotMatch(page, /Community School Roof Repairs/);
  assert.doesNotMatch(page, /What work was completed/);
  const emptyProject = await fetch(base + '/dev/projects', { method: 'POST', headers, body: new URLSearchParams({ name: 'Report Review Empty Project' }), redirect: 'manual' });
  const emptyId = emptyProject.headers.get('location').split('/').pop();
  const emptyList = await (await fetch(base + '/admin/report-reviews/projects/' + emptyId, { headers })).text();
  assert.match(emptyList, /No reports awaiting review/);
  const approvedList = await (await fetch(base + '/admin/report-reviews/projects/school-roof', { headers })).text();
  assert.match(approvedList, /No reports awaiting review/);
  const listUrl = '/admin/report-reviews/projects/water-access';
  const list = await (await fetch(base + listUrl, { headers })).text();
  assert.match(list, /demo-901/);
  assert.match(list, /Mele Talo/);
  assert.match(list, /data-report-dialog/);
  assert.match(list, /data-view-report/);
  assert.match(list, /report-reviews.js/);
  const modal = await (await fetch(base + listUrl + '/reports/demo-901?modal=1', { headers })).text();
  assert.match(modal, /data-report-modal-body/);
  assert.match(modal, /What work was completed/);
  assert.match(modal, /name="decision" value="return"/);
  const detail = await (await fetch(base + listUrl + '/reports/demo-901', { headers })).text();
  assert.match(detail, /What work was completed/);
  assert.equal((await fetch(base + '/dev/projects/water-access/reports/latest', { headers })).status,404);
  const latest = await (await fetch(base + '/dev/projects/school-roof/reports/latest', { headers })).text();
  assert.match(latest, /Approved/);
  const csrf = detail.match(/name="csrf" value="([a-f0-9]+)"/)[1];
  const returned = await fetch(base + '/admin/report-reviews/demo-901', { method: 'POST', headers, body: new URLSearchParams({ csrf, project_id: 'water-access', decision: 'return', review_notes: 'Please add the date the water point reopened.' }), redirect: 'manual' });
  assert.equal(returned.status, 303);
  assert.equal(returned.headers.get('location'), listUrl + '?reviewed=returned');
  const updated = await (await fetch(base + returned.headers.get('location'), { headers })).text();
  assert.match(updated, /Report returned with your note/);
  assert.doesNotMatch(updated, /data-report-id="demo-901"/);
  assert.equal((await fetch(base + listUrl + '/reports/demo-901', { headers })).status,404);
  assert.equal((await fetch(base + listUrl + '/reports/demo-901?modal=1', { headers })).status,404);
  assert.equal((await fetch(base + '/admin/report-reviews/projects/learning-centre/reports/demo-901', { headers })).status, 404);
  const workerApp = await (await fetch(base + '/field/reporting', { headers })).text();
  assert.match(workerApp, /Please add the date the water point reopened/);
});
test('workspace access fails closed in production and reference files are not public', async () => {
  const previous = app.get('env');
  app.set('env', 'production');
  try {
    for (const route of workspacePaths) assert.equal((await fetch(base + route)).status, 503, route);
    for (const route of ['/dev/projects']) assert.equal((await fetch(base + route)).status, 404, route);
    const productionLogin = await fetch(base + '/login', {
      method: 'POST',
      body: new URLSearchParams({ email: 'test@test.com', password: 'test123456789' })
    });
    assert.equal(productionLogin.status, 503);
    assert.equal(productionLogin.headers.get('set-cookie'), null);
  } finally { app.set('env', previous); }
  assert.equal((await fetch(base + '/SRCA-V13-Codex-Implementation.md')).status, 404);
  assert.equal((await fetch(base + '/not-a-page')).status, 404);
  assert.equal((await fetch(base + '/health/live')).status, 200);
  assert.equal((await fetch(base + '/health/ready')).status, 503);
});
test('brand uses the configured CDN and falls back to local assets', async () => {
  const template = path.join(__dirname, '../views/partials/brand.ejs');
  assert.match(await ejs.renderFile(template, {}), /src="\/images\/srca-sunrise-mark.png"/);
  assert.match(await ejs.renderFile(template, { assetCdnUrl: 'https://cdn.example.test' }), /src="https:\/\/cdn\.example\.test\/images\/srca-sunrise-mark.png"/);
});
test('workspace templates render with their locked navigation', async () => {
  const signIn = await fetch(base + '/login', { method: 'POST', body: new URLSearchParams({ email: 'test@test.com', password: 'test123456789' }), redirect: 'manual' });
  const headers = { cookie: signIn.headers.get('set-cookie').split(';')[0] };
  for (const route of ['/admin/projects','/admin/users','/admin/partner-inquiries','/admin/content','/field','/field/projects/1','/field/reporting','/profile']) {
    const response = await fetch(base + route, { headers }); assert.equal(response.status, 200, route);
    const html = await response.text();
    if (route === '/field') {
      assert.match(html, /<nav class="field-project-tabs" aria-label="Project status">/);
    }
    if (route.startsWith('/field')) assert.doesNotMatch(html, /aria-label="Field navigation"/);
    if (route === '/admin/projects') {
      const nav = html.match(/<nav aria-label="Admin navigation"[\s\S]*?<\/nav>/)[0];
      assert.deepEqual([...nav.matchAll(/<a [^>]+>([^<]+)<\/a>/g)].map(x => x[1]), ['Projects','Statistics','Report Reviews','User Management','Partner Inquiries','Edit Page','My Profile']);
    }
  }
});
