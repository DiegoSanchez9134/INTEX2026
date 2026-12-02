const test = require('node:test');
const assert = require('node:assert/strict');
const knex = require('knex');
const app = require('../index');
const { saveUser } = require('../services/user-management');
const { hasPermission } = require('../services/access-control');
const { createVerifiedUserAccess } = require('../middleware/user-management-access');
const { createUserRouter } = require('../routes/users');
const testDb = process.env.SRCA_USER_TEST_DB;

test('local user management works against isolated PostgreSQL', { skip: !testDb }, async () => {
  assert.match(testDb, /^srca_user_test_[a-f0-9]+$/);
  const db = knex({ client: 'pg', connection: { host: process.env.SRCA_TEST_PG_HOST || '127.0.0.1', port: Number(process.env.SRCA_TEST_PG_PORT || 5432), user: process.env.SRCA_TEST_PG_USER || 'postgres', password: process.env.SRCA_TEST_PG_PASSWORD, database: testDb }, pool: { min: 0, max: 4 } });
  let server;
  const body = (first, email, roles = []) => ({ first_name: first, last_name: 'Example', email, roles });
  try {
    await db.raw(require('node:fs').readFileSync(require('node:path').join(__dirname, '../migrations/001_case_insensitive_account_email.sql'), 'utf8'));
    const [{ user_id: actor }] = await db('user_account').insert({ first_name: 'Demo', last_name: 'Manager', email: 'manager@example.test', account_status: 'Active' }).returning('user_id');
    const [{ role_id: manager }] = await db('role').insert({ role_name: 'Tech/Admin Staff' }).returning('role_id');
    const [{ role_id: worker }] = await db('role').insert({ role_name: 'Worker' }).returning('role_id');
    const [{ permission_id }] = await db('permission').insert({ permission_name: 'Manage access' }).returning('permission_id');
    await db('role_permission').insert({ role_id: manager, permission_id });
    await db('user_role').insert({ user_id: actor, role_id: manager, assigned_by: actor });
    assert.equal(await hasPermission(db, actor, 'Manage access'), true);
    assert.equal(await hasPermission(db, actor, 'Nonexistent permission'), false);
    assert.equal(await hasPermission(db, 999999, 'Manage access'), false);
    const input = body('Alex', 'Alex@Example.test', [String(worker)]);
    const id = await saveUser(db, { id: actor, source: 'demo' }, null, input);
    let user = await db('user_account').where('user_id', id).first();
    assert.equal(user.email, 'alex@example.test');
    assert.equal(user.account_status, 'Invited');
    assert.equal((await db('user_role').where({ user_id: id, role_id: worker }).first()).assigned_by, actor);
    await assert.rejects(saveUser(db, { id: actor, source: 'demo' }, null, body('Duplicate', 'ALEX@example.test')), /already exists/);
    await assert.rejects(db('user_account').insert({ email: ' ALEX@example.test ' }), error => error.code === '23505');
    await assert.rejects(saveUser(db, { id: actor, source: 'demo' }, actor, { ...body('Demo', 'manager@example.test'), account_status: 'Deactivated' }), /must remain active/);
    await saveUser(db, { id: actor, source: 'demo' }, id, { ...body('Alexa', 'alex@example.test', [String(worker), String(manager)]), account_status: 'Active' });
    user = await db('user_account').where('user_id', id).first();
    assert.equal(user.first_name, 'Alexa');
    assert.equal(user.account_status, 'Active');
    assert.equal((await db('user_role').where('user_id', id)).length, 2);
    const audit = await db('audit_log').where({ entity_name: 'user_account', record_id: id });
    assert.equal(audit.length, 2);
    assert.ok(audit.every(entry => entry.user_id === null));
    await saveUser(db, { id: actor, source: 'demo' }, id, {}, true);
    assert.equal((await db('user_account').where('user_id', id).first()).account_status, 'Deactivated');
    assert.equal((await db('user_role').where('user_id', id)).length, 2);
    const concurrent = await Promise.allSettled([
      saveUser(db, { id: actor, source: 'demo' }, null, body('First', 'parallel@example.test')),
      saveUser(db, { id: actor, source: 'demo' }, null, body('Second', 'PARALLEL@example.test'))
    ]);
    assert.equal(concurrent.filter(result => result.status === 'fulfilled').length, 1);
    assert.equal((await db('user_account').whereRaw('lower(email) = ?', ['parallel@example.test'])).length, 1);

    app.locals.localUserDirectoryDb = db;
    app.locals.localUserActorId = actor;
    server = app.listen(0);
    await new Promise(resolve => server.once('listening', resolve));
    const base = `http://127.0.0.1:${server.address().port}`;
    const login = await fetch(base + '/login', { method: 'POST', body: new URLSearchParams({ email: 'test@test.com', password: 'test123456789' }), redirect: 'manual' });
    const cookie = login.headers.get('set-cookie').split(';')[0];
    const headers = { cookie };
    const page = await (await fetch(base + '/admin/users/new', { headers })).text();
    assert.match(page, /Create User/);
    const token = page.match(/name="csrf" value="([a-f0-9]{64})"/)[1];
    const valid = new URLSearchParams({ first_name: 'Taylor', last_name: 'Example', email: 'taylor@example.test', roles: String(worker) });
    assert.equal((await fetch(base + '/admin/users', { method: 'POST', headers, body: valid, redirect: 'manual' })).status, 403);
    valid.set('csrf', token);
    const created = await fetch(base + '/admin/users', { method: 'POST', headers, body: valid, redirect: 'manual' });
    assert.equal(created.status, 303);
    const details = await (await fetch(base + created.headers.get('location'), { headers })).text();
    assert.match(details, /Taylor Example/);
    assert.match(details, /Worker/);
    const url = created.headers.get('location').split('?')[0];
    const editPage = await fetch(base + url + '/edit', { headers });
    assert.equal(editPage.status, 200);
    assert.match(await editPage.text(), /Taylor/);
    const invalidEdit = new URLSearchParams({ first_name: 'Taylor Edited', last_name: 'Example', email: 'bad-email', account_status: 'Active', roles: String(worker), csrf: token, user_id: String(actor) });
    const invalidResponse = await fetch(base + url + '/update', { method: 'POST', headers, body: invalidEdit, redirect: 'manual' });
    assert.equal(invalidResponse.status, 400);
    const invalidHtml = await invalidResponse.text();
    assert.match(invalidHtml, /Taylor Edited/);
    assert.match(invalidHtml, /Enter a valid email address/);
    assert.ok(invalidHtml.includes(`action="${url}/update"`));
    const edit = new URLSearchParams({ first_name: 'Taylor Edited', last_name: 'Example', email: 'taylor-edited@example.test', account_status: 'Active', roles: String(worker), csrf: token });
    assert.equal((await fetch(base + url + '/update', { method: 'POST', headers, body: edit, redirect: 'manual' })).status, 303);
    assert.equal((await db('user_account').where('email', 'taylor-edited@example.test').first()).account_status, 'Active');
    const duplicate = new URLSearchParams({ first_name: 'Taylor', last_name: 'Example', email: 'MANAGER@example.test', account_status: 'Active', roles: String(worker), csrf: token });
    assert.equal((await fetch(base + url + '/update', { method: 'POST', headers, body: duplicate, redirect: 'manual' })).status, 409);
    assert.equal((await fetch(base + url + '/delete', { method: 'POST', headers, body: new URLSearchParams({ csrf: token }), redirect: 'manual' })).status, 400);
    assert.equal((await fetch(base + url + '/delete', { method: 'POST', headers, body: new URLSearchParams({ csrf: token, confirm: 'yes' }), redirect: 'manual' })).status, 303);
    assert.equal((await db('user_account').where('email', 'taylor-edited@example.test').first()).account_status, 'Deactivated');
    assert.equal((await fetch(base + url + '/delete', { method: 'POST', headers, body: new URLSearchParams({ csrf: token, confirm: 'yes' }), redirect: 'manual' })).status, 409);
    edit.set('account_status', 'Active');
    assert.equal((await fetch(base + url + '/update', { method: 'POST', headers, body: edit, redirect: 'manual' })).status, 303);
    assert.equal((await db('user_account').where('email', 'taylor-edited@example.test').first()).account_status, 'Active');

    // Exercise the provider-neutral production adapter with test-only simulated identities.
    const [{ user_id: unprivileged }] = await db('user_account').insert({ first_name: 'Field', last_name: 'Worker', email: 'field@example.test', account_status: 'Active' }).returning('user_id');
    await db('user_role').insert({ user_id: unprivileged, role_id: worker, assigned_by: actor });
    const express = require('express');
    const prod = express();
    prod.set('view engine', 'ejs');
    prod.set('views', require('node:path').join(__dirname, '../views'));
    prod.use(express.urlencoded({ extended: false }));
    prod.use((req, res, next) => { res.locals.path = req.path; req.session = { userCsrf: 'a'.repeat(64) }; next(); });
    const authorize = createVerifiedUserAccess({ db, getVerifiedUserId: req => {
      const identities = { manager: actor, worker: unprivileged };
      return identities[req.get('x-test-identity')];
    } });
    prod.use(createUserRouter({ authorize, context: req => req.userManagementContext }));
    const prodServer = prod.listen(0);
    await new Promise(resolve => prodServer.once('listening', resolve));
    const prodBase = `http://127.0.0.1:${prodServer.address().port}`;
    try {
      assert.equal((await fetch(prodBase + '/admin/users')).status, 401);
      assert.equal((await fetch(prodBase + '/admin/users', { headers: { 'x-test-identity': 'worker' } })).status, 403);
      assert.equal((await fetch(prodBase + '/admin/users', { headers: { 'x-test-identity': 'manager' } })).status, 200);
      const create = await fetch(prodBase + '/admin/users', { method: 'POST', headers: { 'x-test-identity': 'manager' }, body: new URLSearchParams({ first_name: 'Production', last_name: 'Example', email: 'production@example.test', csrf: 'a'.repeat(64) }), redirect: 'manual' });
      assert.equal(create.status, 303);
      const createdUser = await db('user_account').where('email', 'production@example.test').first();
      const log = await db('audit_log').where({ entity_name: 'user_account', record_id: createdUser.user_id }).first();
      assert.equal(log.user_id, actor);
      assert.doesNotMatch(log.change_summary, /Local demo/);
      await db('user_account').where('user_id', actor).update({ account_status: 'Suspended' });
      assert.equal((await fetch(prodBase + '/admin/users', { headers: { 'x-test-identity': 'manager' } })).status, 403);
    } finally { prodServer.closeAllConnections(); await new Promise(resolve => prodServer.close(resolve)); }

  } finally {
    delete app.locals.localUserDirectoryDb; delete app.locals.localUserActorId;
    if (server) { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
    await db.destroy();
  }
});
