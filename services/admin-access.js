const { randomBytes, scrypt, timingSafeEqual } = require('node:crypto');
const { promisify } = require('node:util');

const deriveKey = promisify(scrypt);
const adminRole = 'Leadership / Administrator';
const REQUEST_ROLES = Object.freeze(['Tech/Admin Staff', 'Board Member', 'Worker', 'Partner', 'Donor']);

function localAdminDatabase(app) {
  return app.locals.localDatabase ? app.locals.db : null;
}

function approvedAccounts(db, roleName) {
  return db('public.user_account as account')
    .join('public.local_admin_credential as credential', 'credential.user_id', 'account.user_id')
    .join('public.user_role as access', 'access.user_id', 'account.user_id')
    .join('public.role as role', 'role.role_id', 'access.role_id')
    .where({ 'account.account_status': 'Active', 'role.role_name': roleName });
}

function sessionAccount(db, id, fieldWorker = false) {
  return approvedAccounts(db, fieldWorker ? 'Worker' : adminRole).where('account.user_id', id)
    .first('account.user_id', 'account.first_name', 'account.last_name', 'account.email');
}

// Reload the active account and its roles for every request.
async function accountIdentity(db, id, { production = false } = {}) {
  const user = await db('public.user_account as account')
    .join(production ? 'public.account_password as credential' : 'public.local_admin_credential as credential', 'credential.user_id', 'account.user_id')
    .where({ 'account.user_id': id, 'account.account_status': 'Active' }).whereNull('account.removed_at')
    .first('account.user_id', 'account.first_name', 'account.last_name', 'account.email', ...(production ? ['credential.credential_version'] : []));
  if (!user) return null;
  user.roles = (await db('public.user_role as access').join('public.role as role', 'role.role_id', 'access.role_id')
    .where('access.user_id', id).select('role.role_name')).map(row => row.role_name);
  user.permissions = (await db('public.user_role as access')
    .join('public.role_permission as rp', 'rp.role_id', 'access.role_id')
    .join('public.permission as p', 'p.permission_id', 'rp.permission_id')
    .where('access.user_id', id).distinct('p.permission_name')).map(row => row.permission_name);
  return user;
}

// Passwords are hashed before they are stored, and checked when someone signs in.
function validPassword(password) {
  return typeof password === 'string' && password.length <= 128;
}

async function hashPassword(password) {
  const salt = randomBytes(16).toString('hex');
  const key = await deriveKey(password, salt, 64);
  return salt + ':' + key.toString('hex');
}

async function authenticateAccount(db, email, password, fieldWorker = false) {
  if (typeof email !== 'string' || email.length > 254 || !validPassword(password)) return null;
  const row = await approvedAccounts(db, fieldWorker ? 'Worker' : adminRole).where('account.email', email.trim().toLowerCase())
    .first('account.user_id', 'credential.password_hash');
  const [salt, savedKey] = row?.password_hash.split(':') ?? ['0'.repeat(32), '0'.repeat(128)];
  const key = await deriveKey(password, salt, 64);
  return timingSafeEqual(key, Buffer.from(savedKey, 'hex')) ? row?.user_id : null;
}

async function authenticateAnyAccount(db, email, password) {
  if (typeof email !== 'string' || email.length > 254 || !validPassword(password)) return null;
  const row = await db('public.user_account as account')
    .join('public.local_admin_credential as credential', 'credential.user_id', 'account.user_id')
    .where('account.account_status', 'Active').whereNull('account.removed_at')
    .whereRaw('lower(account.email) = ?', [email.trim().toLowerCase()])
    .first('account.user_id', 'credential.password_hash');
  const [salt, savedKey] = row?.password_hash.split(':') ?? ['0'.repeat(32), '0'.repeat(128)];
  const key = await deriveKey(password, salt, 64);
  return timingSafeEqual(key, Buffer.from(savedKey, 'hex')) ? row?.user_id : null;
}

// Account changes need the current password before email or password can be updated.
async function updateAccountSettings(db, userId, { email, currentPassword, newPassword }) {
  const nextEmail = typeof email === 'string' ? email.trim().toLowerCase() : '';
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(nextEmail) || nextEmail.length > 254
      || typeof currentPassword !== 'string' || !validPassword(currentPassword)
      || (newPassword && (!validPassword(newPassword) || newPassword.length < 12))) {
    const error = new Error('Enter a valid email and your current password. A new password must be at least 12 characters.');
    error.status = 422;
    throw error;
  }

  return db.transaction(async trx => {
    const account = await trx('public.user_account').where({ user_id: userId }).whereNull('removed_at').first('user_id', 'email');
    const credential = await trx('public.local_admin_credential').where({ user_id: userId }).first('password_hash');
    if (!account || !credential) {
      const error = new Error('Account settings are unavailable for this sign-in.');
      error.status = 403;
      throw error;
    }
    const [salt, savedKey] = credential.password_hash.split(':');
    const key = await deriveKey(currentPassword, salt, 64);
    if (!timingSafeEqual(key, Buffer.from(savedKey, 'hex'))) {
      const error = new Error('Your current password is incorrect.');
      error.status = 403;
      throw error;
    }
    const duplicate = await trx('public.user_account').whereRaw('lower(email) = ?', [nextEmail]).whereNot({ user_id: userId }).whereNull('removed_at').first('user_id');
    if (duplicate) {
      const error = new Error('That email address is already in use.');
      error.status = 409;
      throw error;
    }
    await trx('public.user_account').where({ user_id: userId }).update({ email: nextEmail });
    if (newPassword) {
      const password_hash = await hashPassword(newPassword);
      await trx('public.local_admin_credential').where({ user_id: userId }).update({ password_hash });
    }
    return nextEmail;
  });
}

// Access requests stay separate from approved accounts until an admin reviews them.
function parseRequest(body = {}) {
  const text = key => typeof body[key] === 'string' ? body[key].trim() : '';
  const first_name = text('first_name');
  const last_name = text('last_name');
  const email = text('email').toLowerCase();
  const { password } = body;
  const requested_role = text('requested_role');
  if (!first_name || !last_name || first_name.length > 120 || last_name.length > 120
      || [first_name, last_name, email].some(value => value.includes('\0'))
      || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
      || !validPassword(password) || password.length < 12 || !REQUEST_ROLES.includes(requested_role)) return null;
  return { first_name, last_name, email, password, requested_role };
}

async function requestAdmin(db, { password, requested_role, ...account }) {
  const password_hash = await hashPassword(password);
  await db.transaction(async trx => {
    await trx.raw("SET LOCAL lock_timeout = '3s'");
    const [user] = await trx('public.user_account').insert({ ...account, account_status: 'Invited' })
      .onConflict().ignore().returning('user_id');
    if (user) {
      await trx('public.local_admin_credential').insert({ user_id: user.user_id, password_hash });
      await trx('public.access_request').insert({ user_id: user.user_id, requested_role });
    }
  });
}

function pendingRequests(db) {
  return db('public.user_account as account')
    .join('public.access_request as request', 'request.user_id', 'account.user_id')
    .join('public.local_admin_credential as credential', 'credential.user_id', 'account.user_id')
    .where('account.account_status', 'Invited')
    .orderBy('account.created_at')
    .select('account.user_id', 'account.first_name', 'account.last_name', 'account.email', 'request.requested_role', 'request.requested_at');
}

// Approval assigns the selected role and makes the account available to sign in.
async function approveAdmin(db, id, actor, bootstrap, roleId) {
  return db.transaction(async trx => {
    let actorId = actor.userId;
    if (bootstrap) {
      await trx('public.user_account').insert({
        first_name: actor.firstName, last_name: actor.lastName, email: actor.email, account_status: 'Active',
      }).onConflict().ignore();
      const account = await trx('public.user_account').where({ email: actor.email }).first('user_id');
      actorId = account.user_id;
    } else if (!await require('./access-control').hasPermission(trx, actorId, 'Manage access')) {
      return false;
    }

    const role = roleId
      ? await trx('public.role').where('role_id', roleId).whereIn('role_name', ['Tech/Admin Staff', 'Leadership / Administrator', 'Board Member', 'Worker', 'Partner', 'Donor']).first('role_id')
      : await trx('public.role').where({ role_name: adminRole }).first('role_id');
    if (!role) return false;

    const request = await trx('public.access_request').where({ user_id: id }).forUpdate().first('user_id');
    if (!request) return false;
    const [user] = await trx('public.user_account').where({ user_id: id, account_status: 'Invited' })
      .whereIn('user_id', trx('public.local_admin_credential').select('user_id'))
      .update({ account_status: 'Active' }).returning('user_id');
    if (!user) return false;

    await trx('public.user_role').insert({ user_id: id, role_id: role.role_id, assigned_by: actorId })
      .onConflict(['user_id', 'role_id']).ignore();
    await trx('public.access_request').where({ user_id: id }).delete();
    return true;
  });
}

function approvedAdminRequests(db) {
  return approvedAccounts(db, adminRole)
    .select('account.user_id', 'account.first_name', 'account.last_name', 'account.email')
    .orderBy('access.assigned_at', 'desc');
}

module.exports = {
  localAdminDatabase, sessionAccount, accountIdentity, authenticateAccount, authenticateAnyAccount, updateAccountSettings, parseRequest, requestAdmin, pendingRequests,
  approveAdmin, approvedAdminRequests, hashPassword, REQUEST_ROLES,
};
