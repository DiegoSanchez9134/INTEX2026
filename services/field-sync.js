const { createHash } = require('node:crypto');
const { ReportError, parseReport, saveReport, deleteReport, getReport, projects } = require('./field-reports');
const { syncPhotoKey } = require('./photo-storage');
const CHUNK_SIZE = 512 * 1024;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const idNumber = n => Number.isSafeInteger(n) && n > 0 && n <= 2147483647;
const attachmentId = n => Number.isSafeInteger(n) && n !== 0 && Math.abs(n) <= 2147483647;
const hash = input => createHash('sha256').update(input).digest('hex');
// The manifest describes the report and files before any chunks are uploaded.
function parseManifest(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input) || !UUID.test(input.operationId || '') || !['create','update','delete'].includes(input.action)) throw new ReportError('Invalid sync operation.');
  if ((input.action === 'create' && input.serverId != null) || (input.action !== 'create' && !idNumber(input.serverId))) throw new ReportError('Invalid report identifier.');
  if (input.baseRevision != null && (typeof input.baseRevision !== 'string' || !/^\d{1,19}$/.test(input.baseRevision))) throw new ReportError('Invalid report revision.');
  if (input.action !== 'create' && (typeof input.baseVersion !== 'string' || !/^\d{1,16}$/.test(input.baseVersion))) throw new ReportError('Invalid report version.');
  if (!Array.isArray(input.files) || input.files.length > 10 || !Array.isArray(input.baseAttachmentIds) || !Array.isArray(input.keptAttachmentIds) || input.baseAttachmentIds.length > 10 || input.keptAttachmentIds.length > 10 || [...input.baseAttachmentIds,...input.keptAttachmentIds].some(n => !attachmentId(n))) throw new ReportError('Invalid report attachments.');
  if (new Set(input.baseAttachmentIds).size !== input.baseAttachmentIds.length || new Set(input.keptAttachmentIds).size !== input.keptAttachmentIds.length || input.keptAttachmentIds.some(n => !input.baseAttachmentIds.includes(n))) throw new ReportError('Invalid existing attachments.');
  if (input.action === 'create' && (input.baseAttachmentIds.length || input.keptAttachmentIds.length)) throw new ReportError('New reports cannot reference existing attachments.');
  if (input.action === 'delete' && input.files.length) throw new ReportError('Deleted reports cannot have new uploads.');
  const files = input.files.map(file => {
    if (!file || !['photos','consent_files'].includes(file.kind) || typeof file.name !== 'string' || !file.name || file.name.length > 180 || typeof file.type !== 'string' || file.type.length > 100 || !Number.isSafeInteger(file.size) || file.size < 1 || file.size > 10*1024*1024) throw new ReportError('Invalid upload details.');
    if (file.sha256 !== undefined && (typeof file.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(file.sha256))) throw new ReportError('Invalid upload digest.');
    return {kind:file.kind,name:file.name,type:file.type,size:file.size,...(file.sha256 === undefined ? {} : {sha256:file.sha256})};
  });
  const fields = {};
  if (input.action !== 'delete') {
    if (!input.fields || typeof input.fields !== 'object' || Array.isArray(input.fields)) throw new ReportError('Invalid report fields.');
    for (const key of ['project_id','visit_date','beneficiary_count','note','employee_count','hours_worked','monthly_revenue','students_assigned','students_attended','latitude','longitude','child_consent_obtained','preserve_child_consent','report_type','expense_currency','expense_items']) {
      const value = input.fields[key];
      if (value !== undefined) { if (typeof value !== 'string' || value.length > (key === 'expense_items' ? 16384 : 2000)) throw new ReportError('Invalid report fields.'); fields[key]=value; }
    }
    parseReport(fields);
  }
  return {operationId:input.operationId.toLowerCase(),action:input.action,serverId:input.serverId || null,baseVersion:input.action === 'create' ? null : input.baseVersion,baseRevision:input.action === 'create' ? null : (input.baseRevision ?? null),fields,baseAttachmentIds:input.baseAttachmentIds,keptAttachmentIds:input.keptAttachmentIds,files};
}
// Every sync operation belongs to the user who started it.
async function ownedOperation(db, actor, operationId, lock = false) {
  if (!UUID.test(operationId || '')) throw new ReportError('Invalid sync operation.');
  let q = db('field_sync_operation').where({operation_id:operationId.toLowerCase(),actor_id:actor.id,actor_source:actor.source});
  if (lock) q = q.forUpdate();
  const row = await q.first(); if (!row) throw new ReportError('Sync operation not found.',404); return row;
}
// Starting again with the same operation ID lets a retry find its previous progress.
async function start(db,actor,input,options = {}) {
  const manifest=parseManifest(input); const digest=hash(JSON.stringify(manifest));
  if (options.requireEditPermission && manifest.action !== 'create' && !await require('./access-control').hasPermission(db,actor.id,'Edit own drafts')) throw new ReportError('Permission to edit your reports is required.',403);
  await db.transaction(async trx => {
    await trx('field_sync_operation').insert({operation_id:manifest.operationId,actor_id:actor.id,actor_source:actor.source,manifest:JSON.stringify(manifest),manifest_hash:digest}).onConflict('operation_id').ignore();
    const row=await ownedOperation(trx,actor,manifest.operationId,true);
    if (row.manifest_hash !== digest) throw new ReportError('The sync operation does not match the original request.',409);
    if (!row.completed && manifest.action !== 'delete' && !row.reserved_report_id) {
      const sequence = await trx.raw("SELECT nextval(pg_get_serial_sequence('public.field_report', 'report_id')) AS report_id");
      const reserved = Number(sequence.rows[0].report_id);
      if (!idNumber(reserved)) throw new ReportError('Could not reserve a report number.',503);
      await trx('field_sync_operation').where('operation_id',manifest.operationId).update({reserved_report_id:reserved});
    }
  });
  return status(db,actor,manifest.operationId);
}
async function status(db,actor,id) {
  const op=await ownedOperation(db,actor,id);
  if(op.completed) return {completed:true,...op.result};
  const chunks=await db('field_sync_chunk').select('file_index','chunk_index').where('operation_id',id).orderBy(['file_index','chunk_index']);
  return {completed:false,chunks};
}
// Store each chunk as it arrives so uploads can resume after a lost connection.
async function upload(db,actor,id,fileIndex,chunkIndex,content) {
  if (!Number.isSafeInteger(fileIndex) || !Number.isSafeInteger(chunkIndex) || fileIndex < 0 || chunkIndex < 0 || !Buffer.isBuffer(content)) throw new ReportError('Invalid upload part.');
  return db.transaction(async trx => {
    const op=await ownedOperation(trx,actor,id,true); if(op.completed) return;
    const file=op.manifest.files[fileIndex]; if(!file) throw new ReportError('Upload file not found.',404);
    const total=Math.ceil(file.size/CHUNK_SIZE); const expected=chunkIndex === total-1 ? file.size-(total-1)*CHUNK_SIZE : CHUNK_SIZE;
    if(chunkIndex>=total || content.length!==expected) throw new ReportError('Invalid upload part size.');
    const digest=hash(content); const existing=await trx('field_sync_chunk').where({operation_id:id,file_index:fileIndex,chunk_index:chunkIndex}).first('chunk_hash');
    if(existing && existing.chunk_hash!==digest) throw new ReportError('An upload part differs from the original.',409);
    if(!existing) await trx('field_sync_chunk').insert({operation_id:id,file_index:fileIndex,chunk_index:chunkIndex,chunk_hash:digest,content});
  });
}
// Put the chunks back together and check for report conflicts before saving.
async function finish(db,actor,id,resolution,options = {}) {
  return db.transaction(async trx => {
    const op=await ownedOperation(trx,actor,id,true); if(op.completed) return op.result;
    const m=op.manifest;
    if (options.requireEditPermission && m.action !== 'create' && !await require('./access-control').hasPermission(trx,actor.id,'Edit own drafts')) throw new ReportError('Permission to edit your reports is required.',403);
    let current;
    if(m.action!=='create') {
      await trx('field_report').where('report_id',m.serverId).forUpdate().first('report_id');
      try { current=await getReport(trx,actor,m.serverId); }
      catch(error) { if(error instanceof ReportError && error.status===404) return {conflict:true,reason:'missing',current:null}; throw error; }
      const allowed=await projects(trx,actor); if(!allowed.some(project=>project.project_id===current.project_id)) throw new ReportError('You no longer have access to this project.',403);
      const currentVersion=String(current.updated_at.getTime());
      if(!['Submitted','Returned'].includes(current.report_status)) return {conflict:true,reason:'locked',current};
      const currentRevision=String(current.report_revision);
      if((m.baseRevision === null || currentRevision!==m.baseRevision) && (!resolution || resolution.choice!=='local' || resolution.expectedRevision!==currentRevision)) return {conflict:true,reason:'changed',current};
      const currentIds=new Set(current.attachments.map(file=>file.attachment_id));
      if(m.action==='update' && m.keptAttachmentIds.some(attachment => !currentIds.has(attachment))) return {conflict:true,reason:'attachment_missing',current};
    }
    const files=[];
    for(let i=0;i<m.files.length;i++) {
      const file=m.files[i]; const parts=await trx('field_sync_chunk').where({operation_id:id,file_index:i}).orderBy('chunk_index');
      const count=Math.ceil(file.size/CHUNK_SIZE);
      if(parts.length!==count || parts.some((part,index)=>part.chunk_index!==index)) throw new ReportError('Some upload parts are missing. Resume syncing.',409);
      const buffer=Buffer.concat(parts.map(part=>part.content)); if(buffer.length!==file.size) throw new ReportError('The upload is incomplete.',409);
      if(file.sha256 && hash(buffer)!==file.sha256) throw new ReportError('The uploaded file does not match the original.',409);
      files.push({fieldname:file.kind,originalname:file.name,mimetype:file.type,buffer});
    }
    let reportId=m.serverId;
    if(m.action==='delete') await deleteReport(trx,actor,m.serverId,String(current.updated_at.getTime()));
    else {
      const fields={...m.fields};
      if(current) { fields.version=String(current.updated_at.getTime()); fields.remove_attachment=m.baseAttachmentIds.filter(n=>!m.keptAttachmentIds.includes(n)).map(String); }
      reportId=await saveReport(trx,actor,m.serverId,fields,files,{storage:options.storage,operationId:id,reservedReportId:op.reserved_report_id});
    }
    const result={reportId,action:m.action,report:m.action==='delete' ? null : await getReport(trx,actor,reportId)};
    await trx('field_sync_operation').where('operation_id',id).update({completed:true,result:JSON.stringify(result),completed_at:trx.fn.now()});
    await trx('field_sync_chunk').where('operation_id',id).delete();
    return result;
  });
}
// Canceling clears an unfinished upload without changing the report.
async function cancel(db,actor,id) {
  return db.transaction(async trx => {
    const op=await ownedOperation(trx,actor,id,true);
    if(op.completed) return {completed:true,...op.result};
    const reportIds = [...new Set([op.reserved_report_id, op.manifest.serverId].filter(Boolean))];
    for (const reportId of reportIds) {
      const keys=op.manifest.files.map((file,index)=>file.kind==='photos' ? {storage_key:syncPhotoKey(reportId,id,index)} : null).filter(Boolean);
      if (keys.length) await trx('field_photo_cleanup').insert(keys).onConflict('storage_key').ignore();
    }
    await trx('field_sync_operation').where('operation_id',id).delete();
    return {completed:false,cancelled:true};
  });
}
module.exports={CHUNK_SIZE,parseManifest,start,status,upload,finish,cancel};
