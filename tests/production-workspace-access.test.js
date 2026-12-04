// Production workspace permission checks and protected mutations.
const test = require('node:test');
const assert = require('node:assert/strict');
const access = require('../middleware/workspace-access');
function check(path, permissions, method = 'GET') {
  const req = { originalUrl: path, method, user: { permissions }, get() { return ''; } };
  const res = { locals: { productionAuth: true }, set() {}, sendStatus(status) { return status; }, status(status) { this.code = status; return this; }, render() { return this.code; }, redirect() { return 302; } };
  return access(req, res, () => 200);
}
test('production workspace uses feature permissions and keeps unprotected mutations closed', () => {
  assert.equal(check('/admin/statistics', ['Access admin workspace']), 200);
  assert.equal(check('/admin/users', ['Manage access']), 200);
  assert.equal(check('/admin/users', ['Access admin workspace']), 403);
  assert.equal(check('/admin/partner-inquiries', ['Manage inquiries']), 200);
  assert.equal(check('/admin/partner-inquiries', ['Access admin workspace']), 403);
  assert.equal(check('/admin/projects/1/delete', ['Access admin workspace'], 'POST'), 403);
  assert.equal(check('/admin/content', ['Access admin workspace']), 403);
  assert.equal(check('/ADMIN/PROJECTS/1/delete/', ['Manage projects','Manage assignments'], 'POST'), 200);
  assert.equal(check('/admin/content', ['Publish website content']), 200);
});
