// Call only with an identity established by the authentication system. Reload
// permissions on every request so role and account-status changes take effect.
async function hasPermission(db, userId, permission) {
  if (!Number.isSafeInteger(userId) || userId < 1) return false;
  const user = await db('user_account as u')
    .select('u.user_id')
    .where({ 'u.user_id': userId, 'u.account_status': 'Active' })
    .whereNull('u.removed_at')
    .whereExists(db('user_role as ur')
      .join('role_permission as rp', 'rp.role_id', 'ur.role_id')
      .join('permission as p', 'p.permission_id', 'rp.permission_id')
      .select(db.raw('1'))
      .whereRaw('ur.user_id = u.user_id')
      .where('p.permission_name', permission))
    .first();
  return Boolean(user);
}
// The loopback-only demo has no authenticated database user. Its configured ID
// provides a foreign key for attribution, not the demo's authorization.
async function actorHasPermission(db, actor, permission) {
  if (actor?.source === 'demo') return Boolean(await db('user_account').where('user_id', actor.id).first('user_id'));
  return actor?.source === 'verified' && hasPermission(db, actor.id, permission);
}
module.exports = { hasPermission, actorHasPermission };
