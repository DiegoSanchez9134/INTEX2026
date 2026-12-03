// Creates and removes only a randomly named throwaway database on loopback.
const { Client } = require('pg');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { randomBytes } = require('node:crypto');
const { spawnSync } = require('node:child_process');

async function main() {
  const host = process.env.SRCA_TEST_PG_HOST || '127.0.0.1';
  if (!['127.0.0.1', 'localhost', '::1'].includes(host)) throw new Error('Integration tests are restricted to loopback PostgreSQL.');
  const port = Number(process.env.SRCA_TEST_PG_PORT || 5432);
  const user = process.env.SRCA_TEST_PG_USER || 'postgres';
  const password = process.env.SRCA_TEST_PG_PASSWORD;
  const name = 'srca_field_test_' + randomBytes(8).toString('hex');
  const admin = new Client({ host, port, user, password, database: 'postgres' });
  await admin.connect();
  let created = false;
  try {
    await admin.query(`CREATE DATABASE "${name}"`);
    created = true;
    const testDb = new Client({ host, port, user, password, database: name });
    await testDb.connect();
    try { await testDb.query(readFileSync(join(__dirname, '../tests/fixtures/user-schema.sql'), 'utf8')); await testDb.query(readFileSync(join(__dirname, '../migrations/002_user_directory_removal.sql'), 'utf8')); await testDb.query(readFileSync(join(__dirname, '../tests/fixtures/field-report-schema.sql'), 'utf8')); await testDb.query(readFileSync(join(__dirname, '../migrations/007_field_reporting.sql'), 'utf8')); await testDb.query(readFileSync(join(__dirname, '../migrations/008_field_report_attribution.sql'), 'utf8')); await testDb.query(readFileSync(join(__dirname, '../migrations/009_field_report_education.sql'), 'utf8')); await testDb.query(readFileSync(join(__dirname, '../migrations/010_field_report_sync.sql'), 'utf8')); await testDb.query(readFileSync(join(__dirname, '../migrations/011_field_report_revision.sql'), 'utf8')); }
    finally { await testDb.end(); }
    const result = spawnSync(process.execPath, ['--test', '--test-concurrency=1', 'tests/field-report-integration.test.js', 'tests/field-sync-integration.test.js', 'tests/field-sync-routes-integration.test.js'], {
      cwd: join(__dirname, '..'), stdio: 'inherit', env: { ...process.env, SRCA_FIELD_TEST_DB: name, SRCA_TEST_PG_HOST: host, SRCA_TEST_PG_PORT: String(port), SRCA_TEST_PG_USER: user }
    });
    if (result.error) throw result.error;
    if (result.status !== 0) process.exitCode = 1;
  } finally {
    if (created) await admin.query(`DROP DATABASE "${name}" WITH (FORCE)`);
    await admin.end();
  }
}
main().catch(error => { console.error('Field report integration tests failed:', error.message); process.exitCode = 1; });
