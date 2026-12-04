const { hashPassword, normalizeEmail, validEmail } = require('./passwords');
const { hasPermission } = require('./access-control');
const roleNames = { admin: 'Tech/Admin Staff', worker: 'Worker', reviewer: 'Report Reviewer' };

// Operator-only service. No HTTP route calls these functions; srca_app has no
// write grant on account_password. Use a separately authorized provisioning role.
async function createAccount(db, { email, firstName, lastName, role, password }) {
  email = normalizeEmail(email);
  if (!validEmail(email) || !roleNames[role] || !firstName?.trim() || !lastName?.trim()
      || firstName.length > 100 || lastName.length > 100) throw new Error('Enter a valid email, name, and admin/worker/reviewer role.');
  const password_hash = await hashPassword(password);
  return db.transaction(async trx => {
    await trx.raw("SELECT pg_advisory_xact_lock(71803218)");
    if (await trx('user_account').whereRaw('lower(btrim(email)) = ?', [email]).first('user_id')) throw new Error('That email already exists. Use the explicit password reset command for existing accounts.');
    const selected = await trx('role').where('role_name', roleNames[role]).first('role_id');
    if (!selected) throw new Error('Apply the role and production auth migrations first.');
    const administrator = await trx('user_account as u').join('account_password as c', 'c.user_id', 'u.user_id')
      .join('user_role as ur', 'ur.user_id', 'u.user_id').join('role as r', 'r.role_id', 'ur.role_id')
      .where({ 'r.role_name': roleNames.admin, 'u.account_status': 'Active' }).whereNull('u.removed_at').orderBy('u.user_id').first('u.user_id');
    if (!administrator && role !== 'admin') throw new Error('Provision the first production admin before other accounts.');
    const [{ user_id }] = await trx('user_account').insert({ email, first_name: firstName.trim(), last_name: lastName.trim(), account_status: 'Active' }).returning('user_id');
    await trx('account_password').insert({ user_id, password_hash });
    await trx('user_role').insert({ user_id, role_id: selected.role_id, assigned_by: administrator?.user_id || user_id });
    await trx('audit_log').insert({ user_id: administrator?.user_id || user_id, action_type: 'Created', entity_name: 'user_account', record_id: user_id, change_summary: `Production account provisioned by an authorized database operator; role ${roleNames[role]}.` });
    return user_id;
  });
}
async function resetPassword(db, email, password) {
  email = normalizeEmail(email);
  if (!validEmail(email)) throw new Error('Enter a valid email.');
  const password_hash = await hashPassword(password);
  return db.transaction(async trx => {
    const user = await trx('user_account').whereRaw('lower(btrim(email)) = ?', [email]).whereNull('removed_at').first('user_id');
    if (!user) throw new Error('Account not found.');
    await trx('account_password').insert({ user_id: user.user_id, password_hash })
      .onConflict('user_id').merge({ password_hash, credential_version: trx.raw('account_password.credential_version + 1'), updated_at: trx.fn.now() });
    await trx('auth_session').whereRaw("sess ->> 'userId' = ?", [String(user.user_id)]).delete();
    await trx('audit_log').insert({ user_id: user.user_id, action_type: 'Updated', entity_name: 'user_account', record_id: user.user_id, change_summary: 'Production password reset by an authorized database operator; sessions revoked.' });
  });
}
async function assignProject(db, { workerEmail, projectId, actorEmail }) {
  if (!Number.isSafeInteger(projectId) || projectId < 1) throw new Error('Enter a valid project ID.');
  return db.transaction(async trx => {
    const find = email => trx('user_account').whereRaw('lower(btrim(email)) = ?', [normalizeEmail(email)]).where({ account_status: 'Active' }).whereNull('removed_at').first('user_id');
    const actor = await find(actorEmail), worker = await find(workerEmail);
    if (!actor || !await hasPermission(trx, actor.user_id, 'Manage assignments') || !worker || !await hasPermission(trx, worker.user_id, 'Submit field reports')) throw new Error('Active accounts with assignment and reporting permissions are required.');
    if (!await trx('project_form_version').where({ project_id: projectId, version_status: 'Published' }).first('form_version_id')) throw new Error('The project needs a published form before this smoke-test assignment.');
    await trx.raw('SELECT pg_advisory_xact_lock(?)', [projectId]);
    const current = await trx('worker_project_assignment').where({ user_id: worker.user_id, project_id: projectId, assignment_status: 'Active' }).first('assignment_id');
    if (current) await trx('worker_project_assignment').where('assignment_id', current.assignment_id).update({ end_date: null, assigned_date: trx.raw('CURRENT_DATE') });
    else await trx('worker_project_assignment').insert({ user_id: worker.user_id, project_id: projectId, assignment_status: 'Active', assignment_role: 'Worker' });
    await trx('audit_log').insert({ user_id: actor.user_id, action_type: 'Updated', entity_name: 'worker_project_assignment', record_id: worker.user_id, change_summary: `Assigned worker to project ${projectId} through the authorized provisioning command.` });
  });
}
module.exports = { createAccount, resetPassword, assignProject, roleNames };
