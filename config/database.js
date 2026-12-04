const path = require('node:path');
const { readFileSync } = require('node:fs');
const knex = require('knex');

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '::1']);
const DEFAULT_CA = path.join(__dirname, '..', 'srca-rds-ca.pem');

// Use the same connection setup locally and remotely, with certificate checks for remote databases.
function databaseSettings(env = process.env, readCertificate = readFileSync) {
  const host = env.DATABASE_HOST;
  const database = env.DATABASE_NAME;
  const user = env.DATABASE_USER;
  if (![host, database, user].every(Boolean)) return null;
  const portText = env.DATABASE_PORT || '5432';
  if (!/^\d+$/.test(portText) || Number(portText) < 1 || Number(portText) > 65535) throw new Error('DATABASE_PORT must be a valid TCP port.');
  const sslSetting = env.DATABASE_SSL || 'auto';
  if (!['auto', 'verify', 'disable'].includes(sslSetting)) throw new Error('DATABASE_SSL must be auto, verify, or disable.');
  const local = LOOPBACK_HOSTS.has(host);
  const production = env.NODE_ENV === 'production';
  if (sslSetting === 'disable' && (production || !local)) throw new Error('Disabling database TLS is only allowed for a loopback development database.');
  const verify = sslSetting === 'verify' || (sslSetting === 'auto' && (production || !local));
  const ssl = verify ? { ca: readCertificate(env.DATABASE_SSL_CA_FILE || DEFAULT_CA, 'utf8'), rejectUnauthorized: true } : false;
  return { host, port: Number(portText), database, user, password: env.DATABASE_PASSWORD, ssl, connectionTimeoutMillis: 3000 };
}

function createDatabase(env = process.env) {
  const connection = databaseSettings(env);
  if (!connection) return null;
  return knex({ client: 'pg', connection, pool: { min: 0, max: 5 }, acquireConnectionTimeout: 5000 });
}
module.exports = { databaseSettings, createDatabase, LOOPBACK_HOSTS };
