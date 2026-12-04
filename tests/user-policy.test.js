// Role management and account identity validation rules.
const test = require('node:test');
const assert = require('node:assert/strict');
const { roleLevel, canManageRole, canChangeUser, canDeleteUser, validateIdentity } = require('../services/user-policy');

test('role hierarchy rejects unknown roles and Board can manage Tech', () => {
  assert.equal(roleLevel('Tech'), 3);
  assert.equal(roleLevel('Board Member'), 2);
  assert.equal(roleLevel('Field Staff'), 1);
  assert.equal(roleLevel('Donor'), 0);
  assert.equal(roleLevel('Admin'), -1);
  assert.equal(canManageRole('Board Member', 'Tech'), true);
  assert.equal(canManageRole('Board Member', 'Board Member'), true);
  assert.equal(canManageRole('Tech', 'Tech'), true);
  assert.equal(canManageRole('Field Staff', 'Donor'), false);
});
test('role changes and deletion protect self and the last Tech', () => {
  const tech = { id: 1, role: 'Tech' };
  const otherTech = { id: 2, role: 'Tech' };
  const board = { id: 3, role: 'Board Member' };
  assert.equal(canChangeUser(board, tech, 'Donor', 2), true);
  assert.equal(canChangeUser(board, board, 'Tech', 2), false);
  assert.equal(canChangeUser(tech, tech, 'Donor', 2), false);
  assert.equal(canChangeUser(tech, otherTech, 'Donor', 1), false);
  assert.equal(canChangeUser(tech, otherTech, 'Donor', 2), true);
  assert.equal(canDeleteUser(tech, tech, 2), false);
  assert.equal(canDeleteUser(tech, otherTech, 1), false);
  assert.equal(canDeleteUser(board, otherTech, 2), true);
});
test('identity normalization ignores extra input and validates fields', () => {
  const result = validateIdentity({ name: ' Ada Example ', username: ' Ada.Test ', email: ' ADA@EXAMPLE.ORG ', role: 'Tech' });
  assert.deepEqual(result.errors, {});
  assert.equal(result.values.username, 'ada.test');
  assert.equal(result.values.email, 'ada@example.org');
  assert.equal('role' in result.values, false);
  assert.ok(validateIdentity({ name: ' ', username: 'a@b', email: 'bad' }).errors.email);
  assert.ok(validateIdentity({ name: 'X', username: 'a@b', email: 'x@example.org' }).errors.username);
});
