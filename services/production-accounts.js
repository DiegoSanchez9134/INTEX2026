const { randomBytes, createHash } = require('node:crypto');
const { hashPassword, verifyPassword, normalizeEmail, validEmail, validPassword } = require('./passwords');
const { hasPermission } = require('./access-control');
const { UserError } = require('./user-management');
const supportedRoles = ['Tech/Admin Staff', 'Leadership / Administrator', 'Board Member', 'Worker', 'Partner', 'Donor', 'Report Reviewer'];
const digest = token => createHash('sha256').update(token).digest('hex');
const validToken = token => typeof token === 'string' && /^[a-f0-9]{64}$/.test(token);

async function updateProfile(db, userId, { email, currentPassword, newPassword }) {
  if (newPassword && !validPassword(newPassword)) throw new UserError('Use a unique password between 15 and 128 characters.', 422);
  return db.transaction(async trx => {
    const account = await trx('user_account').where({ user_id: userId, account_status: 'Active' }).whereNull('removed_at').forUpdate().first();
    const credential = account && await trx('account_password').where({ user_id: userId }).forUpdate().first();
    if (!await verifyPassword(currentPassword, credential?.password_hash)) throw new UserError('Your current password is incorrect.', 403);
    const nextEmail = email === undefined ? account.email : normalizeEmail(email);
    if (!validEmail(nextEmail)) throw new UserError('Enter a valid email address.', 422);
    await trx('user_account').where({ user_id: userId }).update({ email: nextEmail });
    // Both identity changes revoke all sessions, including this browser's session.
    if (nextEmail !== account.email || newPassword) {
      await trx('account_password').where({ user_id: userId }).update({
        ...(newPassword ? { password_hash: await hashPassword(newPassword) } : {}),
        credential_version: trx.raw('credential_version + 1'), updated_at: trx.fn.now()
      });
      await trx('auth_session').whereRaw("sess->>'userId' = ?", [String(userId)]).delete();
      await trx('account_setup_token').where({ user_id: userId }).whereNull('used_at').delete();
      await trx('audit_log').insert({ user_id: userId, entity_name: 'user_account', record_id: userId, action_type: 'Updated', change_summary: 'Account settings changed; sessions revoked.' });
    }
  });
}

async function requireManager(trx, actorId) {
  if (!await hasPermission(trx, actorId, 'Manage access')) throw new UserError('Manage access permission is required.', 403);
}
async function createSetupInvitation(db, userId, actorId) {
  return db.transaction(async trx => {
    await requireManager(trx, actorId);
    const account = await trx('user_account').where({ user_id: userId }).whereNull('removed_at').whereIn('account_status', ['Invited', 'Active']).forUpdate().first();
    if (!account || await trx('account_password').where({ user_id: userId }).first() || await trx('access_request').where({ user_id: userId }).first()) return null;
    if (!await trx('user_role').where({ user_id: userId }).first()) return null;
    const token = randomBytes(32).toString('hex');
    await trx('account_setup_token').where({ user_id: userId }).delete();
    await trx('account_setup_token').insert({ user_id: userId, token_hash: digest(token), email: account.email, created_by: actorId, expires_at: trx.raw("CURRENT_TIMESTAMP + interval '24 hours'") });
    await trx('audit_log').insert({ user_id: actorId, entity_name: 'user_account', record_id: userId, action_type: 'Invited', change_summary: 'Single-use password setup link issued; email delivery is not configured.' });
    return { token, email: account.email };
  });
}
function pendingSetup(db, token) {
  return db('account_setup_token as t').join('user_account as u', 'u.user_id', 't.user_id')
    .where({ 't.token_hash': digest(token) }).whereNull('t.used_at').where('t.expires_at', '>', db.fn.now())
    .whereRaw('t.email = u.email').whereNull('u.removed_at').whereIn('u.account_status', ['Invited', 'Active'])
    .whereNotExists(db('account_password as p').whereColumn('p.user_id', 'u.user_id'))
    .whereNotExists(db('access_request as a').whereColumn('a.user_id', 'u.user_id'))
    .whereExists(db('user_role as r').whereColumn('r.user_id', 'u.user_id'));
}
async function readSetupInvitation(db, token) {
  return validToken(token) ? pendingSetup(db, token).first('u.user_id', 'u.email') : null;
}
async function acceptSetupInvitation(db, token, password) {
  if (!validToken(token) || !validPassword(password)) return null;
  // Hash outside the transaction; recheck expiration and eligibility under lock.
  const password_hash = await hashPassword(password);
  return db.transaction(async trx => {
    const row = await pendingSetup(trx, token).forUpdate('u', 't').first('u.user_id');
    if (!row) return null;
    const updated = await trx('account_setup_token').where({ token_hash: digest(token) }).whereNull('used_at').where('expires_at', '>', trx.fn.now()).update({ used_at: trx.fn.now() });
    if (!updated) return null;
    await trx('account_password').insert({ user_id: row.user_id, password_hash });
    await trx('user_account').where({ user_id: row.user_id }).update({ account_status: 'Active' });
    await trx('audit_log').insert({ user_id: row.user_id, entity_name: 'user_account', record_id: row.user_id, action_type: 'Activated', change_summary: 'Initial production password set through single-use invitation.' });
    return row.user_id;
  });
}

async function createAccessRequest(db, { first_name, last_name, email, requested_role }) {
  await db.transaction(async trx => {
    // Keep existing accounts and requests intact, including legacy email casing.
    if (await trx('user_account').whereRaw('lower(btrim(email)) = ?', [email]).first('user_id')) return;
    const [account] = await trx('user_account').insert({ first_name, last_name, email, account_status: 'Invited' })
      .onConflict().ignore().returning('user_id');
    if (account) await trx('access_request').insert({ user_id: account.user_id, requested_role });
  });
}

async function reviewAccessRequest(db, userId, actorId, roleId, approve) {
  return db.transaction(async trx => {
    await trx.raw('LOCK TABLE user_account, user_role IN SHARE ROW EXCLUSIVE MODE');
    await requireManager(trx, actorId);
    const account = await trx('user_account').where({ user_id: userId, account_status: 'Invited' }).whereNull('removed_at').forUpdate().first();
    const request = await trx('access_request').where({ user_id: userId }).forUpdate().first();
    if (!account || !request) return false;
    if (approve) {
      const role = await trx('role').where({ role_id: roleId }).whereIn('role_name', supportedRoles).first();
      if (!role) throw new UserError('Choose a supported role.');
      await trx('user_role').insert({ user_id: userId, role_id: roleId, assigned_by: actorId }).onConflict(['user_id', 'role_id']).ignore();
      // A local request password is never promoted into production credentials.
      await trx('user_account').where({ user_id: userId }).update({ account_status: await trx('account_password').where({ user_id: userId }).first() ? 'Active' : 'Invited' });
    } else {
      await trx('user_role').where({ user_id: userId }).delete();
      await trx('user_account').where({ user_id: userId }).update({ account_status: 'Deactivated' });
      await trx('account_setup_token').where({ user_id: userId }).delete();
      await trx('auth_session').whereRaw("sess->>'userId' = ?", [String(userId)]).delete();
    }
    await trx('access_request').where({ user_id: userId }).delete();
    await trx('audit_log').insert({ user_id: actorId, entity_name: 'user_account', record_id: userId, action_type: approve ? 'Approved' : 'Rejected', change_summary: approve ? 'Access request approved; production password setup required if no credential exists.' : 'Access request rejected; account deactivated.' });
    return true;
  });
}
module.exports = { updateProfile, createSetupInvitation, readSetupInvitation, acceptSetupInvitation, createAccessRequest, reviewAccessRequest };
