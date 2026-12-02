const test = require('node:test');
const assert = require('node:assert/strict');
const { buildDonorPage } = require('../services/donors');
const fixtures = require('../data/donor-preview');
const app = require('../index');

test('spotlights include only curated organizational Donor accounts', () => {
  const data = { ...fixtures, spotlights: [...fixtures.spotlights, { userId: 'd2', focus: 'Individual' }, { userId: 'f1', focus: 'Funder' }] };
  const page = buildDonorPage(data);
  assert.deepEqual(page.donors.map(user => user.id), ['d1', 'd3', 'd5']);
  assert.equal(buildDonorPage(data, { donor: 'd2' }).selected, null);
  assert.equal(buildDonorPage(data, { donor: 'f1' }).selected, null);
});

test('giving is attributed only through explicitly linked donation income', () => {
  const avery = buildDonorPage(fixtures, { donor: 'd1' }).selected;
  assert.equal(avery.totalCents, 375000);
  assert.equal(avery.donations.length, 2);
  const empty = buildDonorPage(fixtures, { donor: 'd5' }).selected;
  assert.equal(empty.totalCents, 0);
  assert.equal(empty.donations.length, 0);
});

test('search filters curated spotlights before pagination', () => {
  assert.equal(buildDonorPage(fixtures, { q: 'community fund' }).donors[0].id, 'd1');
  assert.equal(buildDonorPage(fixtures, { q: 'long-term' }).donors[0].id, 'd5');
  assert.equal(buildDonorPage(fixtures, { q: 'nobody' }).total, 0);
  const users = Array.from({ length: 7 }, (_, i) => ({ ...fixtures.users[0], id: `x${i}` }));
  const data = { users, transactions: [], spotlights: users.map(user => ({ userId: user.id, focus: 'Education' })) };
  assert.equal(buildDonorPage(data).donors.length, 6);
  assert.equal(buildDonorPage(data, { page: '999' }).donors.length, 1);
});

test('donation history paginates independently', () => {
  const data = { users: [fixtures.users[0]], spotlights: [fixtures.spotlights[0]], transactions: Array.from({ length: 31 }, (_, i) => ({ id: String(i), userId: 'd1', type: 'Income', category: 'Donations', amountCents: 100, date: '2026-01-01' })) };
  const page = buildDonorPage(data, { donor: 'd1', donationPage: '3' });
  assert.equal(page.selectedDonations.length, 1);
  assert.equal(page.donationFirst, 31);
  assert.equal(page.donationLast, 31);
});

test('preview requires explicit opt-in and is unavailable in production', async () => {
  const originalPreview = process.env.DONOR_PREVIEW;
  const originalEnv = process.env.NODE_ENV;
  const server = app.listen(0);
  await new Promise(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    delete process.env.DONOR_PREVIEW;
    assert.equal((await fetch(`${base}/dev/donors`)).status, 404);
    process.env.DONOR_PREVIEW = '1';
    process.env.NODE_ENV = 'development';
    const response = await fetch(`${base}/dev/donors?q=avery&donor=d1`);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    const html = await response.text();
    assert.match(html, /fictional data/);
    assert.match(html, /Example Community Fund/);
    assert.match(html, /SBD 3,750\.00/);
    assert.doesNotMatch(html, /<table/);
    assert.equal((await fetch(`${base}/admin/donors`)).status, 503);
    process.env.NODE_ENV = 'production';
    assert.equal((await fetch(`${base}/dev/donors`)).status, 404);
  } finally {
    if (originalPreview === undefined) delete process.env.DONOR_PREVIEW; else process.env.DONOR_PREVIEW = originalPreview;
    if (originalEnv === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = originalEnv;
    await new Promise(resolve => server.close(resolve));
  }
});
