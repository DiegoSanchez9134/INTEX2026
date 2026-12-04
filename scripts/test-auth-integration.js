// Creates/drops only a random disposable database on loopback. Never use Aurora.
const { Client } = require('pg');
const { randomBytes } = require('node:crypto');
const { spawnSync } = require('node:child_process');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');

async function main() {
  const connections = process.argv[2] === '--connections';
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
        'migrations/018_production_auth.sql', 'migrations/020_production_connections.sql', 'migrations/021_report_child_revisions.sql']) await db.query(readFileSync(join(__dirname, '..', file), 'utf8'));
      if (connections) {
        await db.query(readFileSync(join(__dirname, '../tests/fixtures/production-workspace-schema.sql'), 'utf8'));
        const inquiries = readFileSync(join(__dirname, '../tests/fixtures/inquiry-schema.sql'), 'utf8')
          .replace(/CREATE TABLE pillar \([\s\S]*?;\n/, '').replace(/CREATE TABLE audit_log \([\s\S]*?;\n/, '').replace(/CREATE TABLE field_report \([\s\S]*?;\n/, '');
        await db.query(inquiries);
        for (const file of ['003_inquiry_type.sql','004_inquiry_notes_and_unresolved.sql','005_inquiry_outcome.sql','006_unresolved_without_outcome.sql','013_inquiry_screening.sql','019_admin_inquiry_permission.sql']) await db.query(readFileSync(join(__dirname,'../migrations',file),'utf8'));
      }
    } finally { await db.end(); }
    const result = spawnSync(process.execPath, ['--test', connections ? 'tests/production-connections-integration.test.js' : 'tests/production-auth-integration.test.js'], {
      cwd: join(__dirname, '..'), stdio: 'inherit', env: { ...process.env, [connections ? 'SRCA_CONNECTIONS_TEST_DB' : 'SRCA_AUTH_TEST_DB']: name, SRCA_TEST_PG_HOST: host }
    });
    if (result.error) throw result.error;
    if (result.status !== 0) process.exitCode = 1;
  } finally {
    if (created) await admin.query(`DROP DATABASE "${name}" WITH (FORCE)`);
    await admin.end();
  }
}
main().catch(error => { console.error('Production auth tests failed:', error.code || error.message); process.exitCode = 1; });
