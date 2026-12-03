// Create and remove a disposable database on loopback only.
const { Client } = require('pg');
const { randomBytes } = require('node:crypto');
const { spawnSync } = require('node:child_process');

async function main() {
  const port = Number(process.env.SRCA_TEST_PG_PORT || 5432);
  const user = process.env.SRCA_TEST_PG_USER || 'postgres';
  const name = 'srca_role_test_' + randomBytes(8).toString('hex');
  const admin = new Client({ host: '127.0.0.1', port, user, password: process.env.SRCA_TEST_PG_PASSWORD, database: 'postgres' });
  await admin.connect();
  let created = false;
  try {
    await admin.query(`CREATE DATABASE "${name}"`); created = true;
    const result = spawnSync(process.execPath, ['--test', 'tests/role-access-integration.test.js'], { cwd: require('node:path').join(__dirname, '..'), stdio: 'inherit', env: { ...process.env, SRCA_ROLE_TEST_DB: name } });
    if (result.error) throw result.error;
    if (result.status !== 0) process.exitCode = 1;
  } finally {
    if (created) await admin.query(`DROP DATABASE "${name}" WITH (FORCE)`);
    await admin.end();
  }
}
main().catch(error => { console.error('Role access integration tests failed:', error.message); process.exitCode = 1; });
