// Local and remote database settings, including certificate verification.
const test = require('node:test');
const assert = require('node:assert/strict');
const { databaseSettings } = require('../config/database');
const local = { DATABASE_HOST: '127.0.0.1', DATABASE_NAME: 'srca', DATABASE_USER: 'postgres' };
test('database config supports local development and missing configuration', () => {
  assert.equal(databaseSettings({}), null);
  const config = databaseSettings(local);
  assert.equal(config.port, 5432);
  assert.equal(config.ssl, false);
});
test('remote and production connections require certificate verification', () => {
  const read = (file, encoding) => { assert.equal(encoding, 'utf8'); return `cert:${file}`; };
  const remote = databaseSettings({ ...local, DATABASE_HOST: 'database.example.test', DATABASE_SSL_CA_FILE: '/ca/test.pem' }, read);
  assert.deepEqual(remote.ssl, { ca: 'cert:/ca/test.pem', rejectUnauthorized: true });
  assert.ok(databaseSettings({ ...local, NODE_ENV: 'production' }, read).ssl.rejectUnauthorized);
  assert.throws(() => databaseSettings({ ...local, NODE_ENV: 'production', DATABASE_SSL: 'disable' }), /only allowed/);
  assert.throws(() => databaseSettings({ ...local, DATABASE_HOST: 'database.example.test', DATABASE_SSL: 'disable' }), /only allowed/);
});
test('invalid configuration fails clearly', () => {
  assert.throws(() => databaseSettings({ ...local, DATABASE_PORT: '5432garbage' }), /DATABASE_PORT/);
  assert.throws(() => databaseSettings({ ...local, DATABASE_SSL: 'insecure' }), /DATABASE_SSL/);
});
