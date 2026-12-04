const { displayPillarName } = require('./pillar-labels');
const { resolveProjectCoordinates } = require('./solomon-coordinates');

function normalizeProjectStatus(value) {
  const status = String(value || '').trim().toLowerCase();
  if (status.includes('complete') || status === 'closed') return 'Completed';
  if (status.includes('plan') || status === 'draft') return 'Planning';
  if (status === 'active' || status === 'in progress') return 'In progress';
  if (status === 'on hold') return 'On hold';
  if (status === 'cancelled' || status === 'canceled') return 'Cancelled';
  return status || 'Planning';
}

function formatDate(value) {
  if (!value) return 'No approved reports';
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? 'No approved reports'
    : date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
}

async function getWorkspacePillars(db) {
  if (!db) throw new Error('Database is not configured.');
  const query = db('pillar as pil')
    .select({ name: 'pil.pillar_name' })
    .where('pil.is_active', true)
    .orderBy('pil.pillar_id');
  const rows = await query;
  return rows.map(row => displayPillarName(row.name));
}

// Bring the project cards, budgets, assignments and latest approved reports together.
async function getWorkspaceProjects(db, currencyCode = process.env.WORKSPACE_CURRENCY_CODE || 'SBD') {
  if (!db) throw new Error('Database is not configured.');

  const projectQuery = db('project as p')
    .leftJoin('pillar as pil', 'pil.pillar_id', 'p.pillar_id')
    .select({
      id: 'p.project_id',
      pillarId: 'p.pillar_id',
      name: 'p.project_name',
      category: 'p.project_type',
      pillar: 'pil.pillar_name',
      status: 'p.project_status',
      description: 'p.description',
      mission: 'p.mission',
      nextStep: 'p.next_step',
      country: 'p.country',
      province: 'p.region_or_island',
      village: 'p.city_or_village',
      specificLocation: 'p.specific_location',
      latitude: 'p.latitude',
      longitude: 'p.longitude',
      targetBeneficiaries: 'p.target_beneficiaries',
      updatedAt: 'p.updated_at',
    })
    .orderBy('p.updated_at', 'desc');

  const projectRows = (await projectQuery).map(row => ({
    ...row,
    pillar: displayPillarName(row.pillar || row.category),
  }));

  if (!projectRows.length) return [];
  const projectIds = projectRows.map(project => project.id);
  // Load the related totals together, then group them by project below.
  const [budgetRows, draftBudgetRows, expenseRows, fieldExpenseRows, assignmentRows, reportRows] = await Promise.all([
    db('project_budget')
      .select('project_id')
      .sum({ amount: 'approved_amount' })
      .whereIn('project_id', projectIds)
      .where('budget_status', 'Approved')
      .groupBy('project_id'),
    db('project_budget')
      .select('project_id')
      .sum({ amount: 'approved_amount' })
      .whereIn('project_id', projectIds)
      .where('budget_status', 'Draft')
      .groupBy('project_id'),
    db('expense')
      .select('project_id')
      .sum({ amount: 'amount' })
      .whereIn('project_id', projectIds)
      .where('approval_status', 'Approved')
      .whereRaw('UPPER(currency_code) = ?', [String(currencyCode).toUpperCase()])
      .groupBy('project_id'),
    db('field_report_expense as item')
      .join('field_report as report', 'report.report_id', 'item.report_id')
      .join('field_report_detail as detail', 'detail.report_id', 'report.report_id')
      .select('report.project_id').sum({ amount: 'item.amount' })
      .whereIn('report.project_id', projectIds).where('report.report_status', 'Approved')
      .whereRaw('UPPER(detail.expense_currency) = ?', [String(currencyCode).toUpperCase()])
      .groupBy('report.project_id'),
    db('worker_project_assignment as assignment')
      .join('user_account as account', 'account.user_id', 'assignment.user_id')
      .select({ projectId: 'assignment.project_id', userId: 'account.user_id' })
      .select(db.raw("TRIM(CONCAT(account.first_name, ' ', account.last_name)) AS name"))
      .whereIn('assignment.project_id', projectIds)
      .where('assignment.assignment_status', 'Active')
      .whereNull('assignment.end_date')
      .orderBy('account.last_name')
      .orderBy('account.first_name'),
    db('field_report as report')
      .join('field_report_detail as detail', 'detail.report_id', 'report.report_id')
      .where('detail.report_type', 'general')
      .leftJoin('user_account as account', 'account.user_id', 'report.user_id')
      .select({
        projectId: 'report.project_id',
        reportId: 'report.report_id',
        submittedAt: 'report.submitted_at',
        beneficiaryCount: 'report.beneficiary_count',
      })
      .select(db.raw("TRIM(CONCAT(account.first_name, ' ', account.last_name)) AS submitted_by"))
      .whereIn('report.project_id', projectIds)
      .where('report.report_status', 'Approved')
      .whereNotNull('report.submitted_at')
      .orderBy('report.submitted_at', 'desc')
      .orderBy('report.report_id', 'desc'),
  ]);

  const budgetsByProject = new Map(budgetRows.map(row => [String(row.project_id), Number(row.amount || 0)]));
  const draftBudgetsByProject = new Map(draftBudgetRows.map(row => [String(row.project_id), Number(row.amount || 0)]));
  const expensesByProject = new Map(expenseRows.map(row => [String(row.project_id), Number(row.amount || 0)]));
  for (const row of fieldExpenseRows) { const key = String(row.project_id); expensesByProject.set(key, (expensesByProject.get(key) || 0) + Number(row.amount || 0)); }
  const employeesByProject = new Map();
  for (const assignment of assignmentRows) {
    const key = String(assignment.projectId);
    if (!employeesByProject.has(key)) employeesByProject.set(key, []);
    const names = employeesByProject.get(key);
    if (assignment.name && !names.includes(assignment.name)) names.push(assignment.name);
  }
  const latestReportByProject = new Map();
  for (const report of reportRows) {
    const key = String(report.projectId);
    if (!latestReportByProject.has(key)) latestReportByProject.set(key, report);
  }

  return projectRows.map(project => {
    const key = String(project.id);
    const latestReport = latestReportByProject.get(key);
    const locationParts = [project.specificLocation, project.village, project.province, project.country].filter(Boolean);
    const location = locationParts.join(', ') || 'Location not provided';
    const coordinates = resolveProjectCoordinates({ ...project, location });
    return {
      ...project,
      id: key,
      latitude: coordinates.latitude,
      longitude: coordinates.longitude,
      coordinateSource: coordinates.coordinateSource,
      coordinateReference: coordinates.coordinateSource === 'settlement-reference' || coordinates.coordinateSource === 'province-reference' ? coordinates.label : null,
      category: project.category || project.pillar || '',
      status: normalizeProjectStatus(project.status),
      province: project.province || project.country || project.village || '',
      location,
      budget: budgetsByProject.get(key) || 0,
      draftBudget: draftBudgetsByProject.get(key) || 0,
      spent: expensesByProject.get(key) || 0,
      peopleHelped: Number(latestReport?.beneficiaryCount || 0),
      lastSubmitted: formatDate(latestReport?.submittedAt),
      submittedBy: latestReport?.submitted_by || '—',
      reportId: latestReport?.reportId || null,
      employees: employeesByProject.get(key) || [],
    };
  });
}

async function getWorkspaceReport(db, reportId) {
  const report = await db('field_report as r')
    .join('project as p', 'p.project_id', 'r.project_id')
    .join('user_account as u', 'u.user_id', 'r.user_id')
    .select({ id: 'r.report_id', projectId: 'r.project_id', project: 'p.project_name', worker: db.raw("TRIM(CONCAT(u.first_name, ' ', u.last_name))"), status: 'r.report_status', beneficiaries: 'r.beneficiary_count', submittedAt: 'r.submitted_at' })
    .where({ 'r.report_id': reportId, 'r.report_status': 'Approved' })
    .whereNotNull('r.submitted_at')
    .first();
  if (!report) return null;
  const [answers, reviews] = await Promise.all([
    db('report_answer as a')
      .join('project_form_question as fq', 'fq.form_question_id', 'a.form_question_id')
      .join('question_library as q', 'q.question_id', 'fq.question_id')
      .select({ question: 'q.question_text', answer: 'a.answer_value', order: 'fq.display_order' })
      .where('a.report_id', reportId).orderBy('fq.display_order'),
    db('review').select('review_status', 'review_notes', 'review_date').where('report_id', reportId).orderBy('review_date', 'desc').orderBy('review_id', 'desc')
  ]);
  return { ...report, answers, reviews };
}

module.exports = { getWorkspacePillars, getWorkspaceProjects, getWorkspaceReport, normalizeProjectStatus };
