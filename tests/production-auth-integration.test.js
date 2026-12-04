const test = require('node:test');
const assert = require('node:assert/strict');
const knex = require('knex');
const { createHmac, randomBytes, randomUUID } = require('node:crypto');
const sharp = require('sharp');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { createApp } = require('../index');
const { createAccount, resetPassword, assignProject } = require('../services/provision-accounts');
const { createPhotoStorage } = require('../services/photo-storage');
const { throttleLogin } = require('../services/production-auth');
const name = process.env.SRCA_AUTH_TEST_DB;

test('production sign-in, shared sessions and worker/reviewer reports', { skip: !name }, async t => {
  assert.match(name, /^srca_auth_test_[a-f0-9]+$/);
  const host = process.env.SRCA_TEST_PG_HOST || '127.0.0.1';
  assert.ok(['127.0.0.1', 'localhost', '::1'].includes(host));
  const connection = { host, port: Number(process.env.SRCA_TEST_PG_PORT || 5432), user: process.env.SRCA_TEST_PG_USER || 'postgres', password: process.env.SRCA_TEST_PG_PASSWORD, database: name };
  const db = knex({ client: 'pg', connection });
  const pools = [], servers = [];
  const origin = 'https://srca.example.test';
  const previousPhotoOrigin = process.env.PHOTO_APP_ORIGIN;
  process.env.PHOTO_APP_ORIGIN = origin;
  const authEnv = { AUTH_ENABLED: 'true', AUTH_ORIGIN: origin, SESSION_SECRET: randomBytes(32).toString('hex'), AUTH_TRUSTED_PROXY_CIDRS: '10.0.1.0/24,10.0.2.0/24' };
  const proxy = { 'X-Forwarded-Proto': 'https', 'X-Forwarded-For': '198.51.100.7, 10.0.1.20' };
  const password = 'Unique integration password 123';
  const token = (html, field = 'csrf') => html.match(new RegExp(`name="${field}" value="([a-f0-9]{64})"`))?.[1];
  const cookie = response => response.headers.get('set-cookie')?.split(';')[0];
  const request = (base, path, options = {}) => fetch(base + path, { ...options, redirect: 'manual', headers: { ...proxy, Origin: origin, ...options.headers } });
  const get = (base, path, who) => request(base, path, { headers: who ? { cookie: who.cookie } : {} });
  const post = (base, path, who, values = {}) => request(base, path, { method: 'POST', headers: who ? { cookie: who.cookie } : {}, body: new URLSearchParams(values) });
  const start = async config => {
    const pool = knex({ client: 'pg', connection: { ...connection, user: runtimeRole } }); pools.push(pool);
    const app = createApp({ env: 'production', db: pool, authEnv: config || authEnv });
    app.locals.photoStorage = storage;
    const server = app.listen(0); servers.push(server); await new Promise(resolve => server.once('listening', resolve));
    return `http://127.0.0.1:${server.address().port}`;
  };
  const login = async (base, email, supplied = password, expected = 303) => {
    const page = await get(base, '/login');
    assert.equal(page.status, 200);
    const csrf = token(await page.text(), 'auth_csrf'), initial = cookie(page);
    assert.ok(csrf); assert.ok(initial);
    const response = await post(base, '/login', { cookie: initial }, { email, password: supplied, auth_csrf: csrf });
    assert.equal(response.status, expected);
    if (expected !== 303) { assert.match(await response.text(), /Email or password is incorrect/); return; }
    assert.notEqual(cookie(response), initial);
    assert.match(response.headers.get('set-cookie'), /HttpOnly; Secure; SameSite=Lax/);
    assert.match(cookie(response), /^__Host-srca\.sid=/);
    return { cookie: cookie(response), destination: response.headers.get('location') };
  };
  const objects = new Map(), awsCalls = [];
  const storage = createPhotoStorage({ env: { PHOTO_BUCKET: 'mock-private-bucket', PHOTO_CDN_HOST: 'cdn.example.test', PHOTO_PUBLIC_KEY_ID: 'mock-key', PHOTO_SIGNING_KEY_SECRET_ARN: 'mock-secret' },
    s3: { async send(command) { awsCalls.push(command.constructor.name); const input = command.input; if (command.constructor.name === 'PutObjectCommand') objects.set(input.Key, Buffer.from(input.Body)); return {}; } },
    secrets: { async send(command) { awsCalls.push(command.constructor.name); return { SecretString: 'mock-private-key' }; } },
    sign: input => input.url + '?Signature=mock' });
  const runtimeRole = 'srca_auth_runtime_' + randomBytes(4).toString('hex');
  try {
    // Complete the existing workspace schema subset needed for live project views.
    await db.raw(`ALTER TABLE project ADD COLUMN project_type text, ADD COLUMN mission text, ADD COLUMN next_step text,
      ADD COLUMN latitude numeric, ADD COLUMN longitude numeric, ADD COLUMN updated_at timestamptz DEFAULT now();
      ALTER TABLE pillar ADD COLUMN is_active boolean DEFAULT true;
      CREATE TABLE project_budget (project_id integer, approved_amount numeric, budget_status text);
      CREATE TABLE expense (project_id integer, amount numeric, approval_status text, currency_code text);`);
    const adminId = await createAccount(db, { email: 'admin@example.test', firstName: 'Production', lastName: 'Admin', role: 'admin', password });
    const workerId = await createAccount(db, { email: 'worker@example.test', firstName: 'Assigned', lastName: 'Worker', role: 'worker', password });
    const otherId = await createAccount(db, { email: 'other@example.test', firstName: 'Other', lastName: 'Worker', role: 'worker', password });
    const reviewerId = await createAccount(db, { email: 'reviewer@example.test', firstName: 'Report', lastName: 'Reviewer', role: 'reviewer', password });
    const [{ pillar_id }] = await db('pillar').insert({ pillar_name: 'Education' }).returning('pillar_id');
    const projects = await db('project').insert(['Assigned project', 'Other project'].map(project_name => ({ project_name, pillar_id, created_by: adminId, project_status: 'Active' }))).returning('project_id');
    const projectId = projects[0].project_id;
    await db('project_form_version').insert({ project_id: projects[1].project_id, version_number: 1, version_status: 'Published' });
    await assignProject(db, { workerEmail: 'worker@example.test', projectId, actorEmail: 'admin@example.test' });
    // Runtime grants match production's new-table grant script. Existing report
    // grants are represented here by the disposable fixture's table grants.
    await db.raw(`CREATE ROLE "${runtimeRole}" LOGIN`);
    await db.raw(`GRANT USAGE ON SCHEMA public TO "${runtimeRole}"; GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO "${runtimeRole}"; GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO "${runtimeRole}"`);
    const grants = readFileSync(join(__dirname, '../db/production-auth-grants.sql'), 'utf8').replace(/\bsrca_app\b/g, `"${runtimeRole}"`).replace('DATABASE srca TO', `DATABASE "${name}" TO`);
    await db.raw(grants);
    const a = await start(), b = await start();
    await t.test('public site works and auth fails closed without configuration or HTTPS', async () => {
      for (const path of ['/', '/about', '/get-involved', '/privacy']) assert.equal((await get(a, path)).status, 200);
      assert.equal((await fetch(a + '/login')).status, 400);
      const disabled = await start({ ...authEnv, SESSION_SECRET: '' });
      assert.equal((await get(disabled, '/')).status, 200);
      for (const path of ['/login', '/signup', '/field', '/admin']) assert.equal((await get(disabled, path)).status, 503);
      assert.equal((await post(disabled, '/login', null, {})).status, 503);
      assert.equal((await get(a, '/field')).headers.get('location'), '/login');
      assert.equal((await post(a, '/login', null, { email: 'worker@example.test', password })).status, 403);
      const form = await get(a, '/login'); const auth_csrf = token(await form.text(), 'auth_csrf');
      assert.equal((await request(a, '/login', { method: 'POST', headers: { cookie: cookie(form), Origin: 'https://evil.example' }, body: new URLSearchParams({ auth_csrf, email: 'worker@example.test', password }) })).status, 403);
      const loginHtml = await (await get(a, '/login')).text();
      assert.match(loginHtml, /href="\/signup">Request Access/);
      assert.doesNotMatch(loginHtml, /data-account-preview/);
      for (const path of ['/dev/projects', '/field-offline-shell.html']) assert.equal((await get(a, path)).status, 404);
      assert.equal((await get(a, '/accept-invitation')).status, 200);
    });
    await t.test('generic failures, normalization, inactive accounts and separate demo credentials', async () => {
      await login(a, 'missing@example.test', password, 401);
      await login(a, 'worker@example.test', 'wrong password', 401);
      await login(a, 'worker@example.test', 'test123456789', 401);
      for (const account_status of ['Suspended', 'Deactivated', 'Invited']) {
        await db('user_account').where('user_id', otherId).update({ account_status });
        await login(a, 'other@example.test', password, 401);
      }
      await db('user_account').where('user_id', otherId).update({ account_status: 'Active', removed_at: new Date() });
      await login(a, 'other@example.test', password, 401);
      await db('user_account').where('user_id', otherId).update({ removed_at: null });
      assert.equal((await login(a, ' WORKER@Example.Test ')).destination, '/field');
      await assert.rejects(pools[0]('account_password').update({ credential_version: 2 }), error => error.code === '42501');
    });
    let worker, reviewer, reportId, photoId;
    await t.test('sessions cross instances/restarts and worker sees only assigned projects', async () => {
      const admin = await login(a, 'admin@example.test'); assert.equal(admin.destination, '/admin');
      assert.equal((await get(a, '/admin/projects', admin)).status, 200);
      assert.equal((await get(a, `/admin/projects/${projectId}`, admin)).status, 200);
      worker = await login(a, 'worker@example.test'); reviewer = await login(b, 'reviewer@example.test');
      const home = await get(b, '/field', worker); assert.equal(home.status, 200);
      const html = await home.text(); assert.match(html, /Assigned project/); assert.doesNotMatch(html, /Other project|field-offline\.js|Unsynced/);
      const restarted = await start(); assert.equal((await get(restarted, '/field', worker)).status, 200);
      for (const path of ['/admin', '/admin/report-reviews', '/admin/field-reports']) assert.equal((await get(a, path, worker)).status, 403);
      for (const path of ['/admin/users', '/admin/partner-inquiries']) assert.equal((await get(a, path, reviewer)).status, 403, path);
      for (const path of ['/admin/content', '/admin/projects/new', '/admin/projects/1/edit']) assert.equal((await get(a, path, reviewer)).status, 403, path);
      assert.equal((await get(a, '/field', reviewer)).status, 403);
      assert.equal((await get(a, '/field/profile', worker)).status, 200);
      assert.equal((await get(a, '/field/projects/' + projects[1].project_id, worker)).status, 404);
      for (const path of ['/field/reporting/offline-config', '/field/reporting/sync/token', '/js/field-offline.js', '/js/field-sync.js']) assert.equal((await get(a, path, worker)).status, 404);
      for (const path of ['/js/%66ield-offline.js', '/field-offline%2dshell.html']) assert.equal((await get(a, path, worker)).status, 404);
      assert.equal((await post(a, '/admin/projects/1/delete', reviewer)).status, 403);
    });
    await t.test('worker submits a photo report and only owner/reviewer can open its signed link', async () => {
      const form = await get(a, `/field/reporting/new?project=${projectId}`, worker); assert.equal(form.status, 200);
      const html = await form.text(), csrf = token(html); assert.ok(csrf);
      const image = await sharp({ create: { width: 12, height: 12, channels: 3, background: 'red' } }).png().toBuffer();
      const body = (project = projectId, csrfValue = csrf) => {
        const values = new FormData();
        for (const [key, value] of Object.entries({ csrf: csrfValue, operation_id: randomUUID(), project_id: String(project), user_id: String(otherId), visit_date: '2026-12-03', note: 'Production mock photo report' })) values.set(key, value);
        values.set('photos', new Blob([image], { type: 'image/png' }), 'mock.png');
        return values;
      };
      assert.equal((await request(a, '/field/reporting', { method: 'POST', headers: { cookie: worker.cookie }, body: body(projectId, 'bad') })).status, 403);
      assert.equal((await request(a, '/field/reporting', { method: 'POST', headers: { cookie: worker.cookie }, body: body(projects[1].project_id) })).status, 403);
      await db('worker_project_assignment').where({ user_id: workerId, project_id: projectId })
        .update({ assigned_date: db.raw("CURRENT_DATE - interval '2 days'"), end_date: db.raw("CURRENT_DATE - interval '1 day'") });
      assert.equal((await request(a, '/field/reporting', { method: 'POST', headers: { cookie: worker.cookie }, body: body() })).status, 403);
      await db('worker_project_assignment').where({ user_id: workerId, project_id: projectId }).update({ assigned_date: db.raw('CURRENT_DATE'), end_date: null });
      assert.equal((await db('field_report')).length, 0);
      const submitted = await request(a, '/field/reporting', { method: 'POST', headers: { cookie: worker.cookie }, body: body() });
      assert.equal(submitted.status, 303);
      const report = await db('field_report').first(); reportId = report.report_id;
      assert.equal(report.user_id, workerId); assert.equal(report.report_status, 'Submitted');
      const formVersion = await db('project_form_version').where({ project_id: projectId }).first();
      assert.equal(formVersion.version_status, 'Published');
      assert.equal(report.form_version_id, formVersion.form_version_id);
      const details = await get(a, `/field/projects/${projectId}`, worker);
      assert.equal(details.status, 200);
      assert.match(await details.text(), /<strong>Submitted by Assigned Worker<\/strong>\s*<span>2026-12-03 · Submitted<\/span>/);
      const directReport = await get(a, `/field/reporting/${reportId}`, worker);
      assert.match(await directReport.text(), new RegExp(`href="/field/projects/${projectId}">← Back to project<`));
      photoId = (await db('photo').where('report_id', reportId).first()).photo_id;
      assert.equal(objects.size, 1); assert.ok(awsCalls.includes('PutObjectCommand'));
      const other = await login(a, 'other@example.test');
      assert.equal((await get(a, `/field/reporting/${reportId}`, other)).status, 404);
      assert.equal((await get(a, `/photos/${photoId}/link`, other)).status, 404);
      assert.equal((await get(a, `/photos/${photoId}/link`)).status, 401);
      for (const who of [worker, reviewer]) {
        const response = await get(b, `/photos/${photoId}/link`, who); assert.equal(response.status, 200);
        assert.match((await response.json()).url, /^https:\/\/cdn\.example\.test\/field-photos\/.*Signature=mock/);
      }
      const photo = await get(b, `/admin/field-reports/${reportId}/attachments/-${photoId}`, reviewer);
      assert.equal(photo.status, 303); assert.match(photo.headers.get('location'), /Signature=mock/);
      assert.ok(awsCalls.includes('GetSecretValueCommand'));
      const version = await db('project_form_version').where('project_id', projectId).first();
      const [draft] = await db('field_report').insert({ project_id: projectId, user_id: workerId, form_version_id: version.form_version_id, report_status: 'Draft' }).returning('report_id');
      await db('field_report_detail').insert({ report_id: draft.report_id, visit_date: '2026-12-03', note: 'Private draft' });
      const rawUpload = who => ({ method: 'POST', headers: { cookie: who.cookie, 'Content-Type': 'image/png' }, body: image });
      const uploadPath = `/field-reports/${draft.report_id}/photos`;
      assert.equal((await request(a, uploadPath, rawUpload(worker))).status, 403);
      const options = rawUpload(worker); options.headers['X-Auth-CSRF'] = token(html, 'auth_csrf');
      const upload = await request(a, uploadPath, options); assert.equal(upload.status, 201);
      const draftPhoto = await upload.json();
      assert.equal((await get(a, draftPhoto.link, reviewer)).status, 404);
      assert.equal((await get(a, `/admin/field-reports/${draft.report_id}`, reviewer)).status, 404);
    });
    await t.test('review CSRF, permission changes, self-review rejection, return and approval', async () => {
      const path = `/admin/report-reviews/projects/${projectId}/reports/${reportId}`;
      const page = await get(b, path, reviewer); assert.equal(page.status, 200);
      let csrf = token(await page.text()); assert.ok(csrf);
      assert.equal((await post(b, `/admin/report-reviews/${reportId}`, reviewer, { decision: 'approve' })).status, 403);
      const reviewerRole = await db('role').where('role_name', 'Report Reviewer').first('role_id');
      await db('user_role').insert({ user_id: workerId, role_id: reviewerRole.role_id, assigned_by: adminId });
      const own = await get(a, path, worker); assert.equal(own.status, 200);
      assert.equal((await post(a, `/admin/report-reviews/${reportId}`, worker, { csrf: token(await own.text()), decision: 'approve' })).status, 403);
      await db('user_role').where({ user_id: workerId, role_id: reviewerRole.role_id }).delete();
      assert.equal((await get(a, path, worker)).status, 403);
      assert.equal((await post(b, `/admin/report-reviews/${reportId}`, reviewer, { csrf, decision: 'approve' })).status, 303);
      assert.equal((await db('review').where('report_id', reportId).first()).reviewer_id, reviewerId);
      assert.equal((await db('field_report').where('report_id', reportId).first()).report_status, 'Approved');
      assert.equal((await get(a, `/photos/${photoId}/link`, reviewer)).status, 200);
      // Exercise return on another real worker submission, including its photo.
      const nextForm = await get(a, '/field/reporting/new', worker);
      const body = new FormData();
      for (const [key, value] of Object.entries({ csrf: token(await nextForm.text()), operation_id: randomUUID(), project_id: String(projectId), visit_date: '2026-12-03', note: 'Second photo report' })) body.set(key, value);
      body.set('photos', new Blob([objects.values().next().value], { type: 'image/jpeg' }), 'second.jpg');
      assert.equal((await request(a, '/field/reporting', { method: 'POST', headers: { cookie: worker.cookie }, body })).status, 303);
      const report = await db('field_report').where('report_status', 'Submitted').first();
      assert.equal((await post(a, `/admin/report-reviews/${report.report_id}`, reviewer, { csrf, decision: 'return', review_notes: 'Add visit details.' })).status, 303);
      assert.equal((await db('field_report').where('report_id', report.report_id).first()).report_status, 'Returned');
      assert.match(await (await get(b, `/field/reporting/${report.report_id}`, worker)).text(), /Add visit details/);
    });
    await t.test('logout and account/credential changes invalidate sessions on the next request', async () => {
      const home = await get(b, '/field', worker); const auth_csrf = token(await home.text(), 'auth_csrf');
      assert.equal((await post(b, '/logout', worker)).status, 403);
      assert.equal((await post(b, '/logout', worker, { auth_csrf })).status, 303);
      assert.equal((await get(a, '/field', worker)).headers.get('location'), '/login');
      worker = await login(a, 'worker@example.test');
      await db('user_account').where('user_id', workerId).update({ account_status: 'Suspended' });
      assert.equal((await get(b, '/field', worker)).headers.get('location'), '/login');
      assert.equal((await get(b, `/photos/${photoId}/link`, worker)).status, 401);
      await db('user_account').where('user_id', workerId).update({ account_status: 'Active' });
      worker = await login(a, 'worker@example.test');
      await db('auth_session').whereRaw("sess ->> 'userId' = ?", [String(workerId)])
        .update({ sess: db.raw("jsonb_set(sess, '{authExpiresAt}', to_jsonb(?::bigint))", [Date.now() - 1]) });
      assert.equal((await get(b, '/field', worker)).headers.get('location'), '/login');
      worker = await login(a, 'worker@example.test');
      await resetPassword(db, 'worker@example.test', 'A changed unique password 123');
      assert.equal((await get(b, '/field', worker)).headers.get('location'), '/login');
    });
    await t.test('throttling uses one database budget across instances and trusted client addresses', async () => {
      const email = 'throttled@example.test';
      for (let i = 0; i < 10; i++) assert.equal(await throttleLogin(db, authEnv.SESSION_SECRET, email, '198.51.100.8'), true);
      const form = await get(a, '/login'); const auth_csrf = token(await form.text(), 'auth_csrf');
      const values = { email, password, auth_csrf };
      const bucket = createHmac('sha256', authEnv.SESSION_SECRET).update('ip:198.51.100.7').digest('hex');
      const before = (await db('auth_login_limit').where({ bucket }).first()).attempts;
      assert.equal((await post(a, '/login', { cookie: cookie(form) }, values)).status, 429);
      assert.equal((await request(b, '/login', { method: 'POST', headers: { cookie: cookie(form), 'X-Forwarded-For': '203.0.113.123, 198.51.100.7, 10.0.1.20' }, body: new URLSearchParams(values) })).status, 429);
      assert.equal((await db('auth_login_limit').where({ bucket }).first()).attempts, before + 2);
      await db.raw('ALTER TABLE auth_session RENAME TO auth_session_unavailable');
      try { assert.equal((await get(a, '/field', reviewer)).status, 503); assert.equal((await get(a, '/')).status, 200); }
      finally { await db.raw('ALTER TABLE auth_session_unavailable RENAME TO auth_session'); }
    });
  } finally {
    for (const server of servers) { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
    await Promise.all(pools.map(pool => pool.destroy()));
    await db.raw(`DROP OWNED BY "${runtimeRole}"`).catch(() => {});
    await db.raw(`DROP ROLE IF EXISTS "${runtimeRole}"`);
    await db.destroy();
    if (previousPhotoOrigin === undefined) delete process.env.PHOTO_APP_ORIGIN; else process.env.PHOTO_APP_ORIGIN = previousPhotoOrigin;
  }
});
