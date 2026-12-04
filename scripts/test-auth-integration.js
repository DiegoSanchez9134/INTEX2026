// Creates/drops only a random disposable database on loopback. Never use Aurora.
const { Client } = require('pg');
const { randomBytes } = require('node:crypto');
const { spawnSync } = require('node:child_process');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');

async function main() {
  const host = process.env.SRCA_TEST_PG_HOST || '127.0.0.1';
  if (!['127.0.0.1', 'localhost', '::1'].includes(host)) throw new Error('Auth tests require loopback PostgreSQL.');
  const connection = { host, port: Number(process.env.SRCA_TEST_PG_PORT || 5432), user: process.env.SRCA_TEST_PG_USER || 'postgres', password: process.env.SRCA_TEST_PG_PASSWORD };
  const name = 'srca_auth_test_' + randomBytes(8).toString('hex');
  const admin = new Client({ ...connection, database: 'postgres' });
  await admin.connect();
  let created = false;
  try {
    await admin.query(`CREATE DATABASE "${name}"`); created = true;
    const db = new Client({ ...connection, database: name });
    await db.connect();
    try {
      for (const file of ['tests/fixtures/user-schema.sql', 'migrations/002_user_directory_removal.sql', 'tests/fixtures/field-report-schema.sql',
        'migrations/007_field_reporting.sql', 'migrations/008_field_report_attribution.sql', 'migrations/009_field_report_education.sql',
        'migrations/010_field_report_sync.sql', 'migrations/011_field_report_revision.sql', 'migrations/012_field_report_pending_edits.sql',
        'migrations/014_field_photo_storage.sql', 'migrations/015_financial_field_reports.sql', 'migrations/016_role_permissions.sql',
        'migrations/018_production_auth.sql']) await db.query(readFileSync(join(__dirname, '..', file), 'utf8'));
    } finally { await db.end(); }
    const result = spawnSync(process.execPath, ['--test', 'tests/production-auth-integration.test.js'], {
      cwd: join(__dirname, '..'), stdio: 'inherit', env: { ...process.env, SRCA_AUTH_TEST_DB: name, SRCA_TEST_PG_HOST: host }
    });
    if (result.error) throw result.error;
    if (result.status !== 0) process.exitCode = 1;
  } finally {
    if (created) await admin.query(`DROP DATABASE "${name}" WITH (FORCE)`);
    await admin.end();
  }
}
main().catch(error => { console.error('Production auth tests failed:', error.code || error.message); process.exitCode = 1; });
