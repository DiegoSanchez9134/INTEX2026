const sharp = require('sharp');
const { randomUUID } = require('node:crypto');
const { hasPermission } = require('./access-control');
const fieldPhotos = require('./field-photos');
const { createPhotoStorage } = require('./photo-storage');
class ReportError extends Error { constructor(message, status = 400) { super(message); this.status = status; } }
// Validate the common report fields and the fields for each report type.
function parseReport(body) {
  const date = typeof body.visit_date === 'string' ? body.visit_date : '';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(date + 'T00:00:00Z')) || new Date(date + 'T00:00:00Z').toISOString().slice(0, 10) !== date) throw new ReportError('Enter a valid visit date.');
  const report_type = body.report_type || 'general';
  if (!['general', 'financial'].includes(report_type)) throw new ReportError('Choose a valid report type.');
  const note = typeof body.note === 'string' ? body.note.trim() : '';
  if ((report_type === 'general' && !note) || note.length > 2000) throw new ReportError('Enter a note of up to 2,000 characters.');
  const number = (name, max, integer = false) => {
    const value = body[name];
    if (value === '' || value === undefined) return null;
    if (typeof value !== 'string' || !/^\d+(?:\.\d{1,2})?$/.test(value) || Number(value) > max || integer && !/^\d+$/.test(value)) throw new ReportError('Enter valid non-negative numbers for the counts, hours, and revenue.');
    return Number(value);
  };
  const coordinate = (name, max) => {
    const value = body[name];
    if (value === '' || value === undefined) return null;
    if (typeof value !== 'string' || !/^-?\d+(?:\.\d{1,6})?$/.test(value) || Math.abs(Number(value)) > max) throw new ReportError('Enter valid GPS coordinates with up to six decimal places.');
    return Number(value);
  };
  const students_assigned = number('students_assigned', 2147483647, true), students_attended = number('students_attended', 2147483647, true);
  if (students_assigned !== null && students_attended !== null && students_attended > students_assigned) throw new ReportError('Students who attended school cannot exceed the number assigned to the project.');
  const latitude = coordinate('latitude', 90), longitude = coordinate('longitude', 180);
  if ((latitude === null) !== (longitude === null)) throw new ReportError('Enter both latitude and longitude, or leave both blank.');
  if (!/^[1-9]\d{0,9}$/.test(body.project_id || '') || Number(body.project_id) > 2147483647) throw new ReportError('Choose a project.');
  let expense_items = [], expense_currency = null;
  if (body.expense_items !== undefined || report_type === 'financial') {
    expense_currency = 'SBD';
    if (!/^[A-Z]{3}$/.test(expense_currency) || (body.expense_currency && body.expense_currency !== expense_currency)) throw new ReportError('The project currency has changed. Reopen the report before submitting.');
    try { expense_items = JSON.parse(body.expense_items || '[]'); } catch { throw new ReportError('Enter valid expense items.'); }
    if (!Array.isArray(expense_items) || expense_items.length > 20 || (report_type === 'financial' && !expense_items.length)) throw new ReportError('Add between 1 and 20 expenses.');
    expense_items = expense_items.map(item => {
      if (!item || typeof item.name !== 'string' || !item.name.trim() || item.name.trim().length > 120 || typeof item.amount !== 'string' || !/^\d{1,10}(?:\.\d{1,2})?$/.test(item.amount) || Number(item.amount) <= 0) throw new ReportError('Enter an item name and a valid amount greater than zero for each expense.');
      return {name:item.name.trim(), amount:item.amount};
    });
  }
  return { report_type, expense_currency, expense_items, project_id: Number(body.project_id), beneficiary_count: report_type === 'general' ? number('beneficiary_count', 2147483647, true) : null, visit_date: date, note: report_type === 'general' ? note : '', employee_count: report_type === 'general' ? number('employee_count', 2147483647, true) : null, hours_worked: report_type === 'general' ? number('hours_worked', 9999999999.99) : null, monthly_revenue: report_type === 'general' ? number('monthly_revenue', 999999999999.99) : null, students_assigned: report_type === 'general' ? students_assigned : null, students_attended: report_type === 'general' ? students_attended : null, latitude: report_type === 'general' ? latitude : null, longitude: report_type === 'general' ? longitude : null, child_consent_obtained: report_type === 'general' && body.child_consent_obtained === 'on' };
}
// Check uploads and resize images before they are saved.
async function prepareFiles(files) {
  const prepared = [];
  for (const file of files || []) {
    const kind = file.fieldname === 'consent_files' ? 'child_consent' : 'photo';
    const name = file.originalname.replace(/[\x00-\x1f\x7f/\\]/g, '_').slice(0, 180) || 'attachment';
    if (kind === 'child_consent' && file.buffer.subarray(0, 5).toString() === '%PDF-') {
      prepared.push({ kind, file_name: name, content_type: 'application/pdf', content: file.buffer });
      continue;
    }
    try {
      const img = sharp(file.buffer, { limitInputPixels: 40000000, failOn: 'warning' });
      const meta = await img.metadata();
      if (!['jpeg', 'png', 'webp'].includes(meta.format) || (meta.pages || 1) !== 1) throw new Error('Unsupported image');
      const content = await img.rotate().resize({ width: 1600, height: 1600, fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 78 }).toBuffer();
      prepared.push({ kind, file_name: name.replace(/\.[^.]*$/, '') + '.jpg', content_type: 'image/jpeg', content });
    } catch { throw new ReportError('Use valid JPEG, PNG, or WebP images. Consent forms may also be PDFs.'); }
  }
  return prepared;
}
// Project and report lists depend on the signed-in user and their assignments.
async function canUseAllProjects(db, actor) {
  if (actor?.source === 'demo') return Boolean(await db('user_account').where('user_id', actor.id).first('user_id'));
  if (actor?.source !== 'verified' || !Number.isSafeInteger(actor.id) || actor.id < 1) return false;
  return Boolean(await db('user_account as u').join('user_role as ur', 'ur.user_id', 'u.user_id').join('role as r', 'r.role_id', 'ur.role_id')
    .where({ 'u.user_id': actor.id, 'u.account_status': 'Active' }).whereNull('u.removed_at')
    .whereIn('r.role_name', ['Tech/Admin Staff', 'Leadership / Administrator']).first('u.user_id'));
}
async function projects(db, actor) {
  const all = await canUseAllProjects(db, actor);
  const query = db('project as p').join('pillar as l','l.pillar_id','p.pillar_id').select('p.project_id', 'p.project_name','l.pillar_name').orderBy('p.project_name');
  if (!all) {
    if (actor?.source !== 'verified' || !await require('./access-control').hasPermission(db, actor.id, 'Submit field reports')) return [];
    query.whereExists(db('worker_project_assignment as w').select(db.raw('1')).whereRaw('w.project_id = p.project_id').where({ 'w.user_id': actor.id, 'w.assignment_status': 'Active' })
      .where('w.assigned_date', '<=', db.raw('CURRENT_DATE')).where(q => q.whereNull('w.end_date').orWhere('w.end_date', '>=', db.raw('CURRENT_DATE'))));
  }
  return query;
}
async function listReports(db, actor, all = false, projectId = null) {
  let q = db('field_report as r').join('field_report_detail as d', 'd.report_id', 'r.report_id').join('project as p', 'p.project_id', 'r.project_id').select('r.report_id','r.report_status','r.submitted_at','d.report_type',db.raw("to_char(d.visit_date, 'YYYY-MM-DD') as visit_date"),'p.project_name').orderBy('r.report_id','desc').limit(100);
  if (!all) q = q.where('r.user_id', actor.id);
  if (projectId !== null) {
    q = q.where('r.project_id', projectId)
      .leftJoin('user_account as creator', 'creator.user_id', 'r.user_id')
      .select('d.created_by_verified', 'creator.first_name as creator_first_name', 'creator.last_name as creator_last_name');
  }
  return q;
}
async function listConsentForms(db, search = '') {
  const term = typeof search === 'string' ? search.trim().slice(0, 100) : '';
  const query = db('field_report as r')
    .join('field_report_detail as d', 'd.report_id', 'r.report_id')
    .join('project as p', 'p.project_id', 'r.project_id')
    .join('field_report_attachment as a', 'a.report_id', 'r.report_id')
    .where('d.child_consent_obtained', true).where('a.kind', 'child_consent')
    .select('r.report_id', 'r.report_status', 'p.project_name', 'a.attachment_id', 'a.file_name', db.raw("to_char(d.visit_date, 'YYYY-MM-DD') as visit_date"))
    .orderBy('d.visit_date', 'desc').orderBy('r.report_id', 'desc').orderBy('a.attachment_id');
  if (term) query.where(function () {
    this.whereILike('p.project_name', `%${term}%`).orWhereRaw('CAST(r.report_id AS text) = ?', [term])
      .orWhereExists(db('field_report_attachment as match').select(db.raw('1')).whereRaw('match.report_id = r.report_id').where('match.kind', 'child_consent').whereILike('match.file_name', `%${term}%`));
  });
  return query;
}
// Private attachments require a real account, including in the local workspace.
async function privateAttachmentAccess(db, actor, reportId, kind) {
  if (actor?.source !== 'verified' || !Number.isSafeInteger(actor.id) || actor.id < 1) return false;
  const account = await db('user_account').where({ user_id: actor.id, account_status: 'Active' }).whereNull('removed_at').first('user_id');
  if (!account) return false;
  const report = await db('field_report').where('report_id', reportId).first('user_id', 'report_status');
  if (!report) return false;
  if (report.user_id === actor.id) return true;
  if (kind === 'child_consent') {
    return Boolean(await db('user_role as ur').join('role as r', 'r.role_id', 'ur.role_id')
      .where('ur.user_id', actor.id).whereIn('r.role_name', ['Tech/Admin Staff', 'Leadership / Administrator', 'Board Member']).first('ur.user_id'));
  }
  return ['Submitted', 'Returned', 'Approved'].includes(report.report_status) && await hasPermission(db, actor.id, 'Review reports');
}
async function canListConsentForms(db, actor) {
  if (actor?.source !== 'verified' || !Number.isSafeInteger(actor.id) || actor.id < 1) return false;
  return Boolean(await db('user_account as u').join('user_role as ur', 'ur.user_id', 'u.user_id').join('role as r', 'r.role_id', 'ur.role_id')
    .where({ 'u.user_id': actor.id, 'u.account_status': 'Active' }).whereNull('u.removed_at')
    .whereIn('r.role_name', ['Tech/Admin Staff', 'Leadership / Administrator', 'Board Member']).first('u.user_id'));
}
// Pull the report details and attachments together for the detail views.
async function getReport(db, actor, id, all = false) {
  let q = db('field_report as r').join('field_report_detail as d','d.report_id','r.report_id').join('project as p','p.project_id','r.project_id').join('pillar as pillar','pillar.pillar_id','p.pillar_id').join('user_account as creator','creator.user_id','r.user_id').select('r.*','d.*','p.project_name','pillar.pillar_name','creator.first_name as creator_first_name','creator.last_name as creator_last_name',db.raw("to_char(d.visit_date, 'YYYY-MM-DD') as visit_date")).where('r.report_id', id);
  if (!all) q = q.where('r.user_id', actor.id);
  const report = await q.first();
  if (!report) throw new ReportError('This report could not be found.', 404);
  let photos;
  [report.edits, report.attachments, report.reviews, photos, report.expense_items] = await Promise.all([
    db('field_report_edit as e').leftJoin('user_account as u','u.user_id','e.edited_by').where('e.report_id',id).select('e.edited_at','e.actor_source','u.first_name','u.last_name').orderBy('e.edit_id','desc'),
    db('field_report_attachment').select('attachment_id','kind','file_name').where('report_id', id).orderBy('attachment_id'),
    db('review').select('review_status','review_notes','review_date').where('report_id', id).orderBy('review_date','desc').orderBy('review_id','desc'),
    fieldPhotos.listPhotos(db,id),
    db('field_report_expense').select({name:'item_name',amount:'amount'}).where('report_id',id).orderBy('position')
  ]);
  report.attachments.push(...photos);
  return report;
}
async function reportingVersion(trx, projectId) {
  const publishedVersion = () => trx('project_form_version')
    .where({ project_id: projectId, version_status: 'Published' })
    .orderBy('version_number', 'desc').orderBy('form_version_id', 'desc').first('form_version_id');
  const published = await publishedVersion();
  if (published) return published;

  // Serialize the initial setup so simultaneous submissions share one version.
  await trx.raw('SELECT pg_advisory_xact_lock(?)', [projectId]);
  const project = await trx('project').where({ project_id: projectId }).first('created_by');
  if (!project) throw new ReportError('This project could not be found.', 404);
  const publishedAfterLock = await publishedVersion();
  if (publishedAfterLock) return publishedAfterLock;

  const [template] = await trx('form_template').insert({
    form_name: 'Standard field report',
    description: 'The standard SRCA field reporting form.',
    created_by: project.created_by,
  }).returning('form_template_id');
  const [version] = await trx('project_form_version').insert({
    project_id: projectId,
    form_template_id: template.form_template_id,
    version_number: 1,
    version_status: 'Published',
    published_at: trx.fn.now(),
  }).returning('form_version_id');
  return version;
}

// Save the report, its details and attachment records as one database transaction.
async function saveReport(db, actor, id, body, files, options = {}) {
  const data = parseReport(body);
  const prepared = await prepareFiles(files);
  const hasPhotos = prepared.some(file => file.kind === 'photo');
  if (hasPhotos && actor?.source !== 'verified') throw new ReportError('A verified account is required to upload photos.',403);
  const storage = hasPhotos ? (options.storage || createPhotoStorage()) : null;
  const operationId = options.operationId || randomUUID();
  return db.transaction(async trx => {
    let existing;
    if (id) {
      existing = await trx('field_report as r').join('field_report_detail as d', 'd.report_id','r.report_id').select('r.*','d.report_type').where({ 'r.report_id': id, 'r.user_id': actor.id }).forUpdate().first();
      if (!existing) throw new ReportError('This report could not be found.', 404);
      if (!['Submitted','Returned'].includes(existing.report_status)) throw new ReportError('This report can no longer be edited.', 409);
      if (String(existing.updated_at.getTime()) !== body.version) throw new ReportError('This report changed since you opened it. Reload it before editing.', 409);
      if (existing.report_type !== data.report_type) throw new ReportError('A report’s type cannot be changed.');
      if (existing.project_id !== data.project_id) throw new ReportError('A report’s project cannot be changed.');
    }
    const availableProjects = await projects(trx, actor);
    const selectedProject = availableProjects.find(project => project.project_id === data.project_id);
    if (!selectedProject) throw new ReportError('You do not have access to report on this project.', 403);
    if (selectedProject.pillar_name.trim().toLowerCase() !== 'education' && (data.students_assigned !== null || data.students_attended !== null)) throw new ReportError('Student counts are only available for education projects.');
    const remove = body.remove_attachment === undefined ? [] : [].concat(body.remove_attachment);
    if (remove.some(x => typeof x !== 'string' || !/^-?[1-9]\d{0,9}$/.test(x) || Math.abs(Number(x)) > 2147483647)) throw new ReportError('Invalid attachment selection.');
    const attachmentIds = remove.map(Number).filter(n => n > 0), photoIds = remove.map(Number).filter(n => n < 0).map(n => -n);
    const kept = id ? await trx('field_report_attachment').where('report_id',id).whereNotIn('attachment_id',attachmentIds).select('kind') : [];
    if (id) kept.push(...(await fieldPhotos.listPhotos(trx,id)).filter(file => !photoIds.includes(file.photo_id)));
    if (kept.length + prepared.length > 10) throw new ReportError('A report can have at most 10 attachments.');
    if (body.preserve_child_consent === '1') data.child_consent_obtained = kept.some(f => f.kind === 'child_consent');
    if (data.child_consent_obtained && ![...kept,...prepared].some(f => f.kind === 'child_consent')) throw new ReportError('Please upload the child consent form in addition to any photos.');
    if (!data.child_consent_obtained && [...kept,...prepared].some(f => f.kind === 'child_consent')) throw new ReportError('Select Obtained Child Consent Form or remove the consent document.');
    const { project_id, beneficiary_count, expense_items, ...detail } = data;
    if (id && existing.report_status !== 'Returned') {
      await trx('field_report').where('report_id',id).update({ beneficiary_count, report_status:'Submitted', submitted_at: trx.fn.now(), updated_at: trx.fn.now() });
      await trx('field_report_detail').where('report_id',id).update(detail);
      await trx('field_report_edit').insert({report_id:id, edited_by:actor.source === 'verified' ? actor.id : null, actor_source:actor.source});
      if (attachmentIds.length) await trx('field_report_attachment').where('report_id',id).whereIn('attachment_id',attachmentIds).delete();
      await fieldPhotos.removePhotos(trx,id,photoIds);
    } else {
      const previousId = existing?.report_status === 'Returned' ? id : null;
      if (previousId && await trx('field_report').where({ previous_report_id: previousId }).first('report_id')) throw new ReportError('This returned report already has a revision. Open the latest report.', 409);
      const version = previousId ? { form_version_id: existing.form_version_id } : await reportingVersion(trx, project_id);
      if (options.reservedReportId) {
        const result = await trx.raw("INSERT INTO field_report (report_id, project_id, user_id, form_version_id, beneficiary_count, previous_report_id, report_status, submitted_at) OVERRIDING SYSTEM VALUE VALUES (?, ?, ?, ?, ?, ?, 'Submitted', CURRENT_TIMESTAMP) RETURNING report_id", [options.reservedReportId,project_id,actor.id,version.form_version_id,beneficiary_count,previousId]);
        id = result.rows[0].report_id;
      } else {
        id = (await trx('field_report').insert({project_id,user_id:actor.id,form_version_id:version.form_version_id,previous_report_id:previousId,beneficiary_count,report_status:'Submitted',submitted_at:trx.fn.now()}).returning('report_id'))[0].report_id;
      }
      await trx('field_report_detail').insert({report_id:id,...detail,created_by_verified:actor.source === 'verified'});
      if (previousId) {
        const consent = await trx('field_report_attachment').where({ report_id: previousId }).whereNotIn('attachment_id', attachmentIds).select('kind','file_name','content_type','content');
        if (consent.length) await trx('field_report_attachment').insert(consent.map(file => ({ ...file, report_id: id })));
        // Historical and revised rows may reference the same immutable S3 asset.
        // Cleanup checks all live photo references before removing any object.
        const photos = await trx('photo').where({ report_id: previousId }).whereNotIn('photo_id', photoIds).select('media_id');
        if (photos.length) await trx('photo').insert(photos.map(photo => ({ ...photo, report_id: id })));
      }
    }
    await trx('field_report_expense').where('report_id', id).delete();
    if (expense_items.length) await trx('field_report_expense').insert(expense_items.map((item, position) => ({report_id:id, item_name:item.name, amount:item.amount, position})));
    for (let index=0; index<prepared.length; index++) {
      const file=prepared[index];
      if (file.kind === 'photo') await fieldPhotos.insertPhoto(trx,storage,id,actor,operationId,index,file);
      else await trx('field_report_attachment').insert({ ...file, report_id:id });
    }
    return id;
  });
}
// Check the report version before deleting so we do not remove a newer edit.
async function deleteReport(db, actor, id, version) {
  return db.transaction(async trx => {
    const row = await trx('field_report as r').join('field_report_detail as d','d.report_id','r.report_id').select('r.*').where({'r.report_id':id,'r.user_id':actor.id}).forUpdate().first();
    if (!row) throw new ReportError('This report could not be found.',404);
    if (row.report_status !== 'Submitted' || String(row.updated_at.getTime()) !== version) throw new ReportError('Only unreviewed submissions can be deleted. Reload the page.',409);
    const photos=await fieldPhotos.listPhotos(trx,id);
    await fieldPhotos.removePhotos(trx,id,photos.map(photo => photo.photo_id));
    await trx('field_report_detail').where('report_id',id).delete();
    await trx('field_report').where('report_id',id).delete();
  });
}
// Reviewers get a project queue and can approve or return submitted reports.
async function requireReportReviewer(db, actor) {
  if (!actor || !await hasPermission(db, actor.id, 'Review reports')) {
    throw new ReportError('An active account with permission to review reports is required.', 403);
  }
}
async function reviewQueue(db, actor) {
  await requireReportReviewer(db, actor);
  const rows = await db('field_report as r')
    .join('field_report_detail as d', 'd.report_id', 'r.report_id')
    .join('project as p', 'p.project_id', 'r.project_id')
    .join('user_account as u', 'u.user_id', 'r.user_id')
    .select(
      'r.report_id as id', 'r.project_id as projectId', 'p.project_name as project',
      'u.first_name', 'u.last_name', 'r.beneficiary_count as beneficiaries',
      'r.submitted_at as submittedAt', 'r.previous_report_id as revisionOf',
      'd.visit_date', 'd.note', 'd.employee_count', 'd.hours_worked',
      'd.monthly_revenue', 'd.revenue_currency', 'd.students_assigned', 'd.students_attended'
    )
    .where('r.report_status', 'Submitted')
    .orderBy('r.submitted_at', 'asc').orderBy('r.report_id', 'asc');
  return rows.map(report => ({
    ...report,
    worker: `${report.first_name} ${report.last_name}`.trim(),
    answers: [
      { question: 'Visit date', answer: report.visit_date },
      { question: 'Report', answer: report.note },
      ...(report.beneficiaries == null ? [] : [{ question: 'People reached', answer: report.beneficiaries }]),
      ...(report.employee_count == null ? [] : [{ question: 'Employees involved', answer: report.employee_count }]),
      ...(report.hours_worked == null ? [] : [{ question: 'Hours worked', answer: report.hours_worked }]),
      ...(report.monthly_revenue == null ? [] : [{ question: `Monthly revenue (${report.revenue_currency})`, answer: report.monthly_revenue }]),
      ...(report.students_assigned == null ? [] : [{ question: 'Students assigned', answer: report.students_assigned }]),
      ...(report.students_attended == null ? [] : [{ question: 'Students attended', answer: report.students_attended }]),
    ]
  }));
}
async function reviewProjectReports(db, actor, projectId) {
  await requireReportReviewer(db, actor);
  return db('field_report as r')
    .join('field_report_detail as d', 'd.report_id', 'r.report_id')
    .join('user_account as u', 'u.user_id', 'r.user_id')
    .where('r.project_id', projectId)
    .where('r.report_status', 'Submitted')
    .select('r.report_id', 'r.report_status', 'r.submitted_at', 'r.beneficiary_count', 'd.report_type',
      'u.first_name', 'u.last_name', db.raw("to_char(d.visit_date, 'YYYY-MM-DD') as visit_date"))
    .orderBy('r.submitted_at', 'desc').orderBy('r.report_id', 'desc');
}
async function reviewProjectCounts(db, actor) {
  await requireReportReviewer(db, actor);
  return db('field_report').where('report_status', 'Submitted')
    .select('project_id').count({ total: '*' })
    .count({ pending: '*' })
    .groupBy('project_id');
}
async function reviewActivityRows(db, actor, since, through = new Date()) {
  await requireReportReviewer(db, actor);
  const latestReview = db('review').select('report_id').max({ review_date: 'review_date' }).groupBy('report_id').as('latest_review');
  return db('field_report as report')
    .leftJoin(latestReview, 'latest_review.report_id', 'report.report_id')
    .select({ project_id: 'report.project_id', report_id: 'report.report_id', report_status: 'report.report_status', submitted_at: 'report.submitted_at', review_date: 'latest_review.review_date' })
    .where(function () {
      this.where('report.report_status', 'Submitted')
        .orWhere(function () {
          this.whereBetween('report.submitted_at', [since, through])
            .orWhere(function () { this.where('report.report_status', 'Approved').whereBetween('latest_review.review_date', [since, through]); });
        });
    })
    .orderBy('report.submitted_at', 'desc')
    .orderBy('report.report_id', 'desc');
}
async function reviewDetail(db, actor, projectId, reportId) {
  await requireReportReviewer(db, actor);
  const report = await getReport(db, actor, reportId, true);
  if (String(report.project_id) !== String(projectId) || report.report_status !== 'Submitted') {
    throw new ReportError('This report could not be found.', 404);
  }
  return report;
}
async function reviewReport(db, actor, reportId, decision, note) {
  await requireReportReviewer(db, actor);
  if (!/^[1-9]\d{0,9}$/.test(String(reportId)) || Number(reportId) > 2147483647) throw new ReportError('This report could not be found.', 404);
  const status = decision === 'approve' ? 'Approved' : decision === 'return' ? 'Returned' : '';
  if (!status) throw new ReportError('Choose approve or return for revision.');
  const reviewNotes = typeof note === 'string' ? note.trim().slice(0, 1000) : '';
  if (status === 'Returned' && !reviewNotes) throw new ReportError('Add a short note explaining what needs revision.');
  await db.transaction(async trx => {
    const report = await trx('field_report').where({ report_id: Number(reportId), report_status: 'Submitted' }).forUpdate().first('report_id', 'user_id');
    if (!report) throw new ReportError('This report is no longer waiting for review. Refresh the page.', 409);
    if (report.user_id === actor.id) throw new ReportError('You cannot review your own report.', 403);
    await trx('review').insert({ report_id: Number(reportId), reviewer_id: actor.id, review_status: status, review_notes: reviewNotes || null });
    // A review insert trigger may already have applied this transition.
    await trx('field_report')
      .where({ report_id: Number(reportId), report_status: 'Submitted' })
      .update({ report_status: status });
  });
}
async function reviewPendingReports(db, actor, projectId = null) {
  await requireReportReviewer(db, actor);
  if (projectId !== null && (!Number.isSafeInteger(Number(projectId)) || Number(projectId) < 1)) throw new ReportError('This project could not be found.', 404);
  return db.transaction(async trx => {
    const query = trx('field_report').where('report_status', 'Submitted');
    if (projectId !== null) query.where('project_id', Number(projectId));
    const pending = await query.select('report_id').forUpdate();
    const reportIds = pending.map(report => report.report_id);
    if (!reportIds.length) return 0;
    await trx('review').insert(reportIds.map(report_id => ({ report_id, reviewer_id: actor.id, review_status: 'Approved' })));
    return trx('field_report').whereIn('report_id', reportIds).where('report_status', 'Submitted').update({ report_status: 'Approved' });
  });
}
const reviewAllReports = (db, actor) => reviewPendingReports(db, actor);
const reviewAllProjectReports = (db, actor, projectId) => reviewPendingReports(db, actor, projectId);
module.exports = { ReportError, parseReport, prepareFiles, projects, listReports, listConsentForms, privateAttachmentAccess, canListConsentForms, getReport, saveReport, deleteReport, reviewQueue, reviewProjectReports, reviewProjectCounts, reviewActivityRows, reviewDetail, reviewReport, reviewAllProjectReports, reviewAllReports };
