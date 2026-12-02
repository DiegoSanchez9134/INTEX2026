const test = require('node:test');
const assert = require('node:assert/strict');
const app = require('../index');

test('the demo session cannot read or modify actual user records', async () => {
  const server = app.listen(0);
  await new Promise(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const login = await fetch(base + '/login', { method: 'POST', body: new URLSearchParams({ email: 'test@test.com', password: 'test123456789' }), redirect: 'manual' });
    assert.equal(login.status, 303);
    const cookie = login.headers.get('set-cookie').split(';')[0];
    const page = await fetch(base + '/admin/users', { headers: { cookie } });
    assert.equal(page.status, 200);
    const html = await page.text();
    assert.match(html, /User directory unavailable/);
    assert.match(html, /<option value="Tech">Tech<\/option>/);
    assert.match(html, /type="submit" disabled>Add User/);
    for (const [method, url] of [['GET', '/admin/users/1'], ['POST', '/admin/users'], ['POST', '/admin/users/1/update'], ['POST', '/admin/users/1/delete']]) {
      const response = await fetch(base + url, { method, headers: { cookie } });
      assert.equal(response.status, 503, `${method} ${url}`);
      assert.doesNotMatch(await response.text(), /password_hash/i);
    }
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});
