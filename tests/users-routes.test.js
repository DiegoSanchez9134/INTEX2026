// User directory queries, access checks and rendered account values.
const test = require('node:test');
const assert = require('node:assert/strict');
const knex = require('knex');
const app = require('../index');
const { getUserDirectory, filtersFromQuery } = require('../services/user-directory');

test('directory queries bind filters and preserve multiple roles', async () => {
  const db = knex({ client: 'pg' });
  const calls = [];
  db.client.acquireConnection = async () => ({});
  db.client.releaseConnection = async () => {};
  db.client._query = async (_connection, query) => {
    calls.push(query);
    let rows;
    if (query.sql.includes('from "role"')) rows = [{ role_id: 1, role_name: 'Worker' }];
    else if (query.sql.includes('filter (where')) rows = [{ total: 16, active: 16, invited: 0, inactive: 0 }];
    else if (query.sql.includes('count(')) rows = [{ count: '16' }];
    else rows = [{ user_id: 1, first_name: 'Nora', last_name: 'Reed', email: 'nora@example.test', account_status: 'Active', last_login_at: null, roles: ['Partner', 'Worker'] }];
    query.response = { rows, command: 'SELECT' };
    return query;
  };
  const result = await getUserDirectory(db, { search: 'Nora%_', tab: 'active', page: '2' });
  assert.equal(result.pages, 2);
  assert.equal(result.total, 16);
  assert.deepEqual(result.users[0].roles, ['Partner', 'Worker']);
  const list = calls.find(call => call.sql.includes('array_agg'));
  assert.ok(list.bindings.includes('%Nora\\%\\_%'));
  assert.ok(list.bindings.includes('Active'));
  assert.equal(list.bindings.at(-1), 15);
  assert.doesNotMatch(list.sql, /Nora/);
  assert.equal(filtersFromQuery({ page: '-3', tab: 'invalid' }).page, 1);
  assert.equal(filtersFromQuery({ tab: 'invalid' }).tab, 'active');
  await db.destroy();
});

test('local demo directory requires sign-in and account mutations stay unavailable', async () => {
  const server = app.listen(0);
  await new Promise(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    assert.equal((await fetch(base + '/admin/users', { redirect: 'manual' })).headers.get('location'), '/login');
    const login = await fetch(base + '/login', { method: 'POST', body: new URLSearchParams({ email: 'test@test.com', password: 'test123456789' }), redirect: 'manual' });
    const cookie = login.headers.get('set-cookie').split(';')[0];
    const page = await fetch(base + '/admin/users', { headers: { cookie } });
    assert.equal(page.status, 200);
    assert.match(await page.text(), /User directory unavailable/);
    for (const [method, url] of [['GET', '/admin/users/1'], ['POST', '/admin/users'], ['POST', '/admin/users/1/update'], ['POST', '/admin/users/1/delete']]) {
      const response = await fetch(base + url, { method, headers: { cookie } });
      assert.equal(response.status, 503, `${method} ${url}`);
    }
  } finally { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
});


test('connected directory renders database data and escapes account values', async () => {
  const db = knex({ client: 'pg' });
  db.client.acquireConnection = async () => ({});
  db.client.releaseConnection = async () => {};
  db.client._query = async (_connection, query) => {
    let rows;
    if (query.sql.includes('from "role"')) rows = [{ role_id: 1, role_name: 'Worker' }];
    else if (query.sql.includes('filter (where')) rows = [{ total: 16, active: 16, invited: 0, inactive: 0 }];
    else if (query.sql.includes('count(')) rows = [{ count: '16' }];
    else rows = [{ user_id: 1, first_name: '<Nora>', last_name: 'Reed', email: 'nora@example.test', account_status: 'Active', last_login_at: null, roles: ['Partner', 'Worker'] }];
    query.response = { rows, command: 'SELECT' };
    return query;
  };
  app.locals.localUserDirectoryDb = db;
  const server = app.listen(0);
  await new Promise(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const login = await fetch(base + '/login', { method: 'POST', body: new URLSearchParams({ email: 'test@test.com', password: 'test123456789' }), redirect: 'manual' });
    const cookie = login.headers.get('set-cookie').split(';')[0];
    const response = await fetch(base + '/admin/users?tab=active', { headers: { cookie } });
    assert.equal(response.status, 200);
    const html = await response.text();
    assert.match(html, /&lt;Nora&gt; Reed/);
    assert.match(html, /Partner, Worker/);
    assert.match(html, /tab=active&amp;page=2/);
    assert.match(html, /Active Users/);
    assert.match(html, /Requests/);
    assert.doesNotMatch(html, /Apply filters|Clear filters/);
    assert.match(html, /aria-label="View &lt;Nora&gt; Reed" title="View"/);
    const requests = await fetch(base + '/admin/users?tab=requests', { headers: { cookie } });
    const requestsHtml = await requests.text();
    assert.match(requestsHtml, /class="users-request-row"/);
    assert.match(requestsHtml, /data-view-user aria-label="View request from &lt;Nora&gt; Reed"/);
    assert.doesNotMatch(requestsHtml, />View request<|<th scope="col">Action<\/th>/);
    app.set('env', 'production');
    assert.equal((await fetch(base + '/admin/users', { headers: { cookie } })).status, 503);
  } finally {
    app.set('env', 'development');
    delete app.locals.localUserDirectoryDb;
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
    await db.destroy();
  }
});
