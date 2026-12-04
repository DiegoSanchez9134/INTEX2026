// The demo login autofill stays limited to explicitly enabled local use.
const test = require('node:test');
const assert = require('node:assert/strict');
const app = require('../index');

test('demo credentials are prefilled only when explicitly enabled on loopback development', async () => {
  const oldAutofill = process.env.LOCAL_DEMO_AUTOFILL;
  const oldPassword = process.env.LOCAL_DEMO_PASSWORD;
  const oldEnv = app.get('env');
  let server;
  try {
    process.env.LOCAL_DEMO_AUTOFILL = 'true';
    process.env.LOCAL_DEMO_PASSWORD = 'test12345678';
    app.set('env', 'development');
    server = app.listen(0);
    await new Promise(resolve => server.once('listening', resolve));
    const base = `http://127.0.0.1:${server.address().port}`;
    const page = await (await fetch(base + '/login')).text();
    assert.match(page, /name="email"[^>]*value="test@test\.com"/);
    assert.match(page, /name="password"[^>]*value="test12345678"/);
    const login = await fetch(base + '/login', { method: 'POST', body: new URLSearchParams({ email: 'test@test.com', password: 'test12345678' }), redirect: 'manual' });
    assert.equal(login.status, 303);
    const oldLogin = await fetch(base + '/login', { method: 'POST', body: new URLSearchParams({ email: 'test@test.com', password: 'test123456789' }), redirect: 'manual' });
    assert.equal(oldLogin.status, 303);
    process.env.LOCAL_DEMO_AUTOFILL = 'false';
    const disabled = await (await fetch(base + '/login')).text();
    assert.doesNotMatch(disabled, /value="test@test\.com"|value="test12345678"/);
    assert.equal((await fetch(base + '/login', { method: 'POST', body: new URLSearchParams({ email: 'test@test.com', password: 'test12345678' }), redirect: 'manual' })).status, 401);
    process.env.LOCAL_DEMO_AUTOFILL = 'true';
    app.set('env', 'production');
    const production = await (await fetch(base + '/login')).text();
    assert.doesNotMatch(production, /value="test@test\.com"|value="test12345678"/);
    assert.equal((await fetch(base + '/login', { method: 'POST', body: new URLSearchParams({ email: 'test@test.com', password: 'test12345678' }), redirect: 'manual' })).status, 503);
  } finally {
    if (oldAutofill === undefined) delete process.env.LOCAL_DEMO_AUTOFILL; else process.env.LOCAL_DEMO_AUTOFILL = oldAutofill;
    if (oldPassword === undefined) delete process.env.LOCAL_DEMO_PASSWORD; else process.env.LOCAL_DEMO_PASSWORD = oldPassword;
    app.set('env', oldEnv);
    if (server) { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
  }
});
