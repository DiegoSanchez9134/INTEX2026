function assignmentsFor(db, userId) {
  return db('public.worker_project_assignment as assignment')
    .where('assignment.user_id', userId);
}

// Split a worker’s projects into current and past assignments for the field home page.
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
  const tech = user.roles?.some(role => ['Tech/Admin Staff', 'Leadership / Administrator'].includes(role));
  let query = tech ? db('public.project as project') : assignmentsFor(db, account.user_id)
    .join('public.project as project', 'project.project_id', 'assignment.project_id')
    .where('assignment.assigned_date', '<=', db.raw('CURRENT_DATE'));
  query = query.leftJoin('public.pillar as pillar', 'pillar.pillar_id', 'project.pillar_id')
    .select('project.project_id', 'project.project_name', 'project.city_or_village',
      'project.specific_location', 'project.region_or_island', 'project.country', 'pillar.pillar_name',
      'project.description', 'project.project_status', 'project.target_beneficiaries')
    .groupBy('project.project_id', 'pillar.pillar_name');
  if (tech) {
    if (showPast) query.whereIn('project.project_status', ['Completed', 'Cancelled']);
    else query.whereNotIn('project.project_status', ['Completed', 'Cancelled']);
  } else query.havingRaw(`bool_or(${current}) = ?`, [!showPast]);
  const rows = await query.orderBy('project.project_name', 'asc')
    .orderBy('project.project_id', 'asc');

  // Use the latest approved general report for each project’s summary.
  const latest = rows.length ? await db('field_report as report')
    .join('field_report_detail as detail', 'detail.report_id', 'report.report_id')
    .where('detail.report_type', 'general')
    .distinctOn('report.project_id')
    .select('report.project_id', 'report.beneficiary_count', 'report.submitted_at')
    .whereIn('report.project_id', rows.map(row => row.project_id))
    .where('report.report_status', 'Approved').whereNotNull('report.submitted_at')
    .orderBy('report.project_id').orderBy('report.submitted_at', 'desc').orderBy('report.report_id', 'desc') : [];
  const latestByProject = new Map(latest.map(report => [String(report.project_id), report]));
  return rows.map(project => {
    const local = project.city_or_village || project.specific_location;
    const location = [...new Set([local, project.region_or_island].filter(Boolean))].join(', ');
    const report = latestByProject.get(String(project.project_id));
    return {
      id: project.project_id,
      name: project.project_name,
      pillar: project.pillar_name,
      location: location || project.country || 'Location unavailable',
      description: project.description || '', status: project.project_status,
      target: project.target_beneficiaries, latestPeople: report?.beneficiary_count ?? null,
      latestDate: report?.submitted_at ?? null,
    };
  });
}

module.exports = { assignmentsFor, assignedProjects };
