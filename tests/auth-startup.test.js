// Authentication startup and configuration error handling.
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const express = require('express');
const { createProductionAuth } = require('../services/production-auth');

test('loading demo middleware in production does not create a MemoryStore', () => {
  const result = spawnSync(process.execPath, ['-e', "require('./middleware/demo-session')"], {
    cwd: require('node:path').join(__dirname, '..'), env: { ...process.env, NODE_ENV: 'production' }, encoding: 'utf8'
  });
  assert.equal(result.status, 0);
  assert.doesNotMatch(result.stderr, /MemoryStore/);
});

test('invalid production configuration reports names without secret values', () => {
  const app = express(); app.set('env', 'production');
  const messages = [];
  const original = console.error;
  console.error = (...args) => messages.push(args.join(' '));
  try {
    createProductionAuth({ app, db: {}, env: { AUTH_ENABLED: 'false', AUTH_ORIGIN: 'invalid-origin-secret', SESSION_SECRET: 'invalid-secret', AUTH_TRUSTED_PROXY_CIDRS: '' } });
  } finally { console.error = original; }
  assert.match(messages[0], /auth_enabled_invalid.*session_secret_invalid.*auth_origin_invalid.*trusted_proxy_cidrs_invalid/);
  assert.doesNotMatch(messages[0], /invalid-origin-secret|invalid-secret/);
  assert.equal(app.locals.productionAuthService, null);
});
