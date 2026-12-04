// Role permissions, workspace access and account setup against PostgreSQL.
const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const knex = require('knex');
const app = require('../index');
const { hashPassword } = require('../services/admin-access');
const { hasPermission } = require('../services/access-control');
const fieldReports = require('../services/field-reports');
const { assignedProjects } = require('../services/field-projects');
const dbName = process.env.SRCA_ROLE_TEST_DB;

test('roles restrict workspaces, project access and account setup', { skip: !dbName }, async () => {
  assert.match(dbName, /^srca_role_test_[a-f0-9]+$/);
  const db = knex({ client: 'pg', connection: { host: '127.0.0.1', port: Number(process.env.SRCA_TEST_PG_PORT || 5432), user: process.env.SRCA_TEST_PG_USER || 'postgres', password: process.env.SRCA_TEST_PG_PASSWORD, database: dbName } });
  const read = path => readFileSync(join(__dirname, '..', path), 'utf8');
  let server;
  const previous = { db: app.locals.db, localDatabase: app.locals.localDatabase, localUserDirectoryDb: app.locals.localUserDirectoryDb, localUserActorId: app.locals.localUserActorId };
  try {
    for (const path of ['tests/fixtures/user-schema.sql', 'migrations/001_case_insensitive_account_email.sql', 'migrations/002_user_directory_removal.sql', 'db/local-admin-credentials.sql', 'migrations/016_role_permissions.sql', 'migrations/017_access_requests.sql']) await db.raw(read(path));
    await db.raw('ALTER TABLE project ADD COLUMN next_step text');
    await db.raw('CREATE TABLE field_report (report_id integer PRIMARY KEY, project_id integer, user_id integer, report_status text, submitted_at timestamptz, beneficiary_count integer); CREATE TABLE field_report_detail (report_id integer PRIMARY KEY, report_type text, note text)');
    await db.raw('CREATE TABLE project_form_version (project_id integer, version_status text)');
    const [{ user_id: adminId }] = await db('user_account').insert({ first_name: 'Tech', last_name: 'Tester', email: 'tech@example.test', account_status: 'Active' }).returning('user_id');
    const password = 'A sufficiently long password';
    const hash = await hashPassword(password);
    const roles = Object.fromEntries((await db('role')).map(row => [row.role_name, row.role_id]));
    await db('user_role').insert({ user_id: adminId, role_id: roles['Tech/Admin Staff'], assigned_by: adminId });
    await db('local_admin_credential').insert({ user_id: adminId, password_hash: hash });
    const accounts = {};
    for (const role of ['Board Member', 'Worker', 'Partner', 'Donor']) {
      const [{ user_id }] = await db('user_account').insert({ first_name: role, last_name: 'Tester', email: `${role.replace(/\s/g, '').toLowerCase()}@example.test`, account_status: 'Active' }).returning('user_id');
      accounts[role] = user_id;
      await db('user_role').insert({ user_id, role_id: roles[role], assigned_by: adminId });
      await db('local_admin_credential').insert({ user_id, password_hash: hash });
    }
    for (const role of ['Partner', 'Donor']) {
      assert.equal(await hasPermission(db, accounts[role], 'View assigned projects'), true);
      assert.equal(await hasPermission(db, accounts[role], 'Manage access'), false);
      assert.equal(await hasPermission(db, accounts[role], 'Submit field reports'), false);
    }
    assert.equal(await hasPermission(db, accounts['Board Member'], 'Manage access'), true);
    const [{ pillar_id }] = await db('pillar').insert({ pillar_name: 'Education' }).returning('pillar_id');
    const projects = await db('project').insert([{ project_name: 'Assigned project', pillar_id, created_by: adminId }, { project_name: 'Private project', pillar_id, created_by: adminId }]).returning('project_id');
    await db('project_form_version').insert(projects.map(p => ({ project_id: p.project_id, version_status: 'Published' })));
    assert.equal((await fieldReports.projects(db, { id: adminId, source: 'verified' })).length, 2);
    assert.equal((await fieldReports.projects(db, { id: accounts.Worker, source: 'verified' })).length, 0);
    assert.equal((await assignedProjects(db, { userId: adminId, roles: ['Tech/Admin Staff'] }, false)).length, 2);
    await db('worker_project_assignment').insert(['Partner', 'Donor'].map(role => ({ user_id: accounts[role], project_id: projects[0].project_id })));
    await db('field_report').insert({ report_id: 1, project_id: projects[0].project_id, report_status: 'Approved', submitted_at: new Date() });
    await db('field_report').insert({ report_id: 2, project_id: projects[0].project_id, user_id: adminId, report_status: 'Submitted', submitted_at: new Date() });
    await assert.rejects(fieldReports.reviewReport(db, { id: adminId, source: 'verified' }, 2, 'approve', ''), /cannot review your own report/);
    await db('field_report_detail').insert({ report_id: 1, report_type: 'general', note: 'Approved update' });
    Object.assign(app.locals, { db, localDatabase: true, localUserDirectoryDb: db, localUserActorId: adminId });
    server = app.listen(0); await new Promise(resolve => server.once('listening', resolve));
    const base = `http://127.0.0.1:${server.address().port}`;
    const login = async email => {
      const response = await fetch(base + '/login', { method: 'POST', body: new URLSearchParams({ email, password }), redirect: 'manual' });
      assert.equal(response.status, 303);
      const cookie = response.headers.get('set-cookie').split(';')[0];
      const destination = response.headers.get('location');
      const home = await (await fetch(base + '/privacy', { headers: { cookie } })).text();
      assert.match(home, /<nav class="public-nav"/);
      assert.equal(response.status,303,`${email} authenticated destination ${destination}`);
      return { cookie, destination };
    };
    assert.match(await (await fetch(base + '/privacy')).text(), /<nav class="public-nav"/);
    const [{ user_id: demoId }] = await db('user_account').insert({ first_name: 'Test', last_name: 'Tester', email: 'test@test.com', account_status: 'Active' }).returning('user_id');
    await db('user_role').insert({ user_id: demoId, role_id: roles['Tech/Admin Staff'], assigned_by: adminId });
    await db('local_admin_credential').insert({ user_id: demoId, password_hash: hash });
    assert.equal((await loginAttempt(base, 'test@test.com', 'test123456789')).status, 401);
    const tech = await login('test@test.com');
    assert.equal(tech.destination, '/admin');
    await db('user_account').where({ user_id: demoId }).update({ account_status: 'Deactivated' });
    assert.equal((await loginAttempt(base, 'test@test.com', 'test123456789')).status, 401);
    assert.equal((await fetch(base + '/admin/users', { headers: { cookie: tech.cookie }, redirect: 'manual' })).headers.get('location'), '/login');
    for (const role of ['Partner', 'Donor']) {
      const { cookie, destination } = await login(`${role.toLowerCase()}@example.test`);
      assert.equal(destination, '/my-projects');
      const headers = { cookie };
      const page = await fetch(base + '/my-projects', { headers });
      assert.equal(page.status, 200);
      const html = await page.text();
      assert.match(html, /Assigned project/); assert.match(html, /Approved update/); assert.doesNotMatch(html, /Private project/);
      assert.match(html, /class="project-grid"/);
      assert.doesNotMatch(html, /Create project|User Management|Report Reviews|Budget used/);
      const detail = await fetch(base + `/my-projects/${projects[0].project_id}`, { headers });
      assert.equal(detail.status, 200);
      assert.match(await detail.text(), /Approved update/);
      assert.equal((await fetch(base + `/my-projects/${projects[1].project_id}`, { headers })).status, 404);
      assert.equal((await fetch(base + `/my-projects/${projects[0].project_id}`, { method: 'POST', headers })).status, 404);
      for (const path of ['/admin/users', '/admin/projects', '/field/reporting']) assert.equal((await fetch(base + path, { headers, redirect: 'manual' })).status, 403);
      const denied = await fetch(base + '/admin/users', { headers: { ...headers, Accept: 'text/html' }, redirect: 'manual' });
      assert.equal(denied.status, 403);
      const deniedPage = await denied.text();
      assert.match(deniedPage, /You don’t currently have permissions to access this page\. Please contact an admin if you believe this is an error\./);
      assert.match(deniedPage, /href="\/my-projects"/);
      assert.match(deniedPage, /\/css\/access-denied\.css/);
      await db('worker_project_assignment').where({ user_id: accounts[role] }).update({ assignment_status: 'Inactive' });
      assert.doesNotMatch(await (await fetch(base + '/my-projects', { headers })).text(), /<h3>Assigned project<\/h3>/);
      assert.equal((await fetch(base + `/my-projects/${projects[0].project_id}`, { headers })).status, 404);
    }
    const worker = await login('worker@example.test');
    assert.equal(worker.destination, '/field');
    assert.equal((await fetch(base + '/admin/users', { headers: { cookie: worker.cookie }, redirect: 'manual' })).status, 403);
    const workerDenied = await fetch(base + '/admin/users', { headers: { cookie: worker.cookie, Accept: 'text/html' }, redirect: 'manual' });
    assert.match(await workerDenied.text(), /href="\/field"/);
    const apiDenied = await fetch(base + '/admin/users', { headers: { cookie: worker.cookie, Accept: 'application/json' }, redirect: 'manual' });
    assert.equal(await apiDenied.text(), 'Forbidden');
    assert.equal((await fetch(base + '/my-projects', { headers: { cookie: worker.cookie }, redirect: 'manual' })).status, 403);
    await fetch(base + '/logout', { method: 'POST', headers: { cookie: worker.cookie }, redirect: 'manual' });
    const signedOutHome = await (await fetch(base + '/privacy', { headers: { cookie: worker.cookie } })).text();
    assert.doesNotMatch(signedOutHome, /href="\/admin">Dashboard/);
    const board = await login('boardmember@example.test');
    assert.equal(board.destination, '/admin');
    const management = await fetch(base + '/admin/users', { headers: { cookie: board.cookie } });
    assert.equal(management.status, 200);
    const csrf = (await management.text()).match(/name="csrf" value="([a-f0-9]{64})"/)[1];
    const request = await fetch(base + '/signup', { method: 'POST', body: new URLSearchParams({ first_name: 'Requested', last_name: 'Donor', email: 'request@example.test', requested_role: 'Donor', password }) });
    assert.equal(request.status, 200);
    const requested = await db('user_account').where('email', 'request@example.test').first('user_id');
    const requestsPage = await (await fetch(base + '/admin/users?tab=requests', { headers: { cookie: board.cookie } })).text();
    assert.match(requestsPage, /request@example\.test/);
    assert.match(requestsPage, /View request/);
    assert.doesNotMatch(requestsPage, /data-delete-user|data-edit-user/);
    const requestDetail = await (await fetch(base + `/admin/users/requests/${requested.user_id}`, { headers: { cookie: board.cookie } })).text();
    assert.match(requestDetail, /Requested role/);
    assert.match(requestDetail, /Donor/);
    assert.match(await (await fetch(base + '/admin/users?tab=requests&search=donor', { headers: { cookie: board.cookie } })).text(), /request@example\.test/);
    const directEdit = await fetch(base + `/admin/users/${requested.user_id}/update`, { method: 'POST', headers: { cookie: board.cookie }, body: new URLSearchParams({ csrf, first_name: 'Requested', last_name: 'Donor', email: 'request@example.test', account_status: 'Active', roles: String(roles.Donor) }), redirect: 'manual' });
    assert.equal(directEdit.status, 409);
    const activePage = await (await fetch(base + '/admin/users?tab=active', { headers: { cookie: board.cookie } })).text();
    assert.doesNotMatch(activePage, /request@example\.test/);
    const rejectedSignup = await fetch(base + '/signup', { method: 'POST', body: new URLSearchParams({ first_name: 'Rejected', last_name: 'Applicant', email: 'reject@example.test', requested_role: 'Worker', password }) });
    assert.equal(rejectedSignup.status, 200);
    const rejected = await db('user_account').where('email', 'reject@example.test').first('user_id');
    const rejectResponse = await fetch(base + `/admin/users/${rejected.user_id}/reject`, { method: 'POST', headers: { cookie: board.cookie }, body: new URLSearchParams({ csrf }), redirect: 'manual' });
    assert.equal(rejectResponse.status, 303);
    assert.equal(await db('user_account').where('email', 'reject@example.test').first(), undefined);
    assert.equal(await db('access_request').where({ user_id: rejected.user_id }).first(), undefined);
    const resubmit = await fetch(base + '/signup', { method: 'POST', body: new URLSearchParams({ first_name: 'Rejected', last_name: 'Applicant', email: 'reject@example.test', requested_role: 'Worker', password }) });
    assert.equal(resubmit.status, 200);
    assert.ok(await db('user_account').where('email', 'reject@example.test').first());
    assert.equal((await loginAttempt(base, 'request@example.test', password)).status, 401);
    const approval = await fetch(base + `/admin/users/${requested.user_id}/approve`, { method: 'POST', headers: { cookie: board.cookie }, body: new URLSearchParams({ csrf, role_id: String(roles.Donor) }), redirect: 'manual' });
    assert.equal(approval.status, 303);
    assert.equal((await login('request@example.test')).destination, '/my-projects');
    const create = await fetch(base + '/admin/users', { method: 'POST', headers: { cookie: board.cookie }, body: new URLSearchParams({ csrf, first_name: 'Invited', last_name: 'Partner', email: 'new@example.test', roles: String(roles.Partner) }), redirect: 'manual' });
    assert.equal(create.status, 303);
    const id = Number(create.headers.get('location').split('/').pop().split('?')[0]);
    assert.match(await (await fetch(base + '/admin/users?tab=inactive', { headers: { cookie: board.cookie } })).text(), /new@example\.test/);
    assert.doesNotMatch(await (await fetch(base + '/admin/users?tab=requests', { headers: { cookie: board.cookie } })).text(), /new@example\.test/);
    const invite = await fetch(base + `/admin/users/${id}/worker-invite`, { method: 'POST', headers: { cookie: board.cookie, 'X-Requested-With': 'XMLHttpRequest' }, body: new URLSearchParams({ csrf }) });
    assert.equal(invite.status, 200);
    const token = new URL((await invite.json()).url).searchParams.get('token');
    const setup = await fetch(base + '/accept-invitation', { method: 'POST', body: new URLSearchParams({ token, password, confirmPassword: password }), redirect: 'manual' });
    assert.equal(setup.status, 303); assert.equal(setup.headers.get('location'), '/my-projects');
    assert.equal((await fetch(base + '/accept-invitation?token=' + token)).status, 410);
    const reset = await fetch(base + `/admin/users/${id}/worker-invite`, { method: 'POST', headers: { cookie: board.cookie, 'X-Requested-With': 'XMLHttpRequest' }, body: new URLSearchParams({ csrf }) });
    const resetToken = new URL((await reset.json()).url).searchParams.get('token');
    const newPassword = 'A different long password';
    assert.equal((await fetch(base + '/accept-invitation', { method: 'POST', body: new URLSearchParams({ token: resetToken, password: newPassword, confirmPassword: newPassword }), redirect: 'manual' })).status, 303);
    assert.equal((await loginAttempt(base, 'new@example.test', password)).status, 401);
    assert.equal((await loginAttempt(base, 'new@example.test', newPassword)).status, 303);
    await db('user_account').where({ user_id: accounts['Board Member'] }).update({ account_status: 'Deactivated' });
    assert.equal((await fetch(base + '/admin/users', { headers: { cookie: board.cookie }, redirect: 'manual' })).headers.get('location'), '/login');
  } finally {
    Object.assign(app.locals, previous);
    if (server) { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
    await db.destroy();
  }
});

function loginAttempt(base, email, password) {
  return fetch(base + '/login', { method: 'POST', body: new URLSearchParams({ email, password }), redirect: 'manual' });
}
