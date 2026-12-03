function assignmentsFor(db, userId) {
  return db('public.worker_project_assignment as assignment')
    .where('assignment.user_id', userId);
}

async function assignedProjects(db, user, showPast) {
  if (!db) return null;
  const account = user.userId
    ? { user_id: user.userId }
    : await db('public.user_account').where({ email: user.email }).first('user_id');
  if (!account) return [];

  const current = `assignment.assignment_status = 'Active'
    AND assignment.assigned_date <= CURRENT_DATE
    AND (assignment.end_date IS NULL OR assignment.end_date >= CURRENT_DATE)
    AND project.project_status NOT IN ('Completed', 'Cancelled')`;
  const rows = await assignmentsFor(db, account.user_id)
    .join('public.project as project', 'project.project_id', 'assignment.project_id')
    .leftJoin('public.pillar as pillar', 'pillar.pillar_id', 'project.pillar_id')
    .where('assignment.assigned_date', '<=', db.raw('CURRENT_DATE'))
    .select('project.project_id', 'project.project_name', 'project.city_or_village',
      'project.specific_location', 'project.region_or_island', 'project.country', 'pillar.pillar_name')
    .groupBy('project.project_id', 'pillar.pillar_name')
    .havingRaw(`bool_or(${current}) = ?`, [!showPast])
    .orderBy('project.project_name', 'asc')
    .orderBy('project.project_id', 'asc');

  return rows.map(project => {
    const local = project.city_or_village || project.specific_location;
    const location = [...new Set([local, project.region_or_island].filter(Boolean))].join(', ');
    return {
      id: project.project_id,
      name: project.project_name,
      pillar: project.pillar_name,
      location: location || project.country || 'Location unavailable',
    };
  });
}

module.exports = { assignmentsFor, assignedProjects };
