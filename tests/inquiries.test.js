const test = require('node:test');
const assert = require('node:assert/strict');
const knex = require('knex');
const app = require('../index');
const { getInquiries, completeInquiry } = require('../services/inquiries');

test('database queries select the requested statuses and paginate to 15', async () => {
  const db = knex({ client: 'pg' });
  const calls = [];
  db.client.acquireConnection = async () => ({});
  db.client.releaseConnection = async () => {};
  db.client._query = async (_connection, query) => {
    calls.push(query);
    query.response = { command: 'SELECT', rows: query.sql.includes('filter (where') ? [{ active: 18, past: 10 }] : [{ inquiry_id: 1, pillars: ['Education'], support: [] }] };
    return query;
  };
  try {
    const active = await getInquiries(db, { page: '2' });
    assert.equal(active.pages, 2);
    assert.equal(active.total, 18);
    const list = calls.find(c => c.sql.includes('json_agg'));
    assert.deepEqual(list.bindings, ['New', 'Contacted', 15, 15]);
    calls.length = 0;
    const past = await getInquiries(db, { tab: 'past', page: '99' });
    assert.equal(past.page, 1);
    assert.deepEqual(calls.find(c => c.sql.includes('json_agg')).bindings, ['Closed', 'Converted', 15]);
  } finally { await db.destroy(); }
});

test('completion is conditional and audit insertion is in the same transaction', async () => {
  const db = knex({ client: 'pg' });
  const calls = [];
  let changed = 1;
  let failAudit = false;
  db.client.acquireConnection = async () => ({ query(config, callback) {
    calls.push({ sql: config.text, bindings: config.values });
    if (failAudit && config.text.startsWith('insert into')) return callback(new Error('audit failed'));
    callback(null, { command: config.text.startsWith('update') ? 'UPDATE' : 'SELECT', rowCount: changed, rows: [] });
  } });
  db.client.releaseConnection = async () => {};
  try {
    assert.equal(await completeInquiry(db, 42), true);
    assert.ok(calls[0].sql.startsWith('BEGIN'));
    const update = calls.find(c => c.sql.startsWith('update'));
    assert.ok(update.bindings.includes('Closed'));
    assert.ok(update.bindings.includes('New'));
    assert.ok(update.bindings.includes('Contacted'));
    assert.ok(calls.some(c => c.sql.startsWith('insert into "audit_log"')));
    assert.ok(calls.at(-1).sql.startsWith('COMMIT'));
    calls.length = 0;
    changed = 0;
    assert.equal(await completeInquiry(db, 42), false);
    assert.ok(!calls.some(c => c.sql.startsWith('insert into "audit_log"')));
    calls.length = 0;
    changed = 1;
    failAudit = true;
    await assert.rejects(completeInquiry(db, 42), /audit failed/);
    assert.ok(calls.at(-1).sql.startsWith('ROLLBACK'));
  } finally { await db.destroy(); }
});

test('preview shows details and moves an inquiry only with a session token', async () => {
  const server = app.listen(0);
  await new Promise(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    assert.equal((await fetch(base + '/admin/partner-inquiries', { redirect: 'manual' })).headers.get('location'), '/login');
    const login = await fetch(base + '/login', { method: 'POST', body: new URLSearchParams({ email: 'test@test.com', password: 'test123456789' }), redirect: 'manual' });
    const cookie = login.headers.get('set-cookie').split(';')[0];
    const headers = { cookie };
    const page = await (await fetch(base + '/admin/partner-inquiries', { headers })).text();
    assert.match(page, /Fictional preview/);
    assert.match(page, /Iris Bell/);
    assert.match(page, /Learning materials/);
    assert.doesNotMatch(page, /Maya Ross/);
    const token = page.match(/name="csrf" value="([a-f0-9]{64})"/)[1];
    const url = base + '/admin/partner-inquiries/1/complete';
    assert.equal((await fetch(url, { method: 'POST', headers, redirect: 'manual' })).status, 403);
    const complete = await fetch(url, { method: 'POST', headers, body: new URLSearchParams({ csrf: token }), redirect: 'manual' });
    assert.equal(complete.status, 303);
    assert.equal(complete.headers.get('location'), '/admin/partner-inquiries?tab=past');
    const active = await (await fetch(base + '/admin/partner-inquiries', { headers })).text();
    const past = await (await fetch(base + '/admin/partner-inquiries?tab=past', { headers })).text();
    assert.doesNotMatch(active, /Iris Bell/);
    assert.match(past, /Iris Bell/);
    assert.match(past, /Maya Ross/);
    assert.equal((await fetch(url, { method: 'POST', headers, body: new URLSearchParams({ csrf: token }), redirect: 'manual' })).status, 404);
    const previous = app.get('env'); app.set('env', 'production');
    try { assert.equal((await fetch(base + '/admin/partner-inquiries', { headers })).status, 503); }
    finally { app.set('env', previous); }
  } finally { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
});
