const { actorHasPermission } = require('./access-control');
const { UserError } = require('./user-management');
const { canAssignProjects } = require('./project-eligibility');


// Only roles that can be assigned get the project list in their account details.
async function getUserProjects(db, userId, roleNames) {
  if (!canAssignProjects(roleNames)) return null;
  const projects = await db('project').select('project_id', 'project_name', 'project_status').orderByRaw('lower(project_name), project_id');
  const active = await db('worker_project_assignment').select('project_id').where({ user_id: userId, assignment_status: 'Active' });
  return { projects, activeIds: active.map(row => row.project_id) };
}

// Save assignment changes together and keep old assignments for history.
async function updateUserProjects(db, actor, userId, rawProjects) {
  if (!actor || !Number.isSafeInteger(actor.id) || actor.id < 1 || !['demo', 'verified'].includes(actor.source)) throw new UserError('A valid staff identity is required.', 403);
  const values = rawProjects === undefined ? [] : Array.isArray(rawProjects) ? rawProjects : [rawProjects];
  if (values.some(id => typeof id !== 'string' || !/^[1-9]\d{0,9}$/.test(id) || Number(id) > 2147483647)) throw new UserError('Choose valid projects.');
  const desired = [...new Set(values.map(Number))];
  return db.transaction(async trx => {
    await trx.raw('LOCK TABLE user_account, user_role, worker_project_assignment IN SHARE ROW EXCLUSIVE MODE');
    if (!await actorHasPermission(trx, actor, 'Manage access') || !await actorHasPermission(trx, actor, 'Manage assignments')) throw new UserError('Your account must have permission to manage users and assignments.', 403);
    if (!await trx('user_account').where('user_id', userId).whereNull('removed_at').first('user_id')) throw new UserError('The account could not be found.', 404);
    const roleNames = (await trx('user_role as ur').join('role as r', 'r.role_id', 'ur.role_id').where('ur.user_id', userId).select('r.role_name')).map(row => row.role_name);
    if (!canAssignProjects(roleNames)) throw new UserError('This account cannot be assigned to projects.', 403);
    const found = desired.length ? await trx('project').select('project_id').whereIn('project_id', desired) : [];
    if (found.length !== desired.length) throw new UserError('One or more selected projects no longer exist.');
    const current = await trx('worker_project_assignment').select('assignment_id', 'project_id').where({ user_id: userId, assignment_status: 'Active' });
    const removed = current.filter(row => !desired.includes(row.project_id));
    const currentIds = new Set(current.map(row => row.project_id));
    const added = desired.filter(id => !currentIds.has(id));
    if (removed.length) await trx('worker_project_assignment').whereIn('assignment_id', removed.map(row => row.assignment_id)).update({ assignment_status: 'Inactive', end_date: trx.raw('GREATEST(CURRENT_DATE, assigned_date)') });
    if (added.length) await trx('worker_project_assignment').insert(added.map(project_id => ({ user_id: userId, project_id })));
    if (removed.length || added.length) await trx('audit_log').insert({ user_id: actor.source === 'verified' ? actor.id : null, entity_name: 'user_account', record_id: userId, action_type: 'Updated assignments', change_summary: `${actor.source === 'demo' ? 'Local demo; no authenticated staff identity; ' : ''}projects added: ${added.join(', ') || 'none'}; removed: ${removed.map(row => row.project_id).join(', ') || 'none'}.` });
  });
}
module.exports = { canAssignProjects, getUserProjects, updateUserProjects };
