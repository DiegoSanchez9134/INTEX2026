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
  for (const route of ['/', '/about', '/get-involved', '/privacy', '/login', '/signup', '/accept-invitation']) {
    const response = await fetch(base + route);
    assert.equal(response.status, 200, route);
    const html = await response.text();
    const nav = html.match(/<nav class="public-nav"[\s\S]*?<\/nav>/)[0];
    assert.deepEqual([...nav.matchAll(/href="([^"]+)"/g)].map(x => x[1]), ['/', '/about', '/get-involved']);
    assert.match(html, /href="\/login">Log in/);
  }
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
  assert.match(dashboard, />Admin Workspace<\/a>/);
  assert.match(dashboard, />Field Workspace<\/a>/);
  assert.match(dashboard, /class="admin-header-actions"[\s\S]*Log Out[\s\S]*class="workspace-heading"/);
  const profile = await (await fetch(base + '/profile', { headers })).text();
  assert.match(profile, /<dd>Test Tester<\/dd>[\s\S]*<dd>test@test.com<\/dd>[\s\S]*<dd>Admin<\/dd>/);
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
    assert.equal(productionLogin.status, 404);
    assert.equal(productionLogin.headers.get('set-cookie'), null);
  } finally { app.set('env', previous); }
  assert.equal((await fetch(base + '/SRCA-V13-Codex-Implementation.md')).status, 404);
  assert.equal((await fetch(base + '/not-a-page')).status, 404);
  assert.equal((await fetch(base + '/health/live')).status, 200);
  assert.equal((await fetch(base + '/health/ready')).status, 503);
});
test('brand uses the configured CDN and falls back to local assets', async () => {
  const template = path.join(__dirname, '../views/partials/brand.ejs');
  assert.match(await ejs.renderFile(template, {}), /src="\/images\/mark.svg"/);
  assert.match(await ejs.renderFile(template, { assetCdnUrl: 'https://cdn.example.test' }), /src="https:\/\/cdn\.example\.test\/images\/mark.svg"/);
});
test('workspace templates render with their locked navigation', async () => {
  const cases = [
    ['admin/overview', '/admin', ['Overview', 'Projects', 'Statistics', 'User Management', 'Partner Inquiries', 'Edit Page', 'Communications', 'My Profile']],
    ['admin/users', '/admin/users'],
    ['admin/partner-inquiries', '/admin/partner-inquiries'], ['admin/edit-page', '/admin/content'], ['admin/communications', '/admin/communications'],
    ['field/home', '/field', ['Home', 'Projects', 'Reporting']], ['field/projects', '/field/projects'], ['field/project-detail', '/field/projects/1'], ['field/reporting', '/field/reporting'], ['auth/profile', '/profile']
  ];
  for (const [template, route, labels] of cases) {
    const html = await ejs.renderFile(path.join(__dirname, '../views', `${template}.ejs`), { title: 'Test', path: route, roles: ROLES });
    if (labels) {
      const nav = html.match(/<nav (?:class="field-nav"|aria-label="Admin navigation")[\s\S]*?<\/nav>/)[0];
      assert.deepEqual([...nav.matchAll(/<a [^>]+>([^<]+)<\/a>/g)].map(x => x[1]), labels);
    }
  }
});
