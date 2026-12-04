const { STATUSES } = require('./user-directory');
const { actorHasPermission } = require('./access-control');
const { randomBytes } = require('node:crypto');
const { canAssignProjects } = require('./project-eligibility');

class UserError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}
// Check the submitted account fields before making any database changes.
function parseUser(body, creating = false) {
  const value = key => typeof body[key] === 'string' ? body[key].trim() : '';
  const first_name = value('first_name');
  const last_name = value('last_name');
  const email = value('email').toLowerCase();
  const account_status = creating ? 'Invited' : value('account_status');
  const roleInput = body.roles === undefined ? [] : Array.isArray(body.roles) ? body.roles : [body.roles];
  if (roleInput.some(id => typeof id !== 'string' || !/^[1-9]\d{0,9}$/.test(id) || Number(id) > 2147483647)) throw new UserError('Choose valid roles.');
  const roles = [...new Set(roleInput.map(Number))];
  if (!roles.length) throw new UserError('Choose at least one role.');
  if (!first_name || first_name.length > 100 || !last_name || last_name.length > 100) throw new UserError('Enter a first and last name of at most 100 characters each.');
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new UserError('Enter a valid email address.');
  if (!STATUSES.includes(account_status)) throw new UserError('Choose a valid account status.');
  return { first_name, last_name, email, account_status, roles };
}
async function rolesAndUser(db, id) {
  const roles = await db('role').select('role_id', 'role_name').whereIn('role_name', ['Tech/Admin Staff', 'Leadership / Administrator', 'Board Member', 'Worker', 'Partner', 'Donor', 'Report Reviewer']).orderBy('role_name');
  if (!id) return { roles, user: null };
  const user = await db('user_account').select('user_id', 'first_name', 'last_name', 'email', 'account_status', 'created_at', 'last_login_at').where('user_id', id).whereNull('removed_at').first();
  if (!user) throw new UserError('The account could not be found.', 404);
  user.roles = (await db('user_role').select('role_id').where('user_id', id)).map(row => row.role_id);
  return { roles, user };
}
// Save the account and its roles together, after checking what the acting user can change.
async function saveUser(db, actor, id, body, deactivate = false) {
  if (!actor || !Number.isSafeInteger(actor.id) || actor.id < 1 || !['demo', 'verified'].includes(actor.source)) throw new UserError('A valid staff identity is required.', 403);
  const actorId = actor.id;
  const values = deactivate ? null : parseUser(body, !id);
  return db.transaction(async trx => {
    // Lock both tables so competing edits cannot bypass uniqueness or remove the last access manager.
    await trx.raw('LOCK TABLE user_account, user_role IN SHARE ROW EXCLUSIVE MODE');
    if (!await actorHasPermission(trx, actor, 'Manage access')) throw new UserError('Your account must be active and have Manage access.', 403);
    const existing = id ? await trx('user_account').where('user_id', id).whereNull('removed_at').first() : null;
    if (id && !existing) throw new UserError('The account could not be found.', 404);
    if (id && await trx('access_request').where({ user_id: id }).first('user_id')) throw new UserError('Review this access request before changing the account.', 409);
    const currentRoles = id ? (await trx('user_role').select('role_id').where('user_id', id)).map(row => row.role_id) : [];
    const next = deactivate ? { first_name: existing.first_name, last_name: existing.last_name, email: existing.email, account_status: 'Deactivated', roles: currentRoles } : values;
    if (actor.production && id && next.account_status === 'Active' && !await trx('account_password').where({ user_id: id }).first()) throw new UserError('This person must complete password setup before activation.', 409);
    if (deactivate && existing.account_status === 'Deactivated') throw new UserError('This account is already deactivated.', 409);
    const selected = next.roles.length ? await trx('role').whereIn('role_id', next.roles).select('role_id', 'role_name') : [];
    if (selected.length !== next.roles.length) throw new UserError('One or more selected roles no longer exist.');
    if (selected.some(role => !['Tech/Admin Staff', 'Leadership / Administrator', 'Board Member', 'Worker', 'Partner', 'Donor', 'Report Reviewer'].includes(role.role_name))) throw new UserError('Choose a supported account role.');
    if (id && !deactivate && !canAssignProjects(selected.map(role => role.role_name))) {
      const assigned = await trx('worker_project_assignment').where({ user_id: id, assignment_status: 'Active' }).first('assignment_id');
      if (assigned) throw new UserError('Remove this user’s project assignments before removing their last eligible role.', 409);
    }
    const duplicates = deactivate ? null : await trx('user_account').whereRaw('lower(btrim(email)) = lower(?)', [next.email]).modify(q => { if (id) q.whereNot('user_id', id); }).first('user_id');
    if (duplicates) throw new UserError('An account with this email already exists.', 409);
    if (id) {
      const privilegedRoles = await trx('role_permission as rp').join('permission as p', 'p.permission_id', 'rp.permission_id').where('p.permission_name', 'Manage access').select('rp.role_id');
      const privileged = new Set(privilegedRoles.map(row => row.role_id));
      const hadAccess = existing.account_status === 'Active' && currentRoles.some(role => privileged.has(role));
      const willHaveAccess = next.account_status === 'Active' && next.roles.some(role => privileged.has(role));
      if (actor.source === 'verified' && id === actorId && !willHaveAccess) throw new UserError('Your account must remain active with Manage access.', 409);
      if (actor.source === 'verified' && hadAccess && !willHaveAccess) {
        const others = await trx('user_account as u').where('u.account_status', 'Active').whereNull('u.removed_at').whereNot('u.user_id', id).whereExists(
          trx('user_role as ur').join('role_permission as rp', 'rp.role_id', 'ur.role_id').join('permission as p', 'p.permission_id', 'rp.permission_id').select(trx.raw('1')).whereRaw('ur.user_id = u.user_id').where('p.permission_name', 'Manage access')
        ).first('u.user_id');
        if (!others) throw new UserError('At least one active account must retain Manage access.', 409);
      }
    }
    const fields = { first_name: next.first_name, last_name: next.last_name, email: next.email, account_status: next.account_status };
    let userId = id;
    if (id) await trx('user_account').where('user_id', id).update(fields);
    else userId = (await trx('user_account').insert(fields).returning('user_id'))[0].user_id;
    if (actor.production && id && (next.email !== existing.email || next.account_status !== existing.account_status)) {
      await trx('account_setup_token').where({ user_id: id }).delete();
      await trx('auth_session').whereRaw("sess->>'userId' = ?", [String(id)]).delete();
      await trx('account_password').where({ user_id: id }).update({ credential_version: trx.raw('credential_version + 1'), updated_at: trx.fn.now() });
    }
    const removed = currentRoles.filter(role => !next.roles.includes(role));
    const added = next.roles.filter(role => !currentRoles.includes(role));
    if (removed.length) await trx('user_role').where('user_id', userId).whereIn('role_id', removed).delete();
    if (added.length) await trx('user_role').insert(added.map(role_id => ({ user_id: userId, role_id, assigned_by: actorId })));
    const changedFields = id ? Object.keys(fields).filter(field => existing[field] !== fields[field]) : Object.keys(fields);
    await trx('audit_log').insert({ user_id: actor.source === 'verified' ? actorId : null, entity_name: 'user_account', record_id: userId,
      action_type: deactivate ? 'Deactivated' : id ? 'Updated' : 'Created',
      change_summary: `${actor.source === 'demo' ? 'Local demo (no authenticated staff identity); ' : ''}fields: ${changedFields.join(', ') || 'none'}; role IDs added: ${added.join(', ') || 'none'}; removed: ${removed.join(', ') || 'none'}; assignment attribution user ${actorId}.` });
    return userId;
  });
}
// Remove access while keeping the account name on older records that reference it.
async function deleteUser(db, actor, id) {
  if (!actor || !Number.isSafeInteger(actor.id) || actor.id < 1 || !['demo', 'verified'].includes(actor.source)) throw new UserError('A valid staff identity is required.', 403);
  if (actor.source === 'verified' && id === actor.id) throw new UserError('You cannot delete your own account.', 409);
  return db.transaction(async trx => {
    await trx.raw('LOCK TABLE user_account, user_role, worker_project_assignment, organization_user, account_invitation IN SHARE ROW EXCLUSIVE MODE');
    if (!await actorHasPermission(trx, actor, 'Manage access')) throw new UserError('Your account must be active and have Manage access.', 403);
    const target = await trx('user_account').where('user_id', id).whereNull('removed_at').first('user_id');
    if (!target) throw new UserError('The account could not be found.', 404);
    if (await trx('access_request').where({ user_id: id }).first('user_id')) throw new UserError('Reject this access request from the Requests tab.', 409);
    if (actor.source === 'verified') {
      const others = await trx('user_account as u').where('u.account_status', 'Active').whereNull('u.removed_at').whereNot('u.user_id', id).whereExists(
        trx('user_role as ur').join('role_permission as rp', 'rp.role_id', 'ur.role_id').join('permission as p', 'p.permission_id', 'rp.permission_id').select(trx.raw('1')).whereRaw('ur.user_id = u.user_id').where('p.permission_name', 'Manage access')
      ).first('u.user_id');
      if (!others) throw new UserError('At least one active account must retain Manage access.', 409);
    }
    await trx('worker_project_assignment').where({ user_id: id, assignment_status: 'Active' }).update({ assignment_status: 'Inactive', end_date: trx.raw('GREATEST(CURRENT_DATE, assigned_date)') });
    await trx('organization_user').where({ user_id: id, membership_status: 'Active' }).update({ membership_status: 'Inactive', end_date: trx.raw('GREATEST(CURRENT_DATE, start_date)') });
    await trx('account_invitation').where({ user_id: id, invitation_status: 'Pending' }).update({ invitation_status: 'Revoked' });
    await trx('user_role').where('user_id', id).delete();
    if (actor.production) {
      await trx('account_setup_token').where({ user_id: id }).delete();
      await trx('auth_session').whereRaw("sess->>'userId' = ?", [String(id)]).delete();
      await trx('account_password').where({ user_id: id }).update({ credential_version: trx.raw('credential_version + 1'), updated_at: trx.fn.now() });
    }
    await trx('user_account').where('user_id', id).update({ account_status: 'Deactivated', auth_identifier: null, email: `removed+${id}-${randomBytes(12).toString('hex')}@deleted.invalid`, removed_at: trx.fn.now() });
    await trx('audit_log').insert({ user_id: actor.source === 'verified' ? actor.id : null,
      entity_name: 'user_account', record_id: id, action_type: 'Deleted',
      change_summary: `${actor.source === 'demo' ? 'Local demo; no authenticated staff identity; ' : ''}account removed from directory; access, roles, pending invitations, active assignments and organization memberships removed; historical name retained.` });
  });
}
module.exports = { UserError, parseUser, rolesAndUser, saveUser, deleteUser };
