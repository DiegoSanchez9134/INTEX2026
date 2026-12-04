// Shared rules for the future real account routes. The actor must be obtained
// from a verified session and reloaded from the database; never use demoUser.
const ROLES = Object.freeze([
  'Tech', 'Board Member', 'Field Staff', 'Registered User', 'Donor', 'Funder',
  'University partner', 'Business partner', 'Volunteer / mentor', 'Other contact'
]);
const LEVELS = Object.freeze({ Tech: 3, 'Board Member': 2, 'Field Staff': 1 });
function roleLevel(role) {
  return ROLES.includes(role) ? (LEVELS[role] || 0) : -1;
}
function canManageRole(actorRole, role) {
  return roleLevel(actorRole) >= 2 && roleLevel(role) >= 0;
}
// These rules protect your own role and make sure there is still an active Tech.
function canChangeUser(actor, target, newRole, activeTechCount) {
  if (!actor || !target || !canManageRole(actor.role, target.role) || !canManageRole(actor.role, newRole)) return false;
  if (String(actor.id) === String(target.id) && target.role !== newRole) return false;
  if (target.role === 'Tech' && newRole !== 'Tech' && (!Number.isInteger(activeTechCount) || activeTechCount <= 1)) return false;
  return true;
}
function canDeleteUser(actor, target, activeTechCount) {
  if (!actor || !target || String(actor.id) === String(target.id) || !canManageRole(actor.role, target.role)) return false;
  if (target.role === 'Tech' && (!Number.isInteger(activeTechCount) || activeTechCount <= 1)) return false;
  return true;
}
function validateIdentity(body) {
  const fields = ['name', 'username', 'email', 'phone', 'location', 'address', 'organization'];
  const values = Object.fromEntries(fields.map(field => [field, typeof body[field] === 'string' ? body[field].trim() : '']));
  values.username = values.username.toLowerCase();
  values.email = values.email.toLowerCase();
  const errors = {};
  if (!values.name || values.name.length > 150) errors.name = 'Enter a name up to 150 characters.';
  if (!/^[a-z0-9_.-]{3,40}$/.test(values.username)) errors.username = 'Use 3–40 letters, numbers, underscores, dots, or hyphens.';
  if (values.email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(values.email)) errors.email = 'Enter a valid email address.';
  for (const [field, max] of Object.entries({ phone: 40, location: 150, address: 250, organization: 150 })) {
    if (values[field].length > max) errors[field] = `Use at most ${max} characters.`;
  }
  return { values, errors };
}
module.exports = { ROLES, roleLevel, canManageRole, canChangeUser, canDeleteUser, validateIdentity };
