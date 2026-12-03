const { createHash, randomBytes } = require('node:crypto');
const { hashPassword } = require('./admin-access');

const hashPrefix = 'field-worker:';

function eligibleWorker(db, id) {
  return db('public.user_account as account')
    .where('account.user_id', id)
    .whereNull('account.removed_at')
    .whereIn('account.account_status', ['Invited', 'Active'])
    .whereExists(db('public.user_role as access')
      .join('public.role as role', 'role.role_id', 'access.role_id')
      .whereColumn('access.user_id', 'account.user_id').where('role.role_name', 'Worker'))
    .whereNotExists(db('public.user_role as access')
      .join('public.role as role', 'role.role_id', 'access.role_id')
      .whereColumn('access.user_id', 'account.user_id').whereNot('role.role_name', 'Worker'))
    .whereNotExists(db('public.local_admin_credential as credential')
      .whereColumn('credential.user_id', 'account.user_id'))
    .select('account.user_id', 'account.email');
}

function tokenHash(token, email) {
  return hashPrefix + createHash('sha256').update(token + '\0' + email).digest('hex');
}

function workerIdFrom(token) {
  if (typeof token !== 'string') return null;
  const match = /^([1-9]\d{0,9})\.[a-f0-9]{64}$/.exec(token);
  const id = Number(match?.[1]);
  return id > 0 && id <= 2147483647 ? id : null;
}

function pendingInvitation(db, worker, token) {
  return db('public.account_invitation')
    .where({ user_id: worker.user_id, token_hash: tokenHash(token, worker.email), invitation_status: 'Pending' })
    .where('expires_at', '>', db.raw('clock_timestamp()'));
}

function canInviteWorker(db, id) {
  return eligibleWorker(db, id).first();
}

async function createWorkerInvitation(db, id, actorId) {
  return db.transaction(async trx => {
    // User Management takes a stronger table lock before editing an account.
    await trx.raw('LOCK TABLE public.user_account IN ROW EXCLUSIVE MODE');
    const worker = await eligibleWorker(trx, id).forUpdate('account').first();
    if (!worker) return null;
    const token = id + '.' + randomBytes(32).toString('hex');
    const invitations = () => trx('public.account_invitation');
    await invitations().where({ user_id: id, invitation_status: 'Pending' })
      .whereLike('token_hash', hashPrefix + '%').update({ invitation_status: 'Revoked' });
    await invitations().insert({
      user_id: id, invited_by: actorId, token_hash: tokenHash(token, worker.email),
      expires_at: trx.raw("clock_timestamp() + interval '24 hours'"),
    });
    return { token, email: worker.email };
  });
}

async function readWorkerInvitation(db, token) {
  const id = workerIdFrom(token);
  if (!id) return null;
  const worker = await eligibleWorker(db, id).first();
  if (!worker || !await pendingInvitation(db, worker, token).first('invitation_id')) return null;
  return worker;
}

async function acceptWorkerInvitation(db, token, password) {
  const id = workerIdFrom(token);
  if (!id || !await readWorkerInvitation(db, token)) return null;
  const password_hash = await hashPassword(password);
  return db.transaction(async trx => {
    // User Management takes a stronger table lock before editing an account.
    await trx.raw('LOCK TABLE public.user_account IN ROW EXCLUSIVE MODE');
    const worker = await eligibleWorker(trx, id).forUpdate('account').first();
    if (!worker) return null;
    const accepted = await pendingInvitation(trx, worker, token)
      .update({ invitation_status: 'Accepted', accepted_at: trx.fn.now() });
    if (!accepted) return null;
    await trx('public.local_admin_credential').insert({ user_id: id, password_hash });
    await trx('public.user_account').where({ user_id: id }).update({ account_status: 'Active' });
    return worker.user_id;
  });
}

module.exports = { canInviteWorker, createWorkerInvitation, readWorkerInvitation, acceptWorkerInvitation };
