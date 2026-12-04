// Password hashing and verification for production accounts.
const test = require('node:test');
const assert = require('node:assert/strict');
const { hashPassword, verifyPassword, normalizeEmail } = require('../services/passwords');

test('production passwords use explicit scrypt cost and reject legacy/demo hashes', async () => {
  assert.equal(normalizeEmail(' PERSON@Example.Test '), 'person@example.test');
  const password = 'A unique test password 123';
  const hash = await hashPassword(password);
  assert.match(hash, /^scrypt\$131072\$8\$1\$[a-f0-9]{32}\$[a-f0-9]{128}$/);
  assert.equal(await verifyPassword(password, hash), true);
  assert.equal(await verifyPassword('wrong password', hash), false);
  assert.equal(await verifyPassword(password, 'bad hash'), false);
  assert.equal(await verifyPassword(password, 'f'.repeat(32) + ':' + 'f'.repeat(128)), false);
  await assert.rejects(hashPassword('too short'), /15 and 128/);
});
