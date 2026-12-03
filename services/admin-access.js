const { randomBytes, scrypt, timingSafeEqual } = require('node:crypto');
const { promisify } = require('node:util');

const deriveKey = promisify(scrypt);
const adminRole = 'Leadership / Administrator';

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

function validPassword(password) {
  return typeof password === 'string' && password.length <= 128;
}

async function authenticateAccount(db, email, password, fieldWorker = false) {
  if (typeof email !== 'string' || email.length > 254 || !validPassword(password)) return null;
  const row = await approvedAccounts(db, fieldWorker ? 'Worker' : adminRole).where('account.email', email.trim().toLowerCase())
    .first('account.user_id', 'credential.password_hash');
  const [salt, savedKey] = row?.password_hash.split(':') ?? ['0'.repeat(32), '0'.repeat(128)];
  const key = await deriveKey(password, salt, 64);
  return timingSafeEqual(key, Buffer.from(savedKey, 'hex')) ? row?.user_id : null;
}

function parseRequest(body = {}) {
  const text = key => typeof body[key] === 'string' ? body[key].trim() : '';
  const first_name = text('first_name');
  const last_name = text('last_name');
  const email = text('email').toLowerCase();
  const { password } = body;
  if (!first_name || !last_name || first_name.length > 120 || last_name.length > 120
      || [first_name, last_name, email].some(value => value.includes('\0'))
      || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
      || !validPassword(password) || password.length < 12) return null;
  return { first_name, last_name, email, password };
}

async function requestAdmin(db, { password, ...account }) {
  const salt = randomBytes(16).toString('hex');
  const key = await deriveKey(password, salt, 64);
  await db.transaction(async trx => {
    const [user] = await trx('public.user_account').insert({ ...account, account_status: 'Invited' })
      .onConflict('email').ignore().returning('user_id');
    if (user) await trx('public.local_admin_credential').insert({
      user_id: user.user_id, password_hash: salt + ':' + key.toString('hex'),
    });
  });
}

function pendingRequests(db) {
  return db('public.user_account as account')
    .join('public.local_admin_credential as credential', 'credential.user_id', 'account.user_id')
    .where('account.account_status', 'Invited')
    .orderBy('account.created_at')
    .select('account.user_id', 'account.first_name', 'account.last_name', 'account.email');
}

async function approveAdmin(db, id, actor, bootstrap) {
  return db.transaction(async trx => {
    let actorId = actor.userId;
    if (bootstrap) {
      await trx('public.user_account').insert({
        first_name: actor.firstName, last_name: actor.lastName, email: actor.email, account_status: 'Active',
      }).onConflict('email').ignore();
      const account = await trx('public.user_account').where({ email: actor.email }).first('user_id');
      actorId = account.user_id;
    } else if (!await sessionAccount(trx, actorId)) {
      return false;
    }

    const [user] = await trx('public.user_account').where({ user_id: id, account_status: 'Invited' })
      .whereIn('user_id', trx('public.local_admin_credential').select('user_id'))
      .update({ account_status: 'Active' }).returning('user_id');
    if (!user) return false;

    const { role_id } = await trx('public.role').where({ role_name: adminRole }).first('role_id');
    await trx('public.user_role').insert({ user_id: id, role_id, assigned_by: actorId })
      .onConflict(['user_id', 'role_id']).ignore();
    return true;
  });
}

module.exports = { localAdminDatabase, sessionAccount, authenticateAccount, parseRequest, requestAdmin, pendingRequests, approveAdmin };
