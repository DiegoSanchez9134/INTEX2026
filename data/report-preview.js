// Fictional reports keep the review pages usable when there is no database.
const reports = [
  { id: 'demo-901', projectId: 'water-access', project: 'Community Water Access', worker: 'Mele Talo', date: 'Nov 18, 2026', beneficiaries: 126, status: 'Submitted', answers: [{ question: 'What work was completed?', answer: 'The second rainwater tank platform was finished and the water point was reopened.' }, { question: 'What happens next?', answer: 'Complete water quality training with the maintenance group.' }] },
  { id: 'demo-902', projectId: 'learning-centre', project: 'Village Learning Centre', worker: 'Peter Sisi', date: 'Nov 12, 2026', beneficiaries: 84, status: 'Submitted', answers: [{ question: 'What work was completed?', answer: 'The weekly learning sessions continued, with new reading materials shared.' }, { question: 'What happens next?', answer: 'Confirm material costs with the community committee.' }] },
  { id: 'demo-903', projectId: 'home-repairs', project: 'Safe Homes Initiative', worker: 'Ruth Kera', date: 'Nov 20, 2026', beneficiaries: 42, status: 'Submitted', answers: [{ question: 'What work was completed?', answer: 'Four household assessments were completed with local leaders.' }, { question: 'What happens next?', answer: 'Review the last four household assessments before scheduling repairs.' }] },
  { id: 'demo-904', projectId: 'school-roof', project: 'Community School Roof Repairs', worker: 'Lina Fane', date: 'Feb 14, 2025', beneficiaries: 115, status: 'Approved', reviewNotes: 'Reviewed the activity notes and cumulative count.', answers: [{ question: 'What work was completed?', answer: 'The school roof repairs were completed with local builders.' }] },
  { id: 'demo-905', projectId: 'family-kits', project: 'Emergency Family Supply Kits', worker: 'Mele Talo', date: 'Aug 22, 2025', beneficiaries: 68, status: 'Approved', reviewNotes: 'Final distribution records look complete.', answers: [{ question: 'What work was completed?', answer: 'Local makers assembled and distributed family supply kits.' }] },
  { id: 'demo-906', projectId: 'coastal-wash', project: 'South Coast Wash Stations', worker: 'Jonah Ramo', date: 'Apr 10, 2026', beneficiaries: 94, status: 'Approved', reviewNotes: 'The report was reviewed and approved.', answers: [{ question: 'What work was completed?', answer: 'Shared wash stations were built and community members received upkeep guidance.' }] },
  { id: 'demo-907', projectId: 'garden-program', project: 'Village Garden Program', worker: 'Peter Sisi', date: 'Oct 28, 2024', beneficiaries: 53, status: 'Approved', reviewNotes: 'The reported reach and activity are approved.', answers: [{ question: 'What work was completed?', answer: 'Families received seeds, tools, and hands-on support for their garden plots.' }, { question: 'What happens next?', answer: 'Families continue to manage the garden plots.' }] }
];

function latestForProject(projectId) {
  return reports
    .filter(report => report.projectId === String(projectId) && report.status === 'Approved')
    .sort((a, b) => new Date(b.date) - new Date(a.date))[0] || null;
}

function applyApprovedReports(projectRows) {
  return projectRows.map(project => {
    const report = latestForProject(project.id);
    return {
      ...project,
      peopleHelped: Number(report?.beneficiaries || 0),
      lastSubmitted: report?.date || 'No approved reports',
      submittedBy: report?.worker || '—',
      reportId: report?.id || null,
    };
  });
}

function queue() {
  return reports.filter(report => report.status === 'Submitted').map(report => ({
    ...report,
    submittedAt: report.date,
    revisionOf: null
  }));
}

function history() {
  return [...reports]
    .sort((a, b) => new Date(b.date) - new Date(a.date))
    .map(report => ({
      ...report,
      submittedAt: report.date,
      review_date: report.reviewedAt || (report.status === 'Approved' ? report.date : null),
      review: report.reviewNotes ? { review_notes: report.reviewNotes, review_status: report.status, review_date: report.reviewedAt || report.date } : null
    }));
}

function forProject(projectId) {
  return history().filter(report => report.projectId === String(projectId) && report.status === 'Submitted').map(report => ({
    ...report, report_id: report.id, report_status: report.status, submitted_at: report.submittedAt,
    beneficiary_count: report.beneficiaries, visit_date: null, first_name: report.worker, last_name: ''
  }));
}
function counts() {
  return [...new Set(reports.map(report => report.projectId))].map(project_id => ({
    project_id,
    total: reports.filter(report => report.projectId === project_id && report.status === 'Submitted').length,
    pending: reports.filter(report => report.projectId === project_id && report.status === 'Submitted').length
  }));
}

// Preview decisions only change this in-memory copy and reset when the server restarts.
function review(id, decision, note) {
  const report = reports.find(item => item.id === id && item.status === 'Submitted');
  if (!report) return false;
  if (!['Approved', 'Returned'].includes(decision)) return false;
  if (decision === 'Returned' && !note) return false;
  report.status = decision;
  report.reviewNotes = note || (decision === 'Approved' ? 'Approved in the sample review.' : '');
  report.reviewedAt = new Date().toISOString();
  return true;
}

function reviewAllForProject(projectId) {
  return approveMatchingPending(report => report.projectId === String(projectId));
}

function reviewAll() {
  return approveMatchingPending(() => true);
}

function approveMatchingPending(matches) {
  const pending = reports.filter(report => report.status === 'Submitted' && matches(report));
  const reviewedAt = new Date().toISOString();
  pending.forEach(report => {
    report.status = 'Approved';
    report.reviewNotes = 'Approved with the project batch review.';
    report.reviewedAt = reviewedAt;
  });
  return pending.length;
}

module.exports = { latestForProject, applyApprovedReports, queue, history, forProject, counts, review, reviewAllForProject, reviewAll };
