const { STATUSES } = require('./user-directory');
const { hasPermission } = require('./access-control');

class UserError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}
function parseUser(body, creating = false) {
  const value = key => typeof body[key] === 'string' ? body[key].trim() : '';
  const first_name = value('first_name');
  const last_name = value('last_name');
  const email = value('email').toLowerCase();
  const account_status = creating ? 'Invited' : value('account_status');
  const roleInput = body.roles === undefined ? [] : Array.isArray(body.roles) ? body.roles : [body.roles];
  if (roleInput.some(id => typeof id !== 'string' || !/^[1-9]\d{0,9}$/.test(id) || Number(id) > 2147483647)) throw new UserError('Choose valid roles.');
  const roles = [...new Set(roleInput.map(Number))];
  if (!first_name || first_name.length > 100 || !last_name || last_name.length > 100) throw new UserError('Enter a first and last name of at most 100 characters each.');
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new UserError('Enter a valid email address.');
  if (!STATUSES.includes(account_status)) throw new UserError('Choose a valid account status.');
  return { first_name, last_name, email, account_status, roles };
}
async function rolesAndUser(db, id) {
  const roles = await db('role').select('role_id', 'role_name').orderBy('role_name');
  if (!id) return { roles, user: null };
  const user = await db('user_account').select('user_id', 'first_name', 'last_name', 'email', 'account_status', 'created_at', 'last_login_at').where('user_id', id).first();
  if (!user) throw new UserError('The account could not be found.', 404);
  user.roles = (await db('user_role').select('role_id').where('user_id', id)).map(row => row.role_id);
  return { roles, user };
}
async function saveUser(db, actor, id, body, deactivate = false) {
  if (!actor || !Number.isSafeInteger(actor.id) || actor.id < 1 || !['demo', 'verified'].includes(actor.source)) throw new UserError('A valid staff identity is required.', 403);
  const actorId = actor.id;
  const values = deactivate ? null : parseUser(body, !id);
  return db.transaction(async trx => {
    // Lock both tables so competing edits cannot bypass uniqueness or remove the last access manager.
    await trx.raw('LOCK TABLE user_account, user_role IN SHARE ROW EXCLUSIVE MODE');
    if (!await hasPermission(trx, actorId, 'Manage access')) throw new UserError('Your account must be active and have Manage access.', 403);
    const existing = id ? await trx('user_account').where('user_id', id).first() : null;
    if (id && !existing) throw new UserError('The account could not be found.', 404);
    const currentRoles = id ? (await trx('user_role').select('role_id').where('user_id', id)).map(row => row.role_id) : [];
    const next = deactivate ? { first_name: existing.first_name, last_name: existing.last_name, email: existing.email, account_status: 'Deactivated', roles: currentRoles } : values;
    if (deactivate && existing.account_status === 'Deactivated') throw new UserError('This account is already deactivated.', 409);
    const selected = next.roles.length ? await trx('role').whereIn('role_id', next.roles).select('role_id') : [];
    if (selected.length !== next.roles.length) throw new UserError('One or more selected roles no longer exist.');
    const duplicates = deactivate ? null : await trx('user_account').whereRaw('lower(btrim(email)) = lower(?)', [next.email]).modify(q => { if (id) q.whereNot('user_id', id); }).first('user_id');
    if (duplicates) throw new UserError('An account with this email already exists.', 409);
    if (id) {
      const privilegedRoles = await trx('role_permission as rp').join('permission as p', 'p.permission_id', 'rp.permission_id').where('p.permission_name', 'Manage access').select('rp.role_id');
      const privileged = new Set(privilegedRoles.map(row => row.role_id));
      const hadAccess = existing.account_status === 'Active' && currentRoles.some(role => privileged.has(role));
      const willHaveAccess = next.account_status === 'Active' && next.roles.some(role => privileged.has(role));
      if (id === actorId && !willHaveAccess) throw new UserError('Your account must remain active with Manage access.', 409);
      if (hadAccess && !willHaveAccess) {
        const others = await trx('user_account as u').where('u.account_status', 'Active').whereNot('u.user_id', id).whereExists(
          trx('user_role as ur').join('role_permission as rp', 'rp.role_id', 'ur.role_id').join('permission as p', 'p.permission_id', 'rp.permission_id').select(trx.raw('1')).whereRaw('ur.user_id = u.user_id').where('p.permission_name', 'Manage access')
        ).first('u.user_id');
        if (!others) throw new UserError('At least one active account must retain Manage access.', 409);
      }
    }
    const fields = { first_name: next.first_name, last_name: next.last_name, email: next.email, account_status: next.account_status };
    let userId = id;
    if (id) await trx('user_account').where('user_id', id).update(fields);
    else userId = (await trx('user_account').insert(fields).returning('user_id'))[0].user_id;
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
module.exports = { UserError, parseUser, rolesAndUser, saveUser };
