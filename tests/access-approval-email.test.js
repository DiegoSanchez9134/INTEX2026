// Approval messages use the configured link for each role.
const test = require('node:test');
const assert = require('node:assert/strict');
const { approvalEmail } = require('../services/access-approval-email');

test('approval messages use the role-specific configured link', () => {
  const options = { firstName: 'Ari', dashboardUrl: 'https://example.test/login', fieldAppDownloadUrl: 'https://example.test/app' };
  assert.match(approvalEmail({ ...options, roleName: 'Donor' }).text, /Open your dashboard:\nhttps:\/\/example\.test\/login/);
  assert.match(approvalEmail({ ...options, roleName: 'Worker' }).text, /Download the field app:\nhttps:\/\/example\.test\/app/);
  assert.throws(() => approvalEmail({ ...options, roleName: 'Worker', fieldAppDownloadUrl: '' }), /download URL is required/);
  assert.throws(() => approvalEmail({ ...options, roleName: 'Donor', dashboardUrl: 'http://example.test' }), /HTTPS/);
});
