const test = require('node:test');
const assert = require('node:assert/strict');
const knex = require('knex');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const app = require('../index');
const { saveUser } = require('../services/user-management');
const { hasPermission } = require('../services/access-control');
const { createVerifiedUserAccess } = require('../middleware/user-management-access');
const { createUserRouter } = require('../routes/users');
const { updateUserProjects } = require('../services/user-projects');
const testDb = process.env.SRCA_USER_TEST_DB;

test('local user management works against isolated PostgreSQL', { skip: !testDb }, async () => {
  assert.match(testDb, /^srca_user_test_[a-f0-9]+$/);
  const db = knex({ client: 'pg', connection: { host: process.env.SRCA_TEST_PG_HOST || '127.0.0.1', port: Number(process.env.SRCA_TEST_PG_PORT || 5432), user: process.env.SRCA_TEST_PG_USER || 'postgres', password: process.env.SRCA_TEST_PG_PASSWORD, database: testDb }, pool: { min: 0, max: 4 } });
  let server;
  const body = (first, email, roles = []) => ({ first_name: first, last_name: 'Example', email, roles });
  try {
    await db.raw(require('node:fs').readFileSync(require('node:path').join(__dirname, '../migrations/001_case_insensitive_account_email.sql'), 'utf8'));
    await db.raw(require('node:fs').readFileSync(require('node:path').join(__dirname, '../migrations/002_user_directory_removal.sql'), 'utf8'));
    await db.raw(readFileSync(join(__dirname, '../db/local-admin-credentials.sql'), 'utf8'));
    await db.raw(readFileSync(join(__dirname, '../migrations/017_access_requests.sql'), 'utf8'));
    const [{ user_id: actor }] = await db('user_account').insert({ first_name: 'Demo', last_name: 'Manager', email: 'manager@example.test', account_status: 'Active' }).returning('user_id');
    const [{ role_id: manager }] = await db('role').insert({ role_name: 'Tech/Admin Staff' }).returning('role_id');
    const [{ role_id: worker }] = await db('role').insert({ role_name: 'Worker' }).returning('role_id');
    const [{ role_id: partner }] = await db('role').insert({ role_name: 'Partner' }).returning('role_id');
    const [{ pillar_id }] = await db('pillar').insert({ pillar_name: 'Education' }).returning('pillar_id');
    const projects = await db('project').insert([{ project_name: 'Learning Center', project_status: 'Active', pillar_id, created_by: actor }, { project_name: 'Water Project', project_status: 'Planned', pillar_id, created_by: actor }]).returning('project_id');
    const [{ permission_id }] = await db('permission').insert({ permission_name: 'Manage access' }).returning('permission_id');
    await db('role_permission').insert({ role_id: manager, permission_id });
    const [{ permission_id: assignmentPermission }] = await db('permission').insert({ permission_name: 'Manage assignments' }).returning('permission_id');
    await db('role_permission').insert({ role_id: manager, permission_id: assignmentPermission });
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
    await assert.rejects(saveUser(db, { id: actor, source: 'demo' }, null, body('Duplicate', 'ALEX@example.test', [String(worker)])), /already exists/);
    await assert.rejects(db('user_account').insert({ email: ' ALEX@example.test ' }), error => error.code === '23505');
    await assert.rejects(saveUser(db, { id: actor, source: 'verified' }, actor, { ...body('Demo', 'manager@example.test', [String(manager)]), account_status: 'Deactivated' }), /must remain active/);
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
      saveUser(db, { id: actor, source: 'demo' }, null, body('First', 'parallel@example.test', [String(worker)])),
      saveUser(db, { id: actor, source: 'demo' }, null, body('Second', 'PARALLEL@example.test', [String(worker)]))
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
    assert.match(page, /Field Staff/);
    assert.match(page, /Read-only access to assigned projects/);
    assert.match(page, /set their own password using a setup link/);
    const token = page.match(/name="csrf" value="([a-f0-9]{64})"/)[1];
    const modalCreate = await fetch(base + '/admin/users', { method: 'POST', headers: { ...headers, 'X-Requested-With': 'XMLHttpRequest' }, body: new URLSearchParams({ csrf: token, first_name: 'Modal', last_name: 'User', email: 'modal@example.test', roles: String(worker) }) });
    assert.equal(modalCreate.status, 200);
    const modalId = (await modalCreate.json()).userId;
    assert.equal((await db('user_account').where('user_id', modalId).first()).account_status, 'Invited');
    const valid = new URLSearchParams({ first_name: 'Taylor', last_name: 'Example', email: 'taylor@example.test', roles: String(worker) });
    assert.equal((await fetch(base + '/admin/users', { method: 'POST', headers, body: valid, redirect: 'manual' })).status, 403);
    valid.set('csrf', token);
    const created = await fetch(base + '/admin/users', { method: 'POST', headers, body: valid, redirect: 'manual' });
    assert.equal(created.status, 303);
    const details = await (await fetch(base + created.headers.get('location'), { headers })).text();
    assert.match(details, /Taylor Example/);
    assert.match(details, /Worker/);
    const url = created.headers.get('location').split('?')[0];
    const taylorId = Number(url.split('/').at(-1));
    assert.match(details, /Project assignments/);
    assert.match(details, /Learning Center/);
    let assigned = new URLSearchParams({ csrf: token });
    assigned.append('projects', String(projects[0].project_id));
    let assignmentResponse = await fetch(base + url + '/projects', { method: 'POST', headers, body: assigned, redirect: 'manual' });
    assert.equal(assignmentResponse.status, 303);
    assert.equal((await db('worker_project_assignment').where({ user_id: taylorId, assignment_status: 'Active' })).length, 1);
    assigned = new URLSearchParams({ csrf: token, projects: String(projects[1].project_id) });
    assignmentResponse = await fetch(base + url + '/projects', { method: 'POST', headers, body: assigned, redirect: 'manual' });
    assert.equal(assignmentResponse.status, 303);
    const projectHistory = await db('worker_project_assignment').where('user_id', taylorId).orderBy('project_id');
    assert.deepEqual(projectHistory.map(row => row.assignment_status), ['Inactive', 'Active']);
    assert.ok(projectHistory[0].end_date);
    const auditProjects = await db('audit_log').where({ entity_name: 'user_account', record_id: taylorId, action_type: 'Updated assignments' });
    assert.equal(auditProjects.length, 2);
    const partnerId = await saveUser(db, { id: actor, source: 'demo' }, null, body('Partner', 'partner@example.test', [String(partner)]));
    assert.match(await (await fetch(base + `/admin/users/${partnerId}`, { headers })).text(), /Project assignments/);
    const partnerAssign = await fetch(base + `/admin/users/${partnerId}/projects`, { method: 'POST', headers, body: assigned, redirect: 'manual' });
    assert.equal(partnerAssign.status, 303);
    await assert.rejects(updateUserProjects(db, { id: actor, source: 'demo' }, taylorId, ['999999']), /no longer exist/);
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
    const ajaxEdit = await fetch(base + url + '/update', { method: 'POST', headers: { ...headers, 'X-Requested-With': 'XMLHttpRequest' }, body: edit });
    assert.equal((await ajaxEdit.json()).ok, true);
    const duplicate = new URLSearchParams({ first_name: 'Taylor', last_name: 'Example', email: 'MANAGER@example.test', account_status: 'Active', roles: String(worker), csrf: token });
    assert.equal((await fetch(base + url + '/update', { method: 'POST', headers, body: duplicate, redirect: 'manual' })).status, 409);
    assert.equal((await fetch(base + url + '/deactivate', { method: 'POST', headers, body: new URLSearchParams({ csrf: token }), redirect: 'manual' })).status, 400);
    assert.equal((await fetch(base + url + '/deactivate', { method: 'POST', headers, body: new URLSearchParams({ csrf: token, confirm: 'yes' }), redirect: 'manual' })).status, 303);
    assert.equal((await db('user_account').where('email', 'taylor-edited@example.test').first()).account_status, 'Deactivated');
    assert.equal((await fetch(base + url + '/deactivate', { method: 'POST', headers, body: new URLSearchParams({ csrf: token, confirm: 'yes' }), redirect: 'manual' })).status, 409);
    edit.set('account_status', 'Active');
    assert.equal((await fetch(base + url + '/update', { method: 'POST', headers, body: edit, redirect: 'manual' })).status, 303);
    assert.equal((await db('user_account').where('email', 'taylor-edited@example.test').first()).account_status, 'Active');
    // Deletion keeps the historical identity and relationships, while removing access.
    await db('user_account').where('user_id', taylorId).update({ auth_identifier: 'provider-test-id' });
    await db('organization_user').insert({ user_id: taylorId, start_date: new Date() });
    await db('account_invitation').insert({ user_id: taylorId, invited_by: actor, token_hash: 'pending-token', expires_at: new Date(Date.now() + 86400000) });
    await db.schema.createTable('test_history', table => { table.increments('id'); table.integer('user_id').notNullable().references('user_id').inTable('user_account'); });
    await db('test_history').insert({ user_id: taylorId });
    assert.equal((await fetch(base + url + '/delete', { method: 'POST', headers, body: new URLSearchParams({ csrf: token }), redirect: 'manual' })).status, 400);
    const removed = await fetch(base + url + '/delete', { method: 'POST', headers: { ...headers, 'X-Requested-With': 'XMLHttpRequest' }, body: new URLSearchParams({ csrf: token, confirm: 'yes' }) });
    assert.equal(removed.status, 200);
    assert.equal((await removed.json()).ok, true);
    const retained = await db('user_account').where('user_id', taylorId).first();
    assert.equal(retained.first_name, 'Taylor Edited');
    assert.equal(retained.account_status, 'Deactivated');
    assert.equal(retained.auth_identifier, null);
    assert.ok(retained.removed_at);
    assert.notEqual(retained.email, 'taylor-edited@example.test');
    assert.equal((await db('user_role').where('user_id', taylorId)).length, 0);
    assert.equal((await db('worker_project_assignment').where({ user_id: taylorId, assignment_status: 'Active' })).length, 0);
    assert.equal((await db('account_invitation').where('user_id', taylorId).first()).invitation_status, 'Revoked');
    assert.equal((await db('organization_user').where('user_id', taylorId).first()).membership_status, 'Inactive');
    assert.ok(await db('test_history').where('user_id', taylorId).first());
    assert.ok(await db('audit_log').where({ entity_name: 'user_account', record_id: taylorId, action_type: 'Deleted' }).first());
    assert.equal((await fetch(base + url, { headers })).status, 404);
    assert.doesNotMatch(await (await fetch(base + '/admin/users?search=taylor-edited%40example.test', { headers })).text(), /Taylor Edited/);
    assert.equal((await fetch(base + url + '/delete', { method: 'POST', headers, body: new URLSearchParams({ csrf: token, confirm: 'yes' }) })).status, 404);
    const replacement = await saveUser(db, { id: actor, source: 'demo' }, null, body('Replacement', 'taylor-edited@example.test', [String(worker)]));
    assert.ok(replacement);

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
      const create = await fetch(prodBase + '/admin/users', { method: 'POST', headers: { 'x-test-identity': 'manager' }, body: new URLSearchParams({ first_name: 'Production', last_name: 'Example', email: 'production@example.test', roles: String(worker), csrf: 'a'.repeat(64) }), redirect: 'manual' });
      assert.equal(create.status, 303);
      const createdUser = await db('user_account').where('email', 'production@example.test').first();
      const log = await db('audit_log').where({ entity_name: 'user_account', record_id: createdUser.user_id }).first();
      assert.equal(log.user_id, actor);
      assert.doesNotMatch(log.change_summary, /Local demo/);
      await db('user_account').where('user_id', actor).update({ account_status: 'Suspended' });
      assert.equal((await fetch(prodBase + '/admin/users', { headers: { 'x-test-identity': 'manager' } })).status, 403);
    } finally { prodServer.closeAllConnections(); await new Promise(resolve => prodServer.close(resolve)); }
    // The local demo attribution row can itself be removed without disabling the demo.
    await saveUser(db, { id: actor, source: 'demo' }, actor, { ...body('Demo Edited', 'manager@example.test', [String(manager)]), account_status: 'Deactivated' });
    assert.equal((await db('user_account').where('user_id', actor).first()).first_name, 'Demo Edited');
    const demoRemove = await fetch(base + `/admin/users/${actor}/delete`, { method: 'POST', headers: { ...headers, 'X-Requested-With': 'XMLHttpRequest' }, body: new URLSearchParams({ csrf: token, confirm: 'yes' }) });
    assert.equal(demoRemove.status, 200);
    assert.equal(await hasPermission(db, actor, 'Manage access'), false);
    const afterRemoval = await saveUser(db, { id: actor, source: 'demo' }, null, body('Demo Continues', 'continues@example.test', [String(worker)]));
    assert.ok(afterRemoval);
    await assert.rejects(saveUser(db, { id: actor, source: 'verified' }, null, body('Denied', 'denied@example.test', [String(worker)])), /active and have Manage access/);
    await verifyAdminApproval(db, base, headers);


  } finally {
    delete app.locals.localUserDirectoryDb; delete app.locals.localUserActorId;
    if (server) { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
    await db.destroy();
  }
});


async function verifyAdminApproval(db, base, adminHeaders) {
  await db.raw(readFileSync(join(__dirname, '../db/local-admin-credentials.sql'), 'utf8'));
  await db('role').insert({ role_name: 'Leadership / Administrator' })
    .onConflict('role_name').ignore();
  await db.raw(readFileSync(join(__dirname, '../migrations/016_role_permissions.sql'), 'utf8'));
  await db.raw('CREATE TABLE field_report (report_id integer PRIMARY KEY, project_id integer, report_status text, submitted_at timestamptz, beneficiary_count integer); CREATE TABLE field_report_detail (report_id integer PRIMARY KEY, report_type text)');
  const adminRole = await db('role').where({ role_name: 'Leadership / Administrator' }).first('role_id');

  const previous = { db: app.locals.db, localDatabase: app.locals.localDatabase };
  Object.assign(app.locals, { db, localDatabase: true });

  const password = 'Example request password';
  const post = (path, body, headers) => fetch(base + path, {
    method: 'POST', headers, body: new URLSearchParams(body), redirect: 'manual',
  });
  try {
    const blockedEmail = 'blocked-mail@example.test';
    await db.transaction(async trx => {
      await trx.raw('LOCK TABLE public.user_account IN SHARE ROW EXCLUSIVE MODE');
      const blocked = await post('/signup', {
        first_name: 'Ari', last_name: 'Example', email: blockedEmail, requested_role: 'Board Member', password,
      });
      assert.equal(blocked.status, 503);
      const html = await blocked.text();
      assert.match(html, /The database is busy/);
      assert.match(html, /value="blocked-mail@example.test"/);
      assert.ok(!html.includes(password));
    });
    assert.equal(await db('user_account').where({ email: blockedEmail }).first(), undefined);
    const email = 'approval@example.test';
    const signup = await post('/signup', { first_name: 'Ari', last_name: 'Example', email, requested_role: 'Board Member', password });
    assert.equal(signup.status, 200);
    assert.match(await signup.text(), /Thanks for requesting access\. Please wait for an administrator to review your request\. You can sign in once it’s approved\./);
    assert.equal((await post('/login', { email, password })).status, 401);
    const user = await db('user_account').where({ email }).first('user_id');
    const id = user.user_id;
    const approval = '/admin/users/' + id + '/approve';
    assert.equal((await post(approval, {})).headers.get('location'), '/login');
    const page = await fetch(base + '/admin/users?tab=requests', { headers: adminHeaders });
    const html = await page.text();
    assert.ok(html.includes('/admin/users/requests/' + id));
    assert.match(html, /Board Member/);
    const detail = await (await fetch(base + '/admin/users/requests/' + id, { headers: adminHeaders })).text();
    assert.match(detail, /Requested role/);
    assert.match(detail, /Board Member/);
    const csrf = html.match(/name="csrf" value="([a-f0-9]{64})"/)[1];
    assert.equal((await post(approval, {}, adminHeaders)).status, 403);
    const approvals = await Promise.all([post(approval, { csrf, role_id: String(adminRole.role_id) }, adminHeaders), post(approval, { csrf, role_id: String(adminRole.role_id) }, adminHeaders)]);
    assert.deepEqual(approvals.map(response => response.status).sort(), [303, 404]);

    const confirmed = approvals.find(response => response.status === 303);
    const summary = await fetch(base + confirmed.headers.get('location'), { headers: adminHeaders });
    assert.equal(summary.status, 200);
    const summaryHtml = await summary.text();
    assert.match(summaryHtml, /Request approved/);
    assert.match(summaryHtml, /approval@example.test/);
    assert.match(summaryHtml, /email notifications are not configured yet/);
    assert.equal(await db.schema.hasTable('local_admin_approval_email'), false);

    const login = await post('/login', { email, password });
    assert.equal(login.status, 303);
    assert.equal(login.headers.get('location'), '/admin');
    const cookie = login.headers.get('set-cookie').split(';')[0];
    const admin = await fetch(base + '/admin', { headers: { cookie }, redirect: 'manual' });
    assert.equal(admin.headers.get('location'), '/admin/projects');
    await verifyWorkerInvitation(db, base, adminHeaders, post);
  } finally {
    Object.assign(app.locals, previous);
  }
}


async function verifyWorkerInvitation(db, base, adminHeaders, post) {
  const email = 'invited-worker@example.test';
  const password = 'Worker sets this password';
  const [{ user_id: userId }] = await db('user_account').insert({
    first_name: 'Test', last_name: 'Worker', email, account_status: 'Invited',
  }).returning('user_id');
  const { user_id: inviterId } = await db('user_account').where({ email: 'test@test.com' }).first();
  const { role_id: workerRole } = await db('role').where({ role_name: 'Worker' }).first();
  const { project_id: projectId, project_name: projectName } = await db('project').where({ project_status: 'Active' }).first();
  await db('user_role').insert({ user_id: userId, role_id: workerRole, assigned_by: inviterId });
  const actorId = app.locals.localUserActorId;
  app.locals.localUserActorId = inviterId;

  try {
    const issuer = `/admin/users/${userId}/worker-invite`;
    const detail = await fetch(base + '/admin/users/' + userId, { headers: adminHeaders });
    const detailHtml = await detail.text();
    assert.ok(detailHtml.includes(issuer));
    const csrf = detailHtml.match(/name="csrf" value="([a-f0-9]{64})"/)[1];
    assert.equal((await post(issuer, { csrf })).headers.get('location'), '/login');
    assert.equal((await post(issuer, {}, adminHeaders)).status, 403);
    assert.equal((await post('/login', { email, password, returnTo: '/field' })).status, 401);

    const generate = async (inline = true) => {
      const headers = { ...adminHeaders, ...(inline ? { 'X-Requested-With': 'XMLHttpRequest' } : {}) };
      const response = await post(issuer, { csrf }, headers);
      assert.equal(response.status, 200);
      assert.equal(response.headers.get('cache-control'), 'no-store');
      if (inline) {
        const { url } = await response.json();
        assert.equal(new URL(url).pathname, '/accept-invitation');
        return new URL(url).searchParams.get('token');
      }
      const html = await response.text();
      assert.match(html, /User Details/);
      assert.match(html, /Project assignments/);
      assert.match(html, /Copy invite link/);
      return html.match(/accept-invitation\?token=([0-9]+\.[a-f0-9]{64})/)[1];
    };
    const setup = token => fetch(base + '/accept-invitation?token=' + token);
    const expired = await generate(false);
    await db('account_invitation').where({ user_id: userId, invitation_status: 'Pending' })
      .update({ expires_at: db.raw("clock_timestamp() - interval '1 minute'") });
    assert.equal((await setup(expired)).status, 410);
    const revoked = await generate();
    const token = await generate();
    assert.equal((await setup(revoked)).status, 410);
    assert.equal((await setup(token)).status, 200);
    const receipt = await db('account_invitation').where({ user_id: userId, invitation_status: 'Pending' }).first();
    assert.match(receipt.token_hash, /^field-worker:[a-f0-9]{64}$/);
    assert.ok(!receipt.token_hash.includes(token));

    const confirm = { token, password, confirmPassword: password };
    assert.equal((await post('/accept-invitation', { ...confirm, confirmPassword: 'wrong' })).status, 422);
    const accepted = await Promise.all([
      post('/accept-invitation', confirm, adminHeaders),
      post('/accept-invitation', confirm, adminHeaders),
    ]);
    assert.deepEqual(accepted.map(response => response.status).sort(), [303, 410]);
    const success = accepted.find(response => response.status === 303);
    assert.equal(success.headers.get('location'), '/field');
    const cookie = success.headers.get('set-cookie').split(';')[0];
    assert.match(cookie, /^srca\.demo=.+/);
    assert.notEqual(cookie, adminHeaders.cookie);
    const headers = { cookie };
    const staleAdmin = await fetch(base + '/admin/users', { headers: adminHeaders, redirect: 'manual' });
    assert.equal(staleAdmin.headers.get('location'), '/login');
    assert.equal((await db('worker_project_assignment').where({ user_id: userId })).length, 0);
    assert.equal((await setup(token)).status, 410);
    assert.equal((await db('account_invitation').where({ invitation_id: receipt.invitation_id }).first()).invitation_status, 'Accepted');
    assert.equal((await db('user_account').where({ user_id: userId }).first()).account_status, 'Active');
    const beforeAssignment = await fetch(base + '/field', { headers });
    assert.equal(beforeAssignment.status, 200);
    assert.match(await beforeAssignment.text(), /No current projects assigned to you/);
    await db('worker_project_assignment').insert({ user_id: userId, project_id: projectId });
    const home = await fetch(base + '/field', { headers });
    assert.equal(home.status, 200);
    assert.ok((await home.text()).includes(projectName));
    assert.equal((await fetch(base + '/admin/users', { headers, redirect: 'manual' })).status, 403);
    const fieldLogin = await post('/login', { email, password, returnTo: '/field' });
    assert.equal(fieldLogin.headers.get('location'), '/field');
  } finally {
    app.locals.localUserActorId = actorId;
  }
}
