const express = require('express');
const multer = require('multer');
const { createHash, randomBytes, randomUUID, timingSafeEqual } = require('node:crypto');
const requireWorkspaceAccess = require('../middleware/workspace-access');
const reports = require('../services/field-reports');
const sync = require('../services/field-sync');
const reportPreview = require('../data/report-preview');
const { getWorkspaceProjects } = require('../services/workspace-data');
const { getAdminProjectRows } = require('./workspaces');
const { createPhotoStorage } = require('../services/photo-storage');
const { fieldOfflineScope } = require('../services/field-offline-scope');
const router = express.Router();
router.use((req, res, next) => {
  if (res.locals.productionMode && (/^\/dev(?:\/|$)/i.test(req.path) || !req.app.locals.fieldOfflineEnabled && /^\/field\/reporting\/(?:sync|offline-config)(?:\/|$)/i.test(req.path))) return res.sendStatus(404);
  return next();
});
router.use('/field/reporting/sync', (req, res, next) => {
  if (res.locals.productionAuth && (!req.user || req.get('X-Offline-Scope') !== fieldOfflineScope(req))) return res.status(403).json({ error: 'Sign in to the account that saved these reports before syncing.' });
  return next();
});
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024, files: 10, fields: 30, fieldSize: 16384, parts: 40 } }).fields([{ name: 'photos', maxCount: 10 }, { name: 'consent_files', maxCount: 10 }]);
const context = req => {
  const productionUserId = Number(req.user?.user_id);
  if (req.app.locals.db && Number.isSafeInteger(productionUserId) && productionUserId > 0) return { db:req.app.locals.db, actor:{ id:productionUserId, source:'verified' } };
  const db = req.app.locals.localUserDirectoryDb;
  const userId = req.session?.fieldUserId || req.session?.adminUserId;
  if (db && Number.isSafeInteger(userId) && userId > 0) return { db, actor: { id: userId, source: 'verified' } };
  return { db, actor: db && req.app.locals.localUserActorId ? { id: req.app.locals.localUserActorId, source: 'demo' } : null };
};
function token(req) { return req.session.reportCsrf ||= randomBytes(32).toString('hex'); }
function checkToken(req) { const value = req.body?.csrf; return typeof value === 'string' && /^[a-f0-9]{64}$/.test(value) && typeof req.session.reportCsrf === 'string' && timingSafeEqual(Buffer.from(value, 'hex'), Buffer.from(req.session.reportCsrf, 'hex')); }
function parseId(value) { if (!/^[1-9]\d{0,9}$/.test(value || '') || Number(value) > 2147483647) throw new reports.ReportError('This report could not be found.',404); return Number(value); }
function available(req, res, next) { const {db,actor} = context(req); if (!db || !actor) return res.status(503).render('errors/message',{ title:'Reporting unavailable',message:'Configure the local user directory and its demo actor to use reporting.' }); next(); }
// Production authentication must establish req.user before this router runs.
// This bypass applies only to S3 photos; consent access keeps the existing
// workspace gate while the team reviews its authorization policy.
function attachmentWorkspaceAccess(req,res,next) {
  if (/^-[1-9]\d{0,9}$/.test(req.params.attachment) && req.user?.user_id && req.app.locals.db) return next();
  return requireWorkspaceAccess(req,res,next);
}
function fail(error,res,next) { if (error instanceof reports.ReportError || error.photoStatus) return res.status(error.status || error.photoStatus).render('errors/message',{title:'Report unavailable',message:error.message}); console.error('Field reporting failed:',error.code || error.name); return res.status(503).render('errors/message',{title:'Reporting unavailable',message:'The database or reporting schema is unavailable. Check the local database and migrations.'}); }
// Project pages link to the latest report the current user can see.
async function showProjectReport(req, res, next) {
  try {
    if (!req.app.locals.db) {
      const report = reportPreview.latestForProject(req.params.id);
      if (!report) return res.status(404).render('errors/message', { title: 'Report not found', message: 'There is no sample report for this project.' });
      return res.render('admin/field-report', { title: `Field Report · ${report.project}`, project: { id: report.projectId, name: report.project }, report: { ...report, status: report.status, submittedAt: report.date, reviews: report.reviewNotes ? [{ review_status: report.status, review_notes: report.reviewNotes, review_date: report.date }] : [] }, preview: true });
    }
    const projects = await getWorkspaceProjects(req.app.locals.db);
    const project = projects.find(row => String(row.id) === String(req.params.id));
    if (!project || !project.reportId) return res.status(404).render('errors/message', { title: 'Report not found', message: 'There is no approved submitted report for this project yet.' });
    const report = await reports.getReport(req.app.locals.db, req.user ? context(req).actor : { id: 0, source: 'demo' }, Number(project.reportId), true);
    const reviews = await req.app.locals.db('review').select('review_status', 'review_notes', 'review_date').where('report_id', project.reportId).orderBy('review_date', 'desc').orderBy('review_id', 'desc');
    const answers = [
      { question: 'Visit date', answer: report.visit_date },
      { question: 'Report', answer: report.note },
      ...(report.beneficiary_count == null ? [] : [{ question: 'People reached', answer: report.beneficiary_count }]),
      ...(report.employee_count == null ? [] : [{ question: 'Employees involved', answer: report.employee_count }]),
      ...(report.hours_worked == null ? [] : [{ question: 'Hours worked', answer: report.hours_worked }]),
      ...(report.monthly_revenue == null ? [] : [{ question: `Monthly revenue (${report.revenue_currency})`, answer: report.monthly_revenue }]),
      ...(report.students_assigned == null ? [] : [{ question: 'Students assigned', answer: report.students_assigned }]),
      ...(report.students_attended == null ? [] : [{ question: 'Students attended', answer: report.students_attended }]),
    ];
    const photoActor = context(req).actor;
    const canViewPhotos = Boolean(photoActor?.source === 'verified' && await reports.privateAttachmentAccess(req.app.locals.db, photoActor, report.report_id, 'photo'));
    return res.render('admin/field-report', { title: `Field Report · ${project.name}`, project, report: { ...report, worker: `${report.creator_first_name} ${report.creator_last_name}`.trim(), status: report.report_status, submittedAt: report.submitted_at, beneficiaries: report.beneficiary_count, answers, reviews }, preview: false, canViewPhotos });
  } catch (error) { return fail(error, res, next); }
}
router.get('/admin/projects/:id/reports/latest', requireWorkspaceAccess, (req, res, next) => showProjectReport(req, res, next));
router.get('/dev/projects/:id/reports/latest', requireWorkspaceAccess, (req, res, next) => showProjectReport(req, res, next));
// The review page starts with projects, then shows reports for the selected project.
function pageOf(items, requested) {
  const pages = Math.max(1, Math.ceil(items.length / 15));
  const value = typeof requested === 'string' && /^\d+$/.test(requested) ? Number(requested) : 1;
  const page = Math.min(pages, Math.max(1, value || 1));
  return { items: items.slice((page - 1) * 15, page * 15), page, pages, total: items.length };
}
function weeklyReportActivity(projects, reportsInWindow, now = new Date()) {
  const through = now.getTime();
  const since = through - 7 * 24 * 60 * 60 * 1000;
  const pendingByProject = new Set();
  const latestByProject = new Map();
  for (const report of reportsInWindow) {
    const projectId = String(report.project_id ?? report.projectId);
    const status = report.report_status || report.status;
    if (status === 'Submitted') pendingByProject.add(projectId);
    const submittedAt = new Date(report.submitted_at || report.submittedAt).getTime();
    const reviewedAt = status === 'Approved'
      ? new Date(report.review_date || report.reviewedAt || report.reviewDate || report.submitted_at || report.submittedAt).getTime()
      : submittedAt;
    const activityAt = Number.isFinite(reviewedAt) && reviewedAt >= since && reviewedAt <= through ? reviewedAt : submittedAt;
    if (!Number.isFinite(activityAt) || activityAt < since || activityAt > through) continue;
    const current = latestByProject.get(projectId);
    if (!current || activityAt > current.activityAt) {
      latestByProject.set(projectId, {
        activityAt,
        status,
      });
    }
  }

  const counts = { noRecentReport: 0, notApproved: 0, approved: 0 };
  for (const project of projects) {
    const projectId = String(project.id);
    const recent = latestByProject.get(projectId);
    if (pendingByProject.has(projectId)) counts.notApproved += 1;
    else if (!recent) counts.noRecentReport += 1;
    else if (recent.status === 'Approved') counts.approved += 1;
    else counts.notApproved += 1;
  }
  const total = projects.length;
  const keys = ['noRecentReport', 'notApproved', 'approved'];
  const percentages = Object.fromEntries(keys.map(key => [key, total ? Math.floor(counts[key] / total * 100) : 0]));
  let remaining = total ? 100 - Object.values(percentages).reduce((sum, percent) => sum + percent, 0) : 0;
  const remainderOrder = keys
    .map(key => ({ key, fraction: total ? counts[key] / total * 100 - percentages[key] : 0 }))
    .sort((a, b) => b.fraction - a.fraction);
  for (let i = 0; i < remaining; i += 1) percentages[remainderOrder[i % remainderOrder.length].key] += 1;
  return { total, counts, percentages };
}
async function reviewData(req) {
  const { db, actor } = context(req);
  const preview = !req.app.locals.db && !db;
  if (!preview && (!db || !actor)) return { preview, projects: [], counts: [], setupMessage: 'Report review is disabled until a verified account with review permission is connected.' };
  const projects = preview ? await getAdminProjectRows(req) : await getWorkspaceProjects(db);
  const through = new Date();
  const since = new Date(through.getTime() - 7 * 24 * 60 * 60 * 1000);
  const [counts, activityRows] = preview
    ? [reportPreview.counts(), reportPreview.history()]
    : await Promise.all([reports.reviewProjectCounts(db, actor), reports.reviewActivityRows(db, actor, since, through)]);
  return { preview, projects, counts, reportActivity: weeklyReportActivity(projects, activityRows, through), setupMessage: '' };
}
router.get('/admin/report-reviews', requireWorkspaceAccess, async (req, res, next) => {
  try {
    const { preview, projects, counts, reportActivity, setupMessage } = await reviewData(req);
    const countsByProject = new Map(counts.map(row => [String(row.project_id), row]));
    const rows = projects.map(project => ({ ...project, total: Number(countsByProject.get(String(project.id))?.total || 0), pending: Number(countsByProject.get(String(project.id))?.pending || 0) }))
      .filter(project => project.pending > 0)
      .sort((a, b) => a.name.localeCompare(b.name));
    return res.set('Cache-Control', 'no-store').render('admin/report-reviews', { title: 'Report Reviews', preview, setupMessage, reportActivity, project: null, pendingTotal: rows.reduce((total, project) => total + project.pending, 0), data: pageOf(rows, req.query.page), reviewed: req.query.reviewed || '', approvedCount: req.query.approvedCount || '', csrf: token(req) });
  } catch (error) { return fail(error, res, next); }
});
router.get('/admin/report-reviews/projects/:projectId', requireWorkspaceAccess, async (req, res, next) => {
  try {
    const { preview, projects, setupMessage } = await reviewData(req);
    const project = projects.find(item => String(item.id) === req.params.projectId);
    if (!project) throw new reports.ReportError('This project could not be found.', 404);
    const { db, actor } = context(req);
    const rows = preview ? reportPreview.forProject(project.id) : await reports.reviewProjectReports(db, actor, project.id);
    return res.set('Cache-Control', 'no-store').render('admin/report-reviews', { title: 'Report Reviews', preview, setupMessage, project, data: pageOf(rows, req.query.page), reviewed: req.query.reviewed || '', approvedCount: req.query.approvedCount || '', csrf: token(req) });
  } catch (error) { return fail(error, res, next); }
});
router.post('/admin/report-reviews/approve-all', requireWorkspaceAccess, async (req, res, next) => {
  if (!checkToken(req)) return res.status(403).render('errors/message', { title: 'Review not saved', message: 'This form expired. Reload the page and try again.' });
  const { db, actor } = context(req);
  try {
    let approvedCount;
    if (!req.app.locals.db && !db) approvedCount = reportPreview.reviewAll();
    else {
      if (!db || !actor) return res.status(503).render('errors/message', { title: 'Review unavailable', message: 'An authorized report reviewer is required to approve database reports.' });
      approvedCount = await reports.reviewAllReports(db, actor);
    }
    return res.redirect(303, `/admin/report-reviews?reviewed=bulk-approved&approvedCount=${approvedCount}`);
  } catch (error) { return fail(error, res, next); }
});
router.post('/admin/report-reviews/projects/:projectId/approve-all', requireWorkspaceAccess, async (req, res, next) => {
  if (!checkToken(req)) return res.status(403).render('errors/message', { title: 'Review not saved', message: 'This form expired. Reload the page and try again.' });
  const { db, actor } = context(req);
  try {
    let approvedCount;
    if (!req.app.locals.db && !db) approvedCount = reportPreview.reviewAllForProject(req.params.projectId);
    else {
      if (!db || !actor) return res.status(503).render('errors/message', { title: 'Review unavailable', message: 'An authorized report reviewer is required to approve database reports.' });
      approvedCount = await reports.reviewAllProjectReports(db, actor, parseId(req.params.projectId));
    }
    const returnToProject = req.body.return_to === 'project';
    const destination = returnToProject ? `/admin/report-reviews/projects/${encodeURIComponent(req.params.projectId)}` : '/admin/report-reviews';
    return res.redirect(303, `${destination}?reviewed=bulk-approved&approvedCount=${approvedCount}`);
  } catch (error) { return fail(error, res, next); }
});
router.get('/admin/report-reviews/projects/:projectId/reports/:id', requireWorkspaceAccess, async (req, res, next) => {
  try {
    const { preview, projects } = await reviewData(req);
    const project = projects.find(item => String(item.id) === req.params.projectId);
    if (!project) throw new reports.ReportError('This project could not be found.', 404);
    if (preview) {
      const report = reportPreview.forProject(project.id).find(item => item.report_id === req.params.id);
      if (!report) throw new reports.ReportError('This report could not be found.', 404);
      if (req.query.modal === '1') return res.render('partials/report-review-modal', { project, report, preview: true, csrf: token(req) });
      return res.render('admin/report-review-preview', { title: 'Report Details', project, report, csrf: token(req) });
    }
    const { db, actor } = context(req);
    const report = await reports.reviewDetail(db, actor, project.id, parseId(req.params.id));
    if (req.query.modal === '1') return res.render('partials/report-review-modal', { project, report, preview: false, csrf: token(req) });
    return res.render('field/report-detail', { title: 'Report Details', report, admin: true, csrf: token(req), reviewProject: project });
  } catch (error) { return fail(error, res, next); }
});
function reviewRedirect(req, result) {
  const projectId = typeof req.body.project_id === 'string' && /^[a-zA-Z0-9-]{1,100}$/.test(req.body.project_id) ? req.body.project_id : '';
  return `/admin/report-reviews${projectId ? '/projects/' + encodeURIComponent(projectId) : ''}?reviewed=${result}`;
}
// Review decisions go back to the same project view after they are saved.
router.post('/admin/report-reviews/:id', requireWorkspaceAccess, async (req, res, next) => {
  if (!checkToken(req)) return res.status(403).render('errors/message', { title: 'Review not saved', message: 'This form expired. Reload the page and try again.' });
  const { db, actor } = context(req);
  if (!db || !actor) {
    if (req.app.locals.db) return res.status(503).render('errors/message', { title: 'Review unavailable', message: 'A verified Board Member identity is required to review database reports.' });
    const decision = req.body.decision === 'approve' ? 'Approved' : req.body.decision === 'return' ? 'Returned' : '';
    const note = typeof req.body.review_notes === 'string' ? req.body.review_notes.trim().slice(0, 1000) : '';
    if (!decision || (decision === 'Returned' && !note)) return res.status(400).render('errors/message', { title: 'Review not saved', message: 'Choose an action and add a note if you are returning the sample report.' });
    if (!reportPreview.review(req.params.id, decision, note)) return res.status(409).render('errors/message', { title: 'Review not saved', message: 'That sample report is no longer waiting for review.' });
    return res.redirect(303, reviewRedirect(req, decision === 'Approved' ? 'approved' : 'returned'));
  }
  try {
    await reports.reviewReport(db, actor, req.params.id, req.body.decision, req.body.review_notes);
    return res.redirect(303, reviewRedirect(req, req.body.decision === 'approve' ? 'approved' : 'returned'));
  } catch (error) { return fail(error, res, next); }
});
// Field staff can create reports here and come back to edit their existing ones.
router.get('/field/reporting', requireWorkspaceAccess, async (req,res,next) => {
  const {db,actor} = context(req);
  if (!db || !actor) return res.render('field/reporting',{title:'Reporting', unavailable:true, items:[], previewItems: !req.app.locals.db ? reportPreview.history() : [], csrf:null});
  try { return res.render('field/reporting',{title:'Reporting', unavailable:false, items:await reports.listReports(db,actor), csrf:token(req), saved:req.query.saved === '1', deleted:req.query.deleted === '1'}); } catch (error) { return fail(error,res,next); }
});
async function form(req,res,next, input, errorMessage, status = 200) {
  try {
    const {db,actor} = context(req);
    const report = req.params.id ? await reports.getReport(db,actor,parseId(req.params.id)) : null;
    if (report && !['Submitted','Returned'].includes(report.report_status)) throw new reports.ReportError('This report can no longer be edited.',409);
    const options = await reports.projects(db,actor);
    const requestedProject = String(input?.return_project || req.query.project || '');
    const projectContext = /^[1-9]\d{0,9}$/.test(requestedProject) && options.some(option => String(option.project_id) === requestedProject) && (!report || String(report.project_id) === requestedProject) ? requestedProject : '';
    const values = input || report || (projectContext ? { project_id: projectContext } : {});
    return res.status(status).render('field/report-form',{title:report ? 'Edit report' : 'New report', report, values, options, csrf:token(req), errorMessage, reportingVersion:'5', operationId:randomUUID(), projectContext, currencyCode:'SBD'});
  } catch(error) { return fail(error,res,next); }
}
// Offline sync uses the same session token as the reporting form.
function validSyncToken(req,res,next) {
  const value=req.get('X-Report-CSRF');
  if (typeof value !== 'string' || !/^[a-f0-9]{64}$/.test(value) || typeof req.session.reportCsrf !== 'string' || !timingSafeEqual(Buffer.from(value,'hex'),Buffer.from(req.session.reportCsrf,'hex'))) return res.status(403).json({error:'Session expired. Sign in and try again.'});
  next();
}
function syncError(error,res) {
  if(error instanceof reports.ReportError || error.photoStatus) return res.status(error.status || error.photoStatus).json({error:error.message});
  console.error('Field sync failed:',error.code || error.name);
  return res.status(503).json({error:'Sync could not finish. Your report remains on this device.'});
}
// Sync uploads files in chunks so an interrupted connection can pick up again.
router.get('/field/reporting/sync/token',requireWorkspaceAccess,available,(req,res)=>res.json({csrf:token(req),offlineScope:fieldOfflineScope(req)}));
router.get('/field/reporting/sync/snapshot',requireWorkspaceAccess,available,async(req,res)=>{
  try {
    const {db,actor}=context(req); const after=req.query.after || '0';
    if(typeof after !== 'string' || !/^\d{1,10}$/.test(after) || Number(after)>2147483647) throw new reports.ReportError('Invalid sync cursor.');
    const rows=await db('field_report as r').join('field_report_detail as d','d.report_id','r.report_id').where('r.user_id',actor.id).where('r.report_id','>',Number(after)).orderBy('r.report_id').limit(51).select('r.report_id');
    const more=rows.length>50; const page=rows.slice(0,50); const records=await Promise.all(page.map(row=>reports.getReport(db,actor,row.report_id)));
    return res.json({scope:res.locals.productionAuth ? fieldOfflineScope(req) : 'local-demo',version:5,currencyCode:'SBD',projects:Number(after)===0 ? await reports.projects(db,actor) : [],reports:records,next:more ? page.at(-1).report_id : null});
  } catch(error) { return syncError(error,res); }
});
router.post('/field/reporting/sync/start',requireWorkspaceAccess,available,express.json({limit:'64kb'}),validSyncToken,async(req,res)=>{
  try {const {db,actor}=context(req);return res.json(await sync.start(db,actor,req.body,{requireEditPermission:Boolean(res.locals.productionAuth)}));} catch(error){return syncError(error,res);}
});
router.get('/field/reporting/sync/:operationId',requireWorkspaceAccess,available,async(req,res)=>{
  try {const {db,actor}=context(req);return res.json(await sync.status(db,actor,req.params.operationId));} catch(error){return syncError(error,res);}
});
router.put('/field/reporting/sync/:operationId/files/:file/chunks/:chunk',requireWorkspaceAccess,available,validSyncToken,express.raw({type:'application/octet-stream',limit:'512kb'}),async(req,res)=>{
  try {const {db,actor}=context(req); if(!/^\d+$/.test(req.params.file) || !/^\d+$/.test(req.params.chunk)) throw new reports.ReportError('Invalid upload part.'); await sync.upload(db,actor,req.params.operationId,Number(req.params.file),Number(req.params.chunk),req.body);return res.json({ok:true});} catch(error){return syncError(error,res);}
});
router.delete('/field/reporting/sync/:operationId',requireWorkspaceAccess,available,validSyncToken,async(req,res)=>{
  try {const {db,actor}=context(req);return res.json(await sync.cancel(db,actor,req.params.operationId));} catch(error){return syncError(error,res);}
});
router.post('/field/reporting/sync/:operationId/finish',requireWorkspaceAccess,available,express.json({limit:'4kb'}),validSyncToken,async(req,res)=>{
  try {const {db,actor}=context(req);const result=await sync.finish(db,actor,req.params.operationId,req.body,{storage:req.app.locals.photoStorage,requireEditPermission:Boolean(res.locals.productionAuth)});return res.status(result.conflict?409:200).json(result);} catch(error){return syncError(error,res);}
});
router.get('/field/reporting/offline-config',requireWorkspaceAccess,available,async (req,res,next)=>{ try { const {db,actor}=context(req); const [projects, summaries] = await Promise.all([reports.projects(db,actor), reports.listReports(db,actor)]); const records = await Promise.all(summaries.map(row => reports.getReport(db,actor,row.report_id))); return res.json({scope:res.locals.productionAuth ? fieldOfflineScope(req) : 'local-demo',version:5,currencyCode:'SBD',projects,reports:records}); } catch(error) { return fail(error,res,next); } });
router.get('/field/reporting/new',requireWorkspaceAccess,available,(req,res,next)=>form(req,res,next));
router.get('/field/reporting/:id/edit',requireWorkspaceAccess,available,(req,res,next)=>form(req,res,next));
// Online photo submissions also use the sync protocol so retries are safe.
async function saveOnlineWithPhotos(db,actor,id,body,files,storage) {
  // Use the same durable receipt and chunk protocol as offline sync. A browser
  // retry of the same form carries the same operation ID.
  const operationId=body.operation_id || randomUUID();
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(operationId)) throw new reports.ReportError('Invalid upload operation.');
  const previous=await db('field_sync_operation').where({operation_id:operationId,actor_id:actor.id,actor_source:actor.source}).first('manifest');
  const current=id && !previous ? await reports.getReport(db,actor,id) : null;
  const existing=previous ? previous.manifest.baseAttachmentIds : current ? current.attachments.map(file=>file.attachment_id) : [];
  const remove=body.remove_attachment === undefined ? [] : [].concat(body.remove_attachment).map(Number);
  if (remove.some(value=>!existing.includes(value))) throw new reports.ReportError('An attachment could not be found.',409);
  const manifest={operationId,action:id?'update':'create',serverId:id || null,baseVersion:id ? body.version : null,baseRevision:id ? (body.base_revision ?? null) : null,fields:body,baseAttachmentIds:existing,keptAttachmentIds:existing.filter(value=>!remove.includes(value)),files:files.map(file=>({kind:file.fieldname,name:file.originalname,type:file.mimetype || 'application/octet-stream',size:file.buffer.length,sha256:createHash('sha256').update(file.buffer).digest('hex')}))};
  const started=await sync.start(db,actor,manifest);
  if (started.completed) return started;
  try {
    const have=new Set(started.chunks.map(part=>`${part.file_index}:${part.chunk_index}`));
    for (let index=0;index<files.length;index++) {
      const buffer=files[index].buffer;
      for (let chunk=0;chunk<Math.ceil(buffer.length/sync.CHUNK_SIZE);chunk++) {
        if (!have.has(`${index}:${chunk}`)) await sync.upload(db,actor,operationId,index,chunk,buffer.subarray(chunk*sync.CHUNK_SIZE,Math.min(buffer.length,(chunk+1)*sync.CHUNK_SIZE)));
      }
    }
    const result=await sync.finish(db,actor,operationId,{}, {storage});
    if (result.conflict) throw new reports.ReportError('This report changed since you opened it. Reload it before editing.',409);
    return result;
  } catch (error) {
    if (error instanceof reports.ReportError && [400,409].includes(error.status)) {
      const cancelled=await sync.cancel(db,actor,operationId);
      if (cancelled.completed) return cancelled;
    }
    throw error;
  }
}
router.post(['/field/reporting','/field/reporting/:id/update'],requireWorkspaceAccess,available,(req,res,next) => {
  upload(req,res,async error => {
    if (error) return res.status(400).render('errors/message',{title:'Upload not saved',message:'Choose at most 10 files, each no larger than 10 MB. Please select the files again.'});
    if (!checkToken(req)) return res.status(403).send('Invalid request token. Reload the page and try again.');
    try {
      const {db,actor} = context(req); const id = req.params.id ? parseId(req.params.id) : null;
      const files=Object.values(req.files || {}).flat();
      const operationId=req.body.operation_id;
      const previous=typeof operationId==='string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(operationId) && await db('field_sync_operation').where({operation_id:operationId,actor_id:actor.id,actor_source:actor.source}).first('operation_id');
      if (res.locals.productionAuth || previous || files.some(file=>file.fieldname==='photos')) await saveOnlineWithPhotos(db,actor,id,req.body,files,req.app.locals.photoStorage);
      else await reports.saveReport(db,actor,id,req.body,files,{storage:req.app.locals.photoStorage});
      const project = String(req.body.return_project || '');
      return res.redirect(303, /^[1-9]\d{0,9}$/.test(project) && project === String(req.body.project_id) ? `/field/projects/${project}?saved=1` : '/field/reporting?saved=1');
    } catch(error) {
      if (error instanceof reports.ReportError && [400,409].includes(error.status)) return form(req,res,next,req.body,error.message + ' Please select any new files again.',error.status);
      return fail(error,res,next);
    }
  });
});
router.post('/field/reporting/:id/delete',requireWorkspaceAccess,available,async (req,res,next) => {
  if (!checkToken(req)) return res.status(403).send('Invalid request token. Reload the page and try again.');
  try { if (req.body.confirm !== 'yes') throw new reports.ReportError('Confirm deletion before continuing.'); const {db,actor}=context(req); const id=parseId(req.params.id); const report=await reports.getReport(db,actor,id); await reports.deleteReport(db,actor,id,req.body.version); const project=String(req.body.return_project || ''); return res.redirect(303,project === String(report.project_id) ? `/field/projects/${project}?deleted=1` : '/field/reporting?deleted=1'); } catch(error) { return fail(error,res,next); }
});
router.get(['/field/reporting/:id','/admin/field-reports/:id'],requireWorkspaceAccess,available,async (req,res,next)=>{
  try {
    const {db,actor}=context(req); const admin=req.path.toLowerCase().startsWith('/admin/');
    const report=await reports.getReport(db,actor,parseId(req.params.id),admin);
    if (req.user && admin && !['Submitted','Returned','Approved'].includes(report.report_status)) throw new reports.ReportError('This report could not be found.',404);
    const projectContext=!admin && String(req.query.project || '') === String(report.project_id) ? String(report.project_id) : '';
    res.render('field/report-detail',{title:'Report details',report,admin,csrf:token(req),projectContext});
  } catch(error) { return fail(error,res,next); }
});
// Check access before serving private photos or consent documents.
router.get(['/field/reporting/:id/attachments/:attachment','/admin/field-reports/:id/attachments/:attachment'],attachmentWorkspaceAccess,available,async (req,res,next)=>{
  try {
    const {db,actor}=context(req); const id=parseId(req.params.id);
    if (/^-[1-9]\d{0,9}$/.test(req.params.attachment)) {
      const photoId=parseId(req.params.attachment.slice(1));
      const photo=await db('photo as p').join('media_asset as m','m.media_id','p.media_id').where({'p.report_id':id,'p.photo_id':photoId}).first('m.storage_key');
      if(!photo || !await reports.privateAttachmentAccess(db,actor,id,'photo')) throw new reports.ReportError('This attachment could not be found.',404);
      const {url}=await (req.app.locals.photoStorage || createPhotoStorage()).signedLink(photo.storage_key, photo.storage_key.split('/')[1]);
      return res.set('Cache-Control','private, no-store').redirect(303,url);
    }
    const attachmentId=parseId(req.params.attachment); const file=await db('field_report_attachment').where({report_id:id,attachment_id:attachmentId}).first('kind','content_type'); if(!file || !await reports.privateAttachmentAccess(db,actor,id,file.kind)) throw new reports.ReportError('This attachment could not be found.',404); const content=await db('field_report_attachment').where({report_id:id,attachment_id:attachmentId}).first('content'); if(!content) throw new reports.ReportError('This attachment could not be found.',404); return res.set({'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','Content-Disposition':'attachment'}).type(file.content_type).send(content.content);
  } catch(error) { return fail(error,res,next); }
});
router.get('/admin/field-reports',requireWorkspaceAccess,available,async(req,res,next)=>{ try { const {db,actor}=context(req); const items=await reports.listReports(db,actor,true); res.render('admin/field-reports',{title:'Field reports',items:req.user ? items.filter(row=>['Submitted','Returned','Approved'].includes(row.report_status)) : items}); } catch(error) {return fail(error,res,next);} });
router.get('/admin/child-consent-forms',requireWorkspaceAccess,available,async(req,res,next)=>{
  try {
    const {db,actor}=context(req); if (!await reports.canListConsentForms(db,actor)) throw new reports.ReportError('An authorized account is required.',403); const search = typeof req.query.q === 'string' ? req.query.q.trim().slice(0,100) : '';
    const files = await reports.listConsentForms(db,search);
    const grouped = new Map();
    for (const file of files) {
      if (!grouped.has(file.report_id)) grouped.set(file.report_id,{...file, attachments:[]});
      grouped.get(file.report_id).attachments.push(file);
    }
    res.render('admin/child-consent-forms',{title:'Received child consent forms',items:[...grouped.values()],search});
  } catch(error) { return fail(error,res,next); }
});
module.exports=router;
