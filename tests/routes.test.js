const test = require('node:test');
const assert = require('node:assert/strict');
const app = require('../index');
const ejs = require('ejs');
const path = require('node:path');
const { buildDonorPage } = require('../services/donors');
const donorFixtures = require('../data/donor-preview');

let server, base;
test.before(async () => {
  server = app.listen(0);
  await new Promise(resolve => server.once('listening', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});
test.after(() => server.close());

test('public routes render the same three navigation links', async () => {
  for (const route of ['/', '/about', '/get-involved', '/privacy', '/login', '/signup']) {
    const response = await fetch(base + route);
    assert.equal(response.status, 200, route);
    const html = await response.text();
    const nav = html.match(/<nav class="public-nav"[\s\S]*?<\/nav>/)[0];
    assert.deepEqual([...nav.matchAll(/href="([^"]+)"/g)].map(x => x[1]), ['/', '/about', '/get-involved']);
  }
});
test('private routes fail closed and references are not public', async () => {
  for (const route of ['/profile', '/admin', '/admin/projects/1', '/admin/users', '/admin/donors', '/admin/finances', '/admin/content', '/admin/communications', '/field', '/field/projects/1', '/field/reporting']) {
    assert.equal((await fetch(base + route)).status, 503, route);
  }
  assert.equal((await fetch(base + '/SRCA-V13-Codex-Implementation.md')).status, 404);
  assert.equal((await fetch(base + '/not-a-page')).status, 404);
  assert.equal((await fetch(base + '/health/live')).status, 200);
  assert.equal((await fetch(base + '/health/ready')).status, 503);
});
test('workspace templates render with their locked navigation', async () => {
  const cases = [
    ['admin/overview', '/admin', ['Overview', 'Projects', 'User Management', 'Donor Page', 'Finances', 'Edit Page', 'Communications']],
    ['admin/projects', '/admin/projects'], ['admin/project-detail', '/admin/projects/1'], ['admin/users', '/admin/users'],
    ['admin/donors', '/admin/donors'], ['admin/finances', '/admin/finances'], ['admin/edit-page', '/admin/content'], ['admin/communications', '/admin/communications'],
    ['field/home', '/field', ['Home', 'Projects', 'Reporting']], ['field/projects', '/field/projects'], ['field/project-detail', '/field/projects/1'], ['field/reporting', '/field/reporting'], ['auth/profile', '/profile']
  ];
  for (const [template, route, labels] of cases) {
    const html = await ejs.renderFile(path.join(__dirname, '../views', `${template}.ejs`), { title: 'Test', path: route, ...(template === 'admin/donors' ? { ...buildDonorPage(donorFixtures, {}, '/dev/donors'), preview: true } : {}) });
    if (labels) {
      const nav = html.match(/<nav (?:class="field-nav"|aria-label="Admin navigation")[\s\S]*?<\/nav>/)[0];
      assert.deepEqual([...nav.matchAll(/<a [^>]+>([^<]+)<\/a>/g)].map(x => x[1]), labels);
    }
  }
});
