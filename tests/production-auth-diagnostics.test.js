// Authentication diagnostics avoid exposing submitted values.
const test = require('node:test');
const assert = require('node:assert/strict');
const { authenticate } = require('../services/production-auth');
const { hashPassword } = require('../services/passwords');

function fakeDatabase(credential, identity, permissions = []) {
  return table => {
    const query = {};
    for (const method of ['join', 'whereRaw', 'where', 'whereNull']) query[method] = () => query;
    query.first = async () => table.includes(' as u') ? credential : identity;
    query.select = async () => [];
    query.distinct = async () => permissions.map(permission_name => ({ permission_name }));
    return query;
  };
}

test('authentication diagnostics identify failures without emitting supplied values', async () => {
  const password = 'Unique test password 123';
  const hash = await hashPassword(password);
  const credential = { user_id: 45, password_hash: hash, credential_version: 2 };
  const identity = { user_id: 45, credential_version: 2 };
  const events = [];
  const log = stage => events.push(stage);
  assert.equal(await authenticate(fakeDatabase(null, null), 'missing@example.test', password, log), null);
  assert.ok(events.includes('credential_not_found'));
  events.length = 0;
  assert.equal(await authenticate(fakeDatabase(credential, identity), 'test@example.test', 'incorrect password', log), null);
  assert.ok(events.includes('password_verification_failed'));
  events.length = 0;
  assert.equal(await authenticate(fakeDatabase(credential, { ...identity, credential_version: '2' }), 'test@example.test', password, log), null);
  assert.ok(events.includes('credential_version_mismatch'));
  events.length = 0;
  assert.ok(await authenticate(fakeDatabase(credential, identity, ['Access admin workspace']), 'test@example.test', password, log));
  assert.ok(events.includes('identity_verified'));
  assert.doesNotMatch(events.join(' '), /test@example|Unique test|scrypt/);
});
