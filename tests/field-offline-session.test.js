// Offline account selection, sign-out and account switching.
const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { fieldOfflineScope } = require('../services/field-offline-scope');
const script = readFileSync(join(__dirname, '../public/js/field-session.js'), 'utf8');

function openPage(storage, scope, path = '/field') {
  const handlers = {};
  const window = { addEventListener: (name, callback) => { handlers[name] = callback; } };
  const location = { pathname: path, reload() { location.reloaded = true; } };
  const document = {
    querySelector: () => scope ? { content: scope } : null,
    addEventListener: (name, callback) => { handlers[name] = callback; }
  };
  const localStorage = { getItem: key => storage.get(key) || null, setItem: (key, value) => storage.set(key, value), removeItem: key => storage.delete(key) };
  vm.runInNewContext(script, { window, location, document, localStorage });
  return { session: window.fieldSession, handlers, location };
}

test('offline scope follows the authenticated account or local demo actor', () => {
  assert.equal(fieldOfflineScope({ session: { adminUserId: 12 }, app: { locals: {} } }), 'user-12');
  assert.equal(fieldOfflineScope({ session: { demoAdmin: true }, app: { locals: { localUserActorId: 5 } } }), 'demo-5');
  assert.equal(fieldOfflineScope({ session: {}, app: { locals: {} } }), null);
});

test('logout and account switches stop the previous page using its offline account', () => {
  const storage = new Map();
  const first = openPage(storage, 'user-1');
  assert.equal(first.session.isCurrent('user-1'), true);
  const second = openPage(storage, 'user-2');
  assert.equal(first.session.isCurrent('user-1'), false);
  assert.equal(second.session.isCurrent('user-2'), true);
  first.handlers.storage({ key: 'srca-field-active-account', newValue: 'user-2' });
  assert.equal(first.location.reloaded, true);
  second.handlers.submit({ target: { matches: () => true } });
  assert.equal(second.session.isCurrent('user-2'), false);
  assert.equal(openPage(storage, null, '/field-offline-shell.html').session.scope, null);
  assert.equal(openPage(storage, 'user-1').session.isCurrent('user-1'), true);
});

test('visiting sign-in clears a previous offline session', () => {
  const storage = new Map();
  openPage(storage, 'user-1');
  assert.equal(openPage(storage, null, '/login').session.scope, null);
});
