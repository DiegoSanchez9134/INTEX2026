(() => {
  'use strict';
  const database = 'srca-field-local-v1';
  const standalone = Boolean(document.querySelector('#offline-report-form'));
  const form = document.querySelector('#offline-report-form') || document.querySelector('.report-form');
  const container = document.querySelector('#local-reports');
  const params = new URLSearchParams(location.search);
  const serverPath = location.pathname.match(/^\/field\/reporting\/(\d+)(\/edit)?$/);
  let editing = null;
  let inlineSnapshot = null;
  try { const element = document.querySelector('#server-report-snapshot'); if (element) inlineSnapshot = JSON.parse(element.textContent); } catch { /* Ignore an unreadable snapshot. */ }
  function openDb() {
    return new Promise((resolve, reject) => {
      const request = indexedDB.open(database, 2);
      request.onupgradeneeded = () => { const db = request.result; if (!db.objectStoreNames.contains('reports')) db.createObjectStore('reports', { keyPath: 'id' }); if (!db.objectStoreNames.contains('settings')) db.createObjectStore('settings'); if (!db.objectStoreNames.contains('sync_jobs')) db.createObjectStore('sync_jobs', { keyPath: 'reportId' }); };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
      request.onblocked = () => reject(new Error('Local storage is blocked.'));
    });
  }
  async function transact(storeName, mode, operation) {
    const db = await openDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, mode); const request = operation(tx.objectStore(storeName));
      tx.oncomplete = () => { db.close(); resolve(request.result); };
      tx.onerror = () => { db.close(); reject(tx.error); };
      tx.onabort = () => { db.close(); reject(tx.error || new Error('Local save was cancelled.')); };
    });
  }
  const setting = key => transact('settings', 'readonly', store => store.get(key));
  const localReports = () => transact('reports', 'readonly', store => store.getAll());
  const localReport = id => transact('reports', 'readonly', store => store.get(id));
  function textNode(tag, text, className) { const el = document.createElement(tag); el.textContent = text; if (className) el.className = className; return el; }
  function localLink(id, view = 'detail') { return `/field-offline-shell.html?view=${view}&id=${encodeURIComponent(id)}`; }
  function serverToLocal(row) {
    const keys = ['project_id','visit_date','beneficiary_count','note','employee_count','hours_worked','monthly_revenue','students_assigned','students_attended','latitude','longitude'];
    const fields = Object.fromEntries(keys.map(key => [key, row[key] == null ? '' : String(row[key])]));
    if (row.child_consent_obtained) fields.child_consent_obtained = 'on';
    return {id:`server:${row.report_id}`, serverId:row.report_id, baseVersion:String(new Date(row.updated_at).getTime()), baseRevision:row.report_revision == null ? null : String(row.report_revision), baseFields:{...fields}, baseAttachmentIds:(row.attachments || []).map(file => file.attachment_id), projectName:row.project_name, projectPillar:row.pillar_name, fields, files:(row.attachments || []).map(file => ({kind:file.kind === 'photo' ? 'photos' : 'consent_files', name:file.file_name, serverAttachmentId:file.attachment_id})), createdAt:row.created_at, creatorName:row.created_by_verified ? [row.creator_first_name,row.creator_last_name].filter(Boolean).join(' ') || 'Staff account' : 'Local demo · unverified identity', savedAt:row.updated_at, status:row.report_status, localEdits:[]};
  }
  async function findReport(id) {
    const local = await localReport(id);
    if (local) return {record:local, unsynced:true};
    if (id.startsWith('server:')) {
      const reportId = id.slice(7);
      const [config, individual] = await Promise.all([setting('projects'),setting(`report:${reportId}`)]);
      const candidates = [(config?.reports || []).find(item => String(item.report_id) === reportId), individual, String(inlineSnapshot?.report_id) === reportId ? inlineSnapshot : null].filter(Boolean);
      const row = candidates.sort((a,b) => new Date(b.updated_at) - new Date(a.updated_at))[0];
      if (row) return {record:serverToLocal(row), unsynced:false};
    }
    return null;
  }
  async function saveLocal(record, expected, remove = false) {
    const db = await openDb();
    return new Promise((resolve,reject) => {
      const tx = db.transaction(['reports','sync_jobs'],'readwrite'); const store = tx.objectStore('reports');
      let conflict = false, syncing = false;
      const pending = tx.objectStore('sync_jobs').get(record.id);
      pending.onsuccess = () => {
        if (pending.result) { syncing = true; tx.abort(); return; }
        const read = store.get(record.id);
        read.onsuccess = () => {
          const current = read.result;
          if ((current?.revision || current?.savedAt || null) !== expected) { conflict = true; tx.abort(); return; }
          if (remove) store.delete(record.id); else store.put(record);
        };
      };
      tx.oncomplete = () => { db.close(); resolve(); };
      tx.onabort = tx.onerror = () => { db.close(); reject(new Error(conflict ? 'This local report changed in another tab. Reopen it before saving.' : syncing ? 'Finish syncing this report before editing or deleting it.' : 'Could not save the report on this device.')); };
    });
  }
  function download(file) {
    const url = URL.createObjectURL(file.blob); const anchor = document.createElement('a');
    anchor.href = url; anchor.download = file.name; anchor.click(); setTimeout(() => URL.revokeObjectURL(url), 60000);
  }
  function reportRow(report, unsynced) {
    const li = document.createElement('li');
    const link = document.createElement('a');
    link.href = unsynced ? localLink(report.id) : `/field/reporting/${report.serverId}`;
    link.append(textNode('strong', report.projectName));
    link.append(textNode('span', `${report.fields.visit_date} · ${unsynced ? (report.pendingDelete ? 'Unsynced · Deletion' : 'Unsynced') : report.status}`));
    li.append(link); return li;
  }
  async function renderReports() {
    if (!container) return;
    container.replaceChildren(textNode('h2', 'Unsynced reports'));
    try {
      const items = await localReports(); items.sort((a,b) => b.savedAt.localeCompare(a.savedAt));
      if (!items.length) container.append(textNode('p', 'No unsynced reports.'));
      else { const list = document.createElement('ul'); list.className = 'report-list'; items.forEach(item => list.append(reportRow(item,true))); container.append(list); }
      const editedIds = new Set(items.filter(item => item.serverId).map(item => String(item.serverId)));
      document.querySelectorAll('[data-server-report-id]').forEach(row => { row.hidden = editedIds.has(row.dataset.serverReportId); });
      const cached = document.querySelector('#cached-reports');
      if (cached) {
        const config = await setting('projects'); const rows = (config?.reports || []).filter(row => !editedIds.has(String(row.report_id)));
        cached.replaceChildren();
        if (!rows.length) cached.append(textNode('p','No reports yet.'));
        else { const list = document.createElement('ul'); list.className = 'report-list'; rows.forEach(row => list.append(reportRow(serverToLocal(row),false))); cached.append(list); }
      }
    } catch { container.append(textNode('p', 'Local reports could not be loaded.', 'local-error')); }
  }
  async function cacheProjects() {
    if (!navigator.onLine || standalone) return;
    const generation=window.fieldSnapshotGeneration || 0;
    try {
      const response = await fetch('/field/reporting/offline-config', { credentials:'same-origin', cache:'no-store' });
      if (!response.ok || !response.headers.get('content-type')?.includes('application/json')) return;
      const config = await response.json();
      if (config.scope !== 'local-demo' || config.version !== 5 || !Array.isArray(config.projects) || !Array.isArray(config.reports)) return;
      const previous=await setting('projects');
      if (previous?.completeSnapshot) return;
      if (generation !== (window.fieldSnapshotGeneration || 0)) return;
      await transact('settings', 'readwrite', store => store.put(config, 'projects'));
    } catch { /* Keep the last successfully stored snapshot. */ }
  }
  function showMessage(message) {
    let status = document.querySelector('#offline-error');
    if (!status) { status = document.createElement('p'); status.id = 'offline-error'; status.setAttribute('role','alert'); form.before(status); }
    status.className = 'local-error report-error'; status.textContent = message; status.hidden = false; status.scrollIntoView({block:'nearest'});
  }
  function displayError(target, message) { target.replaceChildren(textNode('p',message,'local-error')); }
  function showDetail(found) {
    const target = document.querySelector('#offline-detail'); target.hidden = false;
    if (!found) { displayError(target,'This report could not be found on this device.'); return; }
    const report = found.record;
    target.append(Object.assign(textNode('a','← All reports'), {href:'/field/reporting'}));
    target.append(textNode('h2',report.projectName));
    target.append(textNode('p',found.unsynced ? (report.pendingDelete ? 'Unsynced · Deletion' : 'Unsynced') : report.status,'report-status'));
    const sections = [ ['Visit overview',[['Visit date','visit_date'],['People served','beneficiary_count'],['Note','note']]], ['Business metrics',[['Employees','employee_count'],['Hours worked','hours_worked'],['Monthly revenue (SBD)','monthly_revenue']]], ['Location and consent',[['Latitude','latitude'],['Longitude','longitude'],['Child consent form received','child_consent_obtained']]] ];
    if (String(report.projectPillar || '').toLowerCase() === 'education' || report.fields.students_assigned || report.fields.students_attended) sections.splice(1,0,['Education',[['Students assigned','students_assigned'],['Attended school on visit date','students_attended']]]);
    for (const [title,fields] of sections) {
      const section = document.createElement('section'); section.className='report-section'; section.append(textNode('h3',title));
      for (const [label,key] of fields) { const value = key === 'child_consent_obtained' ? (report.fields[key] === 'on' ? 'Yes' : 'No') : report.fields[key] || 'Not provided'; const p = document.createElement('p'); p.append(textNode('strong',`${label}: `),document.createTextNode(value)); section.append(p); } target.append(section);
    }
    const section = document.createElement('section'); section.className='report-section'; section.append(textNode('h3','Attachments'));
    if (!report.files?.length) section.append(textNode('p','No attachments added.'));
    for (const file of report.files || []) {
      const line = document.createElement('p');
      if (file.blob) { const button = textNode('button',file.name,'local-file-button'); button.type='button'; button.addEventListener('click',()=>download(file)); line.append(button); }
      else if (navigator.onLine && file.serverAttachmentId && report.serverId) { const link=textNode('a',file.name); link.href=`/field/reporting/${report.serverId}/attachments/${file.serverAttachmentId}`; line.append(link); }
      else line.textContent = file.name;
      line.append(document.createTextNode(file.kind === 'photos' ? ' · Photo' : ' · Child consent form')); section.append(line);
    } target.append(section);
    const activity=document.createElement('section'); activity.className='report-section'; activity.append(textNode('h3','Report activity'));
    const created=new Date(report.createdAt || report.savedAt); activity.append(textNode('p',`Created by ${report.creatorName || 'Local demo · unverified identity'} · ${created.toLocaleString()}`));
    for (const edit of report.localEdits || []) activity.append(textNode('p',`Edited by Local demo · unverified identity · ${new Date(edit.editedAt).toLocaleString()}`));
    target.append(activity);
    if (report.pendingDelete) {
      const undo=textNode('button','Undo deletion','secondary'); undo.type='button';
      undo.addEventListener('click',async()=>{ try { if (report.hadUnsyncedBeforeDelete) await saveLocal({...report,pendingDelete:false,savedAt:new Date().toISOString(),revision:crypto.randomUUID()},report.revision || report.savedAt); else await saveLocal(report,report.revision || report.savedAt,true); location.assign('/field/reporting'); } catch (error) { alert(error.message); } }); target.append(undo);
    } else if (!report.serverId || ['Submitted','Returned'].includes(report.status)) {
      const edit=textNode('a','Edit report','button'); edit.href=localLink(report.id,'edit'); target.append(edit);
      const remove=textNode('button','Delete report','delete-button'); remove.type='button';
      remove.addEventListener('click',async()=>{
        if (!confirm(report.serverId ? 'Delete this report and its attachments?' : 'Delete this report and its attachments? This cannot be undone.')) return;
        try {
          if (report.serverId) await queueDelete(report.serverId);
          else await saveLocal(report,report.revision || report.savedAt,true);
          location.assign('/field/reporting');
        } catch (error) { alert(error.message || 'The report could not be deleted.'); }
      }); target.append(remove);
    }
  }
  async function showEditor(found) {
    const section = document.querySelector('#offline-editor'); section.hidden = false;
    const select = form.querySelector('[name=project_id]'); const config = await setting('projects');
    select.replaceChildren(new Option('Choose a project',''));
    for (const project of config?.projects || []) { const option=new Option(project.project_name,project.project_id); option.dataset.pillar=project.pillar_name || ''; select.add(option); }
    if (found) {
      editing = found.record;
      if (await transact('sync_jobs','readonly',store=>store.get(editing.id))) { displayError(section,'Finish syncing this report before editing it.'); return; }
      if (editing.pendingDelete) { displayError(section,'Undo the pending deletion before editing.'); return; }
      if (editing.serverId && !['Submitted','Returned'].includes(editing.status)) { displayError(section,'This report can no longer be edited.'); return; }
      if (![...select.options].some(option => option.value === String(editing.fields.project_id))) { const option=new Option(editing.projectName, editing.fields.project_id); option.dataset.pillar=editing.projectPillar || ''; select.add(option); }
      for (const [key,value] of Object.entries(editing.fields)) {
        const input = form.elements.namedItem(key); if (!input) continue;
        if (input.type === 'checkbox') input.checked = value === 'on'; else input.value = value;
      }
      select.disabled = Boolean(editing.serverId);
      const files = document.querySelector('#existing-files');
      if (editing.files?.length) files.append(textNode('p','Existing attachments'));
      (editing.files || []).forEach((file,index) => {
        const label = document.createElement('label'); label.className='check'; const input=document.createElement('input'); input.type='checkbox'; input.name='remove_file'; input.value=String(index);
        label.append(input,document.createTextNode(`Remove ${file.name} (${file.kind === 'photos' ? 'photo' : 'child consent'})`)); files.append(label);
      });
      editing.localExpected = found.unsynced ? (editing.revision || editing.savedAt) : null;
    } else if (params.get('view') === 'edit' || serverPath?.[2]) { displayError(section,'This report could not be found on this device.'); return; }
    select.dispatchEvent(new Event('change'));
    document.querySelector('#child-consent').dispatchEvent(new Event('change'));
  }
  async function queueDelete(serverId) {
    const found=await findReport(`server:${serverId}`);
    if (!found) throw new Error('This report could not be found on this device.');
    if (!['Submitted','Returned'].includes(found.record.status)) throw new Error('This report can no longer be deleted.');
    await saveLocal({...found.record,pendingDelete:true,hadUnsyncedBeforeDelete:found.unsynced,savedAt:new Date().toISOString(),revision:crypto.randomUUID()},found.unsynced ? (found.record.revision || found.record.savedAt) : null);
  }
  window.fieldQueueDelete = queueDelete;
  async function startStandalone() {
    const requestedId = params.get('id') || (serverPath ? `server:${serverPath[1]}` : null);
    const view = params.get('view') || (serverPath ? (serverPath[2] ? 'edit' : 'detail') : location.pathname === '/field/reporting/new' ? 'new' : 'list');
    const title = document.querySelector('#page-title');
    if (view === 'list') { document.querySelector('#offline-list').hidden=false; await renderReports(); return; }
    const found = requestedId ? await findReport(requestedId) : null;
    if (view === 'detail') { title.textContent='Report details'; showDetail(found); return; }
    title.textContent=view === 'edit' ? 'Edit report' : 'New report'; await showEditor(found);
  }
  if (standalone) {
    const checkbox=document.querySelector('#child-consent'), upload=document.querySelector('#consent-upload');
    const sync=()=>{upload.hidden=!checkbox.checked;upload.querySelector('input').disabled=!checkbox.checked;}; checkbox.addEventListener('change',sync);sync();
    document.querySelector('#get-location').addEventListener('click',()=>{
      const status=document.querySelector('#location-message'); if (!navigator.geolocation) {status.textContent='Location is unavailable.';return;}
      status.textContent='Finding location…'; navigator.geolocation.getCurrentPosition(pos=>{form.elements.latitude.value=pos.coords.latitude.toFixed(6);form.elements.longitude.value=pos.coords.longitude.toFixed(6);status.textContent='Location added.';},()=>{status.textContent='Location could not be found. Enter coordinates manually.';},{timeout:15000,maximumAge:0});
    });
  }
  if (form) form.addEventListener('submit', async event => {
    if (!standalone && navigator.onLine) return;
    event.preventDefault(); event.stopImmediatePropagation();
    const button = form.querySelector('[type=submit]'); button.disabled = true;
    try {
      let base = editing;
      if (!standalone && form.querySelector('[name=version]')) {
        const match=location.pathname.match(/\/field\/reporting\/(\d+)\/edit$/); const found=match && await findReport(`server:${match[1]}`);
        if (!found) throw new Error('This report could not be loaded from this device. Your changes have not been saved.');
        base=found.record; base.localExpected=found.unsynced ? (base.revision || base.savedAt) : null;
        if (base.pendingDelete) throw new Error('Undo the pending deletion before editing.');
        if (base.baseVersion !== form.querySelector('[name=version]').value) throw new Error('This report changed since it was opened. Reopen the local copy before saving.');
      }
      const data = new FormData(form); const fields = {};
      for (const [key,value] of data.entries()) if (typeof value === 'string' && !['csrf','version','base_revision','operation_id','remove_file','remove_attachment'].includes(key)) fields[key] = value;
      const project = form.querySelector('[name=project_id]');
      if (project?.disabled) fields.project_id=project.value;
      fields.note=(fields.note || '').trim(); if (!fields.note) throw new Error('Enter a short note.');
      if (Boolean(fields.latitude) !== Boolean(fields.longitude)) throw new Error('Enter both latitude and longitude, or leave both blank.');
      const removeIndexes=new Set(data.getAll('remove_file').map(Number)), removeServer=new Set(data.getAll('remove_attachment').map(Number));
      const files=(base?.files || []).filter((file,index)=>!removeIndexes.has(index) && !removeServer.has(file.serverAttachmentId));
      for (const input of form.querySelectorAll('input[type=file]')) if (!input.disabled) for (const file of input.files) {
        if (file.size > 10*1024*1024) throw new Error('Each file must be 10 MB or smaller.');
        if (!['image/jpeg','image/png','image/webp'].includes(file.type) && !(input.name === 'consent_files' && file.type === 'application/pdf')) throw new Error('Use JPEG, PNG, or WebP images; consent forms may also be PDFs.');
        files.push({kind:input.name,name:file.name,type:file.type,blob:file});
      }
      if (files.length > 10) throw new Error('Choose no more than 10 files in total.');
      const hasConsent=files.some(file=>file.kind==='consent_files');
      if (fields.child_consent_obtained === 'on' && !hasConsent) throw new Error('Please upload the child consent form in addition to any photos.');
      if (fields.child_consent_obtained !== 'on' && hasConsent) throw new Error('Select Obtained Child Consent Form or remove the consent document.');
      if (fields.students_assigned !== undefined && fields.students_attended !== undefined && fields.students_assigned !== '' && fields.students_attended !== '' && Number(fields.students_attended) > Number(fields.students_assigned)) throw new Error('Students who attended school cannot exceed the number assigned to the project.');
      const projectName=base?.projectName || project.selectedOptions[0].textContent;
      const projectPillar=base?.projectPillar || project.selectedOptions?.[0]?.dataset.pillar || '';
      const now=new Date().toISOString();
      const report={...(base || {}),id:base?.id || crypto.randomUUID(),scope:'local-demo',revision:crypto.randomUUID(),fields,projectName,projectPillar,files,createdAt:base?.createdAt || base?.savedAt || now,savedAt:now,localEdits:base ? [...(base.localEdits || []),{editedAt:now,actorSource:'demo'}] : []};
      delete report.localExpected;
      await saveLocal(report,base?.localExpected || null);
      location.assign('/field/reporting');
    } catch (error) { showMessage(error.message || 'Could not save on this device. Check storage space and try again.'); }
    finally { button.disabled = false; }
  });
  window.fieldLocal = {openDb,transact,localReports,renderReports,serverToLocal};
  if (inlineSnapshot?.report_id) transact('settings','readwrite',store=>store.put(inlineSnapshot,`report:${inlineSnapshot.report_id}`)).catch(()=>{});
  if (!standalone && 'serviceWorker' in navigator) navigator.serviceWorker.register('/field-service-worker.js').catch(()=>{});
  if (navigator.storage?.persist) navigator.storage.persist().catch(()=>{});
  if (standalone) startStandalone().catch(()=>displayError(document.querySelector('#offline-editor'),'Reports could not be loaded on this device.'));
  else { cacheProjects(); renderReports(); }
})();
