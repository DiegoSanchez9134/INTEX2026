const test = require('node:test');
const assert = require('node:assert/strict');
const knex = require('knex');
const app = require('../index');
const testDb = process.env.SRCA_INQUIRY_TEST_DB;

test('inquiry submission and management use PostgreSQL', { skip: !testDb }, async t => {
  assert.match(testDb, /^srca_inquiry_test_[a-f0-9]+$/);
  assert.ok(['127.0.0.1', 'localhost', '::1'].includes(process.env.SRCA_TEST_PG_HOST || '127.0.0.1'));
  const db = knex({ client: 'pg', connection: { host: process.env.SRCA_TEST_PG_HOST || '127.0.0.1', port: Number(process.env.SRCA_TEST_PG_PORT || 5432), user: process.env.SRCA_TEST_PG_USER || 'postgres', password: process.env.SRCA_TEST_PG_PASSWORD, database: testDb } });
  let server;
  try {
    await db.schema.createTable('user_account', table => { table.increments('user_id'); table.text('email').notNullable(); });
    await db.raw(require('node:fs').readFileSync(require('node:path').join(__dirname, '../migrations/003_inquiry_type.sql'), 'utf8'));
    const [{ inquiry_id: oldId }] = await db('inquiry').insert({ email: 'old@example.test', inquiry_status: 'New' }).returning('inquiry_id');
    const migration = require('node:fs').readFileSync(require('node:path').join(__dirname, '../migrations/004_inquiry_notes_and_unresolved.sql'), 'utf8');
    await db.raw(migration);
    await db.raw(migration);
    await t.test('anonymous deployed submissions use only the 003/004 schema', async () => {
      const previous = { env: app.get('env'), db: app.locals.db,
        enabled: process.env.PUBLIC_INQUIRIES_ENABLED, origin: process.env.PUBLIC_INQUIRY_ORIGIN };
      const origin = 'https://solomonrca.4-11.is404.net';
      const [{ pillar_id }] = await db('pillar').insert({ pillar_name: 'Public test pillar' }).returning('pillar_id');
      app.set('env', 'production');
      app.locals.db = db;
      const deployed = app.listen(0);
      await new Promise(resolve => deployed.once('listening', resolve));
      const base = `http://127.0.0.1:${deployed.address().port}`;
      const entry = new URLSearchParams({ first_name: 'Anonymous', last_name: 'Visitor', email: 'deployed@example.test',
        inquiry_type: 'business', country: 'BZ', giving_estimate_usd: '42.50', contact_consent: 'on',
        pillars: String(pillar_id), support_types: 'Partnership', inquiry_status: 'Converted', source_page: '/admin' });
      const post = (path, headers = {}, body = entry) => fetch(base + path, { method: 'POST',
        headers: { 'X-Requested-With': 'XMLHttpRequest', ...headers }, body, redirect: 'manual' });
      const snapshot = async () => Promise.all(['inquiry', 'inquiry_pillar', 'inquiry_support', 'audit_log']
        .map(table => db(table).count('* as count').first().then(row => Number(row.count))));
      const before = await snapshot();
      try {
        delete process.env.PUBLIC_INQUIRIES_ENABLED;
        process.env.PUBLIC_INQUIRY_ORIGIN = origin;
        for (const setting of [undefined, 'false', 'TRUE']) {
          if (setting === undefined) delete process.env.PUBLIC_INQUIRIES_ENABLED;
          else process.env.PUBLIC_INQUIRIES_ENABLED = setting;
          assert.match(await (await fetch(base + '/get-involved')).text(), /type="submit" disabled/);
          for (const path of ['/get-involved', '/get-involved/inquiries']) assert.equal((await post(path, { Origin: origin })).status, 503);
        }
        process.env.PUBLIC_INQUIRIES_ENABLED = 'true';
        for (const setting of [undefined, 'null', 'bad url', origin + '/', origin + '/path', 'ftp://example.test', 'https://user@example.test']) {
          if (setting === undefined) delete process.env.PUBLIC_INQUIRY_ORIGIN;
          else process.env.PUBLIC_INQUIRY_ORIGIN = setting;
          assert.equal((await post('/get-involved', { Origin: origin })).status, 503);
        }
        process.env.PUBLIC_INQUIRY_ORIGIN = origin;
        const page = await fetch(base + '/get-involved');
        const html = await page.text();
        assert.match(html, /Public test pillar/);
        assert.match(html, /data-inquiry-types="donor funder university business other"/);
        assert.doesNotMatch(html, /name="csrf"|type="submit" disabled/);
        assert.equal(page.headers.get('set-cookie'), null);
        // Express also accepts case variations, a trailing slash, and query strings.
        for (const path of ['/get-involved', '/get-involved/inquiries', '/GET-INVOLVED/?test=1', '/GET-INVOLVED/INQUIRIES/']) {
          for (const headers of [{}, { Origin: 'null' }, { Origin: 'bad url' }, { Origin: origin + '/' },
            { Origin: 'https://evil.example', Referer: origin + '/get-involved' }, { Origin: '', Referer: origin },
            { Origin: 'null', Referer: origin }, { Origin: origin + '.evil.example' },
            { Referer: 'null' }, { Referer: 'bad url' }, { Referer: 'https://evil.example' },
            { Referer: origin.replace('https://', 'https:///') }, { Referer: origin + '\\path' },
            { Referer: 'https://user@solomonrca.4-11.is404.net/' }, { Origin: base, Host: 'solomonrca.4-11.is404.net' }]) {
            assert.equal((await post(path, headers)).status, 403, `${path} ${JSON.stringify(headers)}`);
          }
          const invalid = new URLSearchParams(entry); invalid.set('email', 'bad');
          assert.equal((await post(path, { Origin: origin }, invalid)).status, 422);
        }
        assert.deepEqual(await snapshot(), before);
        assert.equal((await fetch(base + '/admin/partner-inquiries', { redirect: 'manual' })).status, 503);

        let saved = 0;
        for (const path of ['/get-involved', '/get-involved/inquiries']) {
          const response = await post(path, { Origin: origin });
          assert.equal(response.status, 200); assert.deepEqual(await response.json(), { ok: true });
          saved++;
          assert.deepEqual(await snapshot(), before.map(count => count + saved));
        }
        const response = await fetch(base + '/get-involved/inquiries/', { method: 'POST',
          headers: { Referer: origin.replace('https:', 'HTTPS:') + '/get-involved?test=1' }, body: entry, redirect: 'manual' });
        assert.equal(response.status, 303);
        assert.equal(response.headers.get('location'), '/get-involved?sent=1#inquiry');
        const confirmation = await (await fetch(base + response.headers.get('location'))).text();
        assert.match(confirmation, /Thank you for reaching out to SRCA! We received your inquiry and will follow up at the email address you provided\./);
        assert.match(confirmation, /name="email"[^>]*value=""/);
        assert.deepEqual(await snapshot(), before.map(count => count + 3));
        for (const row of await db('inquiry').where('email', 'deployed@example.test')) {
          assert.equal(row.inquiry_message, null);
          assert.equal(row.giving_range_min, '42.50');
          assert.equal(row.giving_range_max, '42.50');
          assert.equal(row.inquiry_status, 'Unresolved'); assert.equal(row.source_page, '/get-involved');
          assert.equal((await db('inquiry_pillar').where('inquiry_id', row.inquiry_id).first()).pillar_id, pillar_id);
          assert.equal((await db('inquiry_support').where('inquiry_id', row.inquiry_id).first()).support_type, 'Partnership');
          const audit = await db('audit_log').where({ record_id: row.inquiry_id, entity_name: 'inquiry' }).first();
          assert.equal(audit.action_type, 'Created'); assert.equal(audit.user_id, null);
          assert.equal(audit.change_summary, 'Public inquiry submitted.');
        }
        // Force the final transaction step to fail; earlier inserts must roll back.
        await db.raw("ALTER TABLE audit_log ADD CONSTRAINT reject_public_test CHECK (change_summary <> 'Public inquiry submitted.') NOT VALID");
        const committed = await snapshot();
        try { assert.equal((await post('/get-involved', { Origin: origin })).status, 503); }
        finally { await db.raw('ALTER TABLE audit_log DROP CONSTRAINT reject_public_test'); }
        assert.deepEqual(await snapshot(), committed);

        app.locals.db = null;
        assert.match(await (await fetch(base + '/get-involved')).text(), /type="submit" disabled/);
        assert.equal((await post('/get-involved', { Origin: origin })).status, 503);
        app.locals.db = () => { throw new Error('Database unavailable'); };
        assert.match(await (await fetch(base + '/get-involved')).text(), /type="submit" disabled/);
        assert.equal((await post('/get-involved/inquiries', { Origin: origin })).status, 503);
        assert.deepEqual(await snapshot(), committed);
      } finally {
        app.set('env', previous.env); app.locals.db = previous.db;
        for (const [key, value] of [['PUBLIC_INQUIRIES_ENABLED', previous.enabled], ['PUBLIC_INQUIRY_ORIGIN', previous.origin]]) {
          if (value === undefined) delete process.env[key]; else process.env[key] = value;
        }
        deployed.closeAllConnections(); await new Promise(resolve => deployed.close(resolve));
      }
    });
    const outcomeMigration = require('node:fs').readFileSync(require('node:path').join(__dirname, '../migrations/005_inquiry_outcome.sql'), 'utf8');
    await db.raw(outcomeMigration);
    await db.raw(outcomeMigration);
    const [unknown] = await db('inquiry').insert({ email: 'unknown@example.test', inquiry_status: 'Converted', notes: 'Keep this history' }).returning('inquiry_id');
    const [known] = await db('inquiry').insert({ email: 'known@example.test', inquiry_status: 'Converted', resolution_type: 'donor' }).returning('inquiry_id');
    const unresolvedMigration = require('node:fs').readFileSync(require('node:path').join(__dirname, '../migrations/006_unresolved_without_outcome.sql'), 'utf8');
    await db.raw(unresolvedMigration);
    await db.raw(unresolvedMigration);
    const unknownAfter = await db('inquiry').where('inquiry_id', unknown.inquiry_id).first();
    assert.equal(unknownAfter.inquiry_status, 'Unresolved');
    assert.equal(unknownAfter.notes, 'Keep this history');
    assert.equal((await db('inquiry').where('inquiry_id', known.inquiry_id).first()).inquiry_status, 'Converted');
    await assert.rejects(db('inquiry').insert({ email: 'invalid@example.test', inquiry_status: 'Converted' }), error => error.code === '23514');
    assert.equal((await db('inquiry').where('inquiry_id', oldId).first()).inquiry_status, 'Unresolved');
    const screeningMigration = require('node:fs').readFileSync(require('node:path').join(__dirname, '../migrations/013_inquiry_screening.sql'), 'utf8');
    await db.raw(screeningMigration);
    await db.raw(screeningMigration);
    const { getInquiries } = require('../services/inquiries');
    const legacyActive = await getInquiries(db, {});
    const legacyPast = await getInquiries(db, { tab: 'past' });
    assert.ok(legacyActive.inquiries.some(entry => entry.inquiry_id === oldId), 'existing unscreened inquiry remains active');
    assert.ok(legacyPast.inquiries.some(entry => entry.inquiry_id === known.inquiry_id), 'existing unscreened inquiry remains in past');
    assert.equal((await getInquiries(db, { tab: 'spam' })).total, 0);
    const [{ pillar_id }] = await db('pillar').insert({ pillar_name: 'Clean Water' }).returning('pillar_id');
    app.locals.localInquiriesDb = db;
    server = app.listen(0); await new Promise(resolve => server.once('listening', resolve));
    const base = `http://127.0.0.1:${server.address().port}`;
    const publicPage = await fetch(base + '/get-involved');
    const publicCookie = publicPage.headers.get('set-cookie').split(';')[0];
    const html = await publicPage.text();
    assert.match(html, /Basic Human Needs/);
    const csrf = html.match(/name="csrf" value="([a-f0-9]{64})"/)[1];
    const entry = new URLSearchParams({ csrf, first_name: 'Public', last_name: 'Partner', email: 'person@example.test', inquiry_type: 'business', country: 'BZ', inquiry_message: 'Hello', contact_consent: 'on', pillars: String(pillar_id), support_types: 'Partnership' });
    const noToken = new URLSearchParams(entry); noToken.delete('csrf');
    assert.equal((await fetch(base + '/get-involved/inquiries', { method: 'POST', headers: { cookie: publicCookie }, body: noToken })).status, 403);
    assert.match(html, /<form [^>]*data-inquiry-form novalidate>/);
    const invalid = new URLSearchParams(entry);
    invalid.set('inquiry_type', 'donor');
    invalid.set('first_name', '');
    invalid.set('email', 'invalid-email');
    invalid.set('giving_estimate_usd', 'oops');
    invalid.set('newsletter_opt_in', 'on');
    invalid.delete('contact_consent');
    const submitPublic = body => fetch(base + '/get-involved/inquiries', {
      method: 'POST', headers: { cookie: publicCookie }, body, redirect: 'manual',
    });
    const [pillarCount] = await db('inquiry_pillar').count();
    const invalidResponse = await submitPublic(invalid);
    assert.equal(invalidResponse.status, 422);
    const invalidHtml = await invalidResponse.text();
    assert.deepEqual(
      [...invalidHtml.matchAll(/aria-invalid="true" aria-describedby="inquiry-error-([^"]+)"/g)].map(match => match[1]),
      ['first_name', 'email', 'giving_estimate_usd', 'contact_consent'],
    );
    assert.match(invalidHtml, /name="email"[^>]*value="invalid-email"/);
    assert.match(invalidHtml, /Enter a valid email address/);
    assert.match(invalidHtml, /name="last_name"[^>]*value="Partner"/);
    assert.match(invalidHtml, /<option value="BZ" selected>/);
    assert.match(invalidHtml, /<option value="donor" selected>/);
    assert.match(invalidHtml, /name="giving_estimate_usd" value="oops"/);
    assert.doesNotMatch(invalidHtml, /name="giving_range_(?:min|max)"/);
    assert.ok(invalidHtml.includes(`name="pillars" value="${pillar_id}" checked`));
    assert.match(invalidHtml, /name="support_types" value="Partnership" checked/);
    assert.match(invalidHtml, /name="newsletter_opt_in" checked/);
    assert.match(invalidHtml, /Hello<\/textarea>/);
    assert.deepEqual(await db('inquiry_pillar').count(), [pillarCount]);
    assert.equal(await db('inquiry').whereIn('email', ['invalid-email', 'person@example.test']).first(), undefined);
    invalid.set('first_name', 'Public');
    invalid.set('email', 'person@example.test');
    invalid.set('giving_estimate_usd', '25.00');
    invalid.set('contact_consent', 'on');
    const submit = await submitPublic(invalid);
    assert.equal(submit.status, 303);
    assert.equal(submit.headers.get('location'), '/get-involved?sent=1#inquiry');
    assert.equal((await db('inquiry').where('email', 'person@example.test')).length, 1);
    const item = await db('inquiry').where('email', 'person@example.test').first();
    assert.equal((await db('inquiry_screening').where('inquiry_id', item.inquiry_id).first()).state, 'pending');
    const savedKey = process.env.OPENAI_API_KEY; const savedModel = process.env.INQUIRY_SCREENING_MODEL;
    process.env.OPENAI_API_KEY = ''; process.env.INQUIRY_SCREENING_MODEL = '';
    try {
      await require('../services/inquiry-screening').screenOne(db);
      const unavailable = await db('inquiry_screening').where('inquiry_id', item.inquiry_id).first();
      assert.equal(unavailable.state, 'unavailable'); assert.equal(unavailable.risk, 'Unscreened');
      assert.ok(unavailable.report.checks.email);
    } finally { if (savedKey === undefined) delete process.env.OPENAI_API_KEY; else process.env.OPENAI_API_KEY = savedKey; if (savedModel === undefined) delete process.env.INQUIRY_SCREENING_MODEL; else process.env.INQUIRY_SCREENING_MODEL = savedModel; }
    assert.equal(item.inquiry_type, 'donor'); assert.equal(item.giving_range_min, '25.00'); assert.equal(item.giving_range_max, '25.00'); assert.equal(item.newsletter_opt_in, true); assert.equal(item.inquiry_status, 'Unresolved'); assert.equal(item.country, 'Belize');
    assert.equal((await db('inquiry_pillar').where('inquiry_id', item.inquiry_id)).length, 1);
    assert.equal((await db('inquiry_support').where('inquiry_id', item.inquiry_id)).length, 1);
    await db('inquiry_support').where('inquiry_id', item.inquiry_id).update({ support_description: 'Existing detail' });
    const missingConsent = new URLSearchParams(entry); missingConsent.delete('contact_consent');
    assert.equal((await fetch(base + '/get-involved/inquiries', { method: 'POST', headers: { cookie: publicCookie }, body: missingConsent })).status, 422);
    assert.equal((await fetch(base + '/admin/partner-inquiries')).status, 200); // redirect to login follows
    const login = await fetch(base + '/login', { method: 'POST', body: new URLSearchParams({ email: 'test@test.com', password: 'test123456789' }), redirect: 'manual' });
    const cookie = login.headers.get('set-cookie').split(';')[0], headers = { cookie, 'X-Requested-With': 'XMLHttpRequest' };
    const directory = await (await fetch(base + '/admin/partner-inquiries', { headers })).text();
    assert.match(directory, /Public Partner/);
    const token = directory.match(/name="csrf" value="([a-f0-9]{64})"/)[1];
    await db('inquiry_screening').where('inquiry_id', item.inquiry_id).update({ state: 'completed', risk: 'Needs Review', report: JSON.stringify({ assessment: { potential_spam: false, scam_indicators: ['Upfront fee'], spam_indicators: [], missing_information: [], inconsistencies: [], summary: 'Review fee', inquiry_type: 'business', pillar: 'Unknown', priority: 'High', relevance_and_value: 'Unclear', recommended_action: 'Investigate' } }) });
    const flaggedHtml = await (await fetch(base + '/admin/partner-inquiries?tab=spam', { headers })).text();
    assert.match(flaggedHtml, /Public Partner/);
    assert.match(flaggedHtml, /Why it was flagged/);
    assert.match(flaggedHtml, /Possible scam/);
    assert.match(flaggedHtml, /Upfront fee/);
    assert.match(flaggedHtml, /Investigate/);
    assert.match(flaggedHtml, /Review inquiry/);
    assert.match(flaggedHtml, /Clear flag &amp; move to Active/);
    assert.match(flaggedHtml, /Mark as spam &amp; delete/);
    assert.doesNotMatch(flaggedHtml, /data-edit-inquiry|data-workflow/);
    await db('inquiry_screening').where('inquiry_id', item.inquiry_id).update({ state: 'unavailable', risk: 'Unscreened', report: '{}' });
    const screenUrl = `${base}/admin/partner-inquiries/${item.inquiry_id}/screening`;
    assert.equal((await fetch(screenUrl, { method: 'POST', headers, body: new URLSearchParams({ action: 'flag', reason: 'Review', csrf: 'bad' }), redirect: 'manual' })).status, 403);
    assert.equal((await fetch(screenUrl, { method: 'POST', headers, body: new URLSearchParams({ action: 'flag', reason: 'Review', csrf: token }), redirect: 'manual' })).status, 303);
    assert.match(await (await fetch(base + '/admin/partner-inquiries?tab=spam', { headers })).text(), /Public Partner/);
    assert.doesNotMatch(await (await fetch(base + '/admin/partner-inquiries', { headers })).text(), /Public Partner/);
    assert.equal((await fetch(screenUrl, { method: 'POST', headers, body: new URLSearchParams({ action: 'dismiss', reason: 'Reviewed', csrf: token }), redirect: 'manual' })).status, 303);
    const update = new URLSearchParams(entry); update.set('csrf', token); update.set('first_name', 'Updated');
    const url = `${base}/admin/partner-inquiries/${item.inquiry_id}`;
    assert.equal((await fetch(url + '/update', { method: 'POST', headers, body: update })).status, 200);
    assert.equal((await db('inquiry').where('inquiry_id', item.inquiry_id).first()).first_name, 'Updated');
    assert.equal((await db('inquiry_support').where('inquiry_id', item.inquiry_id).first()).support_description, 'Existing detail');
    const noteResponse = await fetch(url + '/notes', { method: 'POST', headers, body: new URLSearchParams({ csrf: token, notes: 'Arranged a follow-up call.' }) });
    assert.equal(noteResponse.status, 200);
    assert.equal((await db('inquiry').where('inquiry_id', item.inquiry_id).first()).notes, 'Arranged a follow-up call.');
    assert.match(await (await fetch(base + '/admin/partner-inquiries', { headers })).text(), /Arranged a follow-up call/);
    const tokenOnly = new URLSearchParams({ csrf: token });
    const change = (workflow, previous_status, previous_outcome = '') => new URLSearchParams({ csrf: token, workflow, previous_status, previous_outcome });
    assert.equal((await fetch(url + '/status', { method: 'POST', headers, body: change('outcome:university', 'Unresolved') })).status, 200);
    let after = await db('inquiry').where('inquiry_id', item.inquiry_id).first();
    assert.equal(after.inquiry_status, 'Converted'); assert.equal(after.resolution_type, 'university'); assert.equal(after.inquiry_type, 'business');
    const pastHtml = await (await fetch(base + '/admin/partner-inquiries?tab=past', { headers })).text();
    assert.match(pastHtml, /outcome:university/); assert.match(pastHtml, /University/); assert.doesNotMatch(pastHtml, /Mark Complete|Mark Incomplete/);
    assert.equal((await fetch(url + '/update', { method: 'POST', headers, body: update })).status, 200);
    after = await db('inquiry').where('inquiry_id', item.inquiry_id).first();
    assert.equal(after.inquiry_status, 'Converted'); assert.equal(after.resolution_type, 'university');
    assert.equal((await fetch(url + '/status', { method: 'POST', headers, body: change('Closed', 'Unresolved') })).status, 409);
    assert.equal((await fetch(url + '/status', { method: 'POST', headers, body: change('outcome:invented', 'Converted', 'university') })).status, 400);
    assert.equal((await fetch(url + '/status', { method: 'POST', headers, body: change('Contacted', 'Converted', 'university') })).status, 200);
    after = await db('inquiry').where('inquiry_id', item.inquiry_id).first();
    assert.equal(after.inquiry_status, 'Contacted'); assert.equal(after.resolution_type, null);
    assert.equal(after.notes, 'Arranged a follow-up call.');
    assert.equal((await fetch(url + '/delete', { method: 'POST', headers, body: tokenOnly })).status, 200);
    assert.equal(await db('inquiry').where('inquiry_id', item.inquiry_id).first(), undefined);
    assert.equal((await db('inquiry_pillar').where('inquiry_id', item.inquiry_id)).length, 0);
    assert.equal((await db('inquiry_support').where('inquiry_id', item.inquiry_id)).length, 0);
    assert.deepEqual((await db('audit_log').where({ entity_name: 'inquiry', record_id: item.inquiry_id }).orderBy('audit_id')).map(x => x.action_type), ['Created','Screening override','Screening override','Updated','Updated notes','Updated status','Updated','Updated status','Deleted']);
    const manual = new URLSearchParams({ csrf: token, first_name: 'Manual', last_name: 'Entry', email: 'manual@example.test', inquiry_status: 'Unresolved' });
    assert.equal((await fetch(base + '/admin/partner-inquiries/new', { method: 'POST', headers, body: manual })).status, 200);
    assert.ok(await db('inquiry').where('email', 'manual@example.test').first());
    const past = new URLSearchParams(manual); past.set('email', 'past@example.test');
    assert.equal((await fetch(base + '/admin/partner-inquiries/new', { method: 'POST', headers, body: past })).status, 200);
    const pastRecord = await db('inquiry').where('email', 'past@example.test').first();
    const pastUrl = `${base}/admin/partner-inquiries/${pastRecord.inquiry_id}`;
    assert.equal((await fetch(pastUrl + '/status', { method: 'POST', headers, body: change('outcome:university', 'Unresolved') })).status, 200);
    assert.equal((await fetch(pastUrl + '/screening', { method: 'POST', headers, body: new URLSearchParams({ action: 'flag', reason: 'Check this', csrf: token }), redirect: 'manual' })).status, 303);
    assert.equal((await fetch(pastUrl + '/screening', { method: 'POST', headers, body: new URLSearchParams({ action: 'clear', csrf: 'invalid' }), redirect: 'manual' })).status, 403);
    const cleared = await fetch(pastUrl + '/screening', { method: 'POST', headers, body: new URLSearchParams({ action: 'clear', csrf: token }), redirect: 'manual' });
    assert.equal(cleared.status, 303); assert.equal(cleared.headers.get('location'), '/admin/partner-inquiries');
    const reopened = await db('inquiry').where('inquiry_id', pastRecord.inquiry_id).first();
    assert.equal(reopened.inquiry_status, 'Unresolved'); assert.equal(reopened.resolution_type, null); assert.equal(reopened.reviewed_at, null);
    assert.equal((await db('inquiry_screening').where('inquiry_id', pastRecord.inquiry_id).first()).spam_override, false);
    assert.match(await (await fetch(base + '/admin/partner-inquiries', { headers })).text(), /past@example.test/);
    assert.doesNotMatch(await (await fetch(base + '/admin/partner-inquiries?tab=spam', { headers })).text(), /past@example.test/);
    assert.equal((await fetch(pastUrl + '/screening', { method: 'POST', headers, body: new URLSearchParams({ action: 'flag', reason: 'Spam', csrf: token }), redirect: 'manual' })).status, 303);
    assert.equal((await fetch(pastUrl + '/delete', { method: 'POST', headers, body: new URLSearchParams({ csrf: token, deletion_reason: 'spam' }) })).status, 200);
    assert.equal(await db('inquiry').where('inquiry_id', pastRecord.inquiry_id).first(), undefined);
    assert.match((await db('audit_log').where({entity_name: 'inquiry', record_id: pastRecord.inquiry_id, action_type: 'Deleted'}).first()).change_summary, /marked the inquiry as spam/);
    const teamScript = require('node:fs').readFileSync(require('node:path').join(__dirname, '../docs/team-database-update.sql'), 'utf8');
    await db.raw(teamScript);
    await db.raw(teamScript);
  } finally { delete app.locals.localInquiriesDb; if (server) { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); } await db.destroy(); }
});
