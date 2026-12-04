(() => {
  'use strict';
  const standalone = Boolean(document.querySelector('#offline-report-form'));
  const form = document.querySelector('#offline-report-form') || document.querySelector('.report-form');
  const container = document.querySelector('#local-reports');
  const params = new URLSearchParams(location.search);
  const scope = window.fieldSession?.scope || null;
  const database = scope ? `srca-field-local-v2-${scope}` : null;
  const serverPath = location.pathname.match(/^\/field\/reporting\/(\d+)(\/edit)?$/);
  const projectPath = location.pathname.match(/^\/field\/projects\/(\d+)$/);
  const projectId = projectPath?.[1] || (/^[1-9]\d{0,9}$/.test(params.get('project') || '') ? params.get('project') : '');
  const backToReports = () => projectId ? `/field/projects/${projectId}` : '/field/reporting';
  let editing = null;
  let inlineSnapshot = null;
  try { const element = document.querySelector('#server-report-snapshot'); if (element) inlineSnapshot = JSON.parse(element.textContent); } catch { /* Ignore an unreadable snapshot. */ }
  // Reports and files stay in the browser until the worker can sync them.
  function openDb() {
    return new Promise((resolve, reject) => {
      if (!database || !window.fieldSession.isCurrent(scope)) { reject(new Error('Sign in to access reports saved on this device.')); return; }
      const request = indexedDB.open(database, 2);
      request.onupgradeneeded = () => { const db = request.result; if (!db.objectStoreNames.contains('reports')) db.createObjectStore('reports', { keyPath: 'id' }); if (!db.objectStoreNames.contains('settings')) db.createObjectStore('settings'); if (!db.objectStoreNames.contains('sync_jobs')) db.createObjectStore('sync_jobs', { keyPath: 'reportId' }); };
      request.onsuccess = () => {
        if (!window.fieldSession.isCurrent(scope)) { request.result.close(); reject(new Error('The signed-in account changed.')); return; }
        resolve(request.result);
      };
      request.onerror = () => reject(request.error);
      request.onblocked = () => reject(new Error('Local storage is blocked.'));
    });
  }
  async function transact(storeName, mode, operation) {
    const db = await openDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, mode); const request = operation(tx.objectStore(storeName));
      tx.oncomplete = () => { db.close(); if (!window.fieldSession.isCurrent(scope)) reject(new Error('The signed-in account changed.')); else resolve(request.result); };
      tx.onerror = () => { db.close(); reject(tx.error); };
      tx.onabort = () => { db.close(); reject(tx.error || new Error('Local save was cancelled.')); };
    });
  }
  const setting = key => transact('settings', 'readonly', store => store.get(key));
  const localReports = () => transact('reports', 'readonly', store => store.getAll());
  const localReport = id => transact('reports', 'readonly', store => store.get(id));
  function textNode(tag, text, className) { const el = document.createElement(tag); el.textContent = text; if (className) el.className = className; return el; }
  function localLink(id, view = 'detail') { return `/field-offline-shell.html?view=${view}&id=${encodeURIComponent(id)}${projectId ? `&project=${projectId}` : ''}`; }
  // Turn a server report into the format used by the offline views.
  function serverToLocal(row) {
    const keys = ['project_id','visit_date','beneficiary_count','note','employee_count','hours_worked','monthly_revenue','students_assigned','students_attended','latitude','longitude','report_type','expense_currency'];
    const fields = Object.fromEntries(keys.map(key => [key, row[key] == null ? '' : String(row[key])]));
    fields.report_type = row.report_type || 'general';
    fields.expense_items = JSON.stringify(row.expense_items || []);
    if (row.child_consent_obtained) fields.child_consent_obtained = 'on';
    return {id:`server:${row.report_id}`, serverId:row.report_id, baseVersion:String(new Date(row.updated_at).getTime()), baseRevision:row.report_revision == null ? null : String(row.report_revision), baseFields:{...fields}, baseAttachmentIds:(row.attachments || []).map(file => file.attachment_id), projectName:row.project_name, projectPillar:row.pillar_name, fields, files:(row.attachments || []).map(file => ({kind:file.kind === 'photo' ? 'photos' : 'consent_files', name:file.file_name, serverAttachmentId:file.attachment_id})), createdAt:row.created_at, creatorName:row.created_by_verified ? [row.creator_first_name,row.creator_last_name].filter(Boolean).join(' ') || 'Staff account' : 'Local demo · unverified identity', savedAt:row.updated_at, status:row.report_status, serverEdits:row.edits || [], reviews:row.reviews || [], localEdits:[]};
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
  // Save local edits with a version check so another tab does not overwrite them.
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
  function reportRow(report, unsynced, submitter) {
    const li = document.createElement('li');
    const link = document.createElement('a');
    link.href = unsynced ? localLink(report.id) : `/field/reporting/${report.serverId}${projectId ? `?project=${projectId}` : ''}`;
    if (projectId && !unsynced) {
      link.append(textNode('strong', submitter ? `Submitted by ${submitter}` : 'Submitter unknown'),
        textNode('span', `${report.fields.visit_date} · ${report.status}`));
    } else {
      link.append(textNode('strong', report.projectName));
      link.append(textNode('span', `${report.fields.report_type === 'financial' ? 'Financial · ' : ''}${report.fields.visit_date} · ${unsynced ? (report.pendingDelete ? 'Unsynced · Deletion' : 'Unsynced') : report.status}`));
    }
    li.append(link); return li;
  }
  // Show saved reports alongside anything still waiting to sync.
  async function renderReports() {
    if (!container) return;
    container.replaceChildren(textNode('h2', 'Unsynced reports'));
    try {
      const items = (await localReports()).filter(item => !projectId || String(item.fields?.project_id) === projectId); items.sort((a,b) => b.savedAt.localeCompare(a.savedAt));
      if (!items.length) container.append(textNode('p', 'No unsynced reports.'));
      else { const list = document.createElement('ul'); list.className = 'report-list'; items.forEach(item => list.append(reportRow(item,true))); container.append(list); }
      const editedIds = new Set(items.filter(item => item.serverId).map(item => String(item.serverId)));
      document.querySelectorAll('[data-server-report-id]').forEach(row => { row.hidden = editedIds.has(row.dataset.serverReportId); });
      const cached = document.querySelector('#cached-reports');
      if (cached) {
        const config = await setting('projects'); const rows = (config?.reports || []).filter(row => (!projectId || String(row.project_id) === projectId) && !editedIds.has(String(row.report_id)));
        cached.replaceChildren();
        if (!rows.length) cached.append(textNode('p','No reports yet.'));
        else { const list = document.createElement('ul'); list.className = 'report-list'; rows.forEach(row => {
          const submitter = row.created_by_verified && [row.creator_first_name, row.creator_last_name].filter(Boolean).join(' ').trim();
          list.append(reportRow(serverToLocal(row), false, submitter));
        }); cached.append(list); }
      }
    } catch { container.append(textNode('p', 'Local reports could not be loaded.', 'local-error')); }
  }
  // Keep project choices and report snapshots available when the connection drops.
  async function cacheProjects() {
    if (!navigator.onLine || standalone) return;
    const generation=window.fieldSnapshotGeneration || 0;
    try {
      const response = await fetch('/field/reporting/offline-config', { credentials:'same-origin', cache:'no-store' });
      if (!response.ok || !response.headers.get('content-type')?.includes('application/json')) return;
      const config = await response.json();
      if (![scope, 'local-demo'].includes(config.scope) || config.version !== 5 || !Array.isArray(config.projects) || !Array.isArray(config.reports) || !window.fieldSession.isCurrent(scope)) return;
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
  // Build the offline detail and edit screens from the saved local record.
  function showDetail(found) {
    const target = document.querySelector('#offline-detail'); target.hidden = false;
    if (!found) { displayError(target,'This report could not be found on this device.'); return; }
    const report = found.record;
    const reportProject = report.fields.project_id;
    const back = textNode('a', '← Back to project', 'field-projects-back');
    back.href = `/field/projects/${encodeURIComponent(reportProject)}`;
    target.append(back);
    const article = textNode('article', '', 'report-detail');
    const header = textNode('header', '', 'report-summary');
    const meta = textNode('div', '', 'report-summary-meta');
    meta.append(textNode('p', report.serverId ? `${report.fields.report_type === 'financial' ? 'FINANCIAL REPORT' : 'FIELD REPORT'} · #${report.serverId}` : (report.fields.report_type === 'financial' ? 'FINANCIAL REPORT' : 'FIELD REPORT'), 'report-kicker'),
      textNode('span', found.unsynced ? (report.pendingDelete ? 'Unsynced · Deletion' : 'Unsynced') : report.status, 'report-status'));
    header.append(meta, textNode('h2', report.projectName));
    article.append(header);
    const sheet = textNode('div', '', 'report-sheet'); article.append(sheet); target.append(article);
    const section = title => { const el = textNode('section', '', 'report-section'); el.append(textNode('h3', title)); sheet.append(el); return el; };
    const facts = (el, rows, stacked = false) => {
      const list = textNode('dl', '', 'report-facts');
      if (stacked) list.classList.add('report-facts--stacked');
      for (const [label, value] of rows) { const row = document.createElement('div'); row.append(textNode('dt', label), textNode('dd', value === '' || value == null ? 'Not provided' : String(value))); list.append(row); }
      el.append(list);
    };
    const dateText = value => { const date = new Date(value); return Number.isNaN(date.getTime()) ? '' : date.toLocaleString(); };
    if (report.reviews?.length) {
      const reviews = section('Board review');
      for (const review of report.reviews) {
        const item = textNode('article', '', 'report-review-note');
        item.append(textNode('strong', review.review_status === 'Returned' ? 'Sent back for revision' : review.review_status));
        if (review.review_notes) item.append(textNode('p', review.review_notes));
        if (review.review_date) item.append(textNode('small', dateText(review.review_date)));
        reviews.append(item);
      }
    }
    const isFinancial = report.fields.report_type === 'financial';
    const overview = section(isFinancial ? 'Report details' : 'Visit overview');
    facts(overview, isFinancial ? [['Report date', report.fields.visit_date]] : [['Visit date', report.fields.visit_date], ['People served', report.fields.beneficiary_count]]);
    if (!isFinancial) { const note = textNode('div', '', 'report-note-group');
    note.append(textNode('h4', 'Visit note'), textNode('p', report.fields.note || 'Not provided', 'report-note')); overview.append(note); }
    if (!isFinancial && (String(report.projectPillar || '').toLowerCase() === 'education' || report.fields.students_assigned || report.fields.students_attended)) {
      facts(section('Education'), [['Students assigned', report.fields.students_assigned], ['Attended school on visit date', report.fields.students_attended]]);
    }
    if (!isFinancial) {
    facts(section('Business metrics'), [['Employees', report.fields.employee_count], ['Hours worked', report.fields.hours_worked], ['Monthly revenue', report.fields.monthly_revenue === '' || report.fields.monthly_revenue == null ? '' : `SBD ${report.fields.monthly_revenue}`]]);
    const coordinates = report.fields.latitude === '' || report.fields.latitude == null ? '' : `${report.fields.latitude}, ${report.fields.longitude}`;
    facts(section('Location and consent'), [['GPS coordinates', coordinates], ['Child consent form received', report.fields.child_consent_obtained === 'on' ? 'Yes' : 'No']], true);
    }
    {
      let expenses = []; try { expenses = JSON.parse(report.fields.expense_items || '[]'); } catch {}
      const expensesSection = section('Expenses');
      const list = textNode('dl', '', 'expense-summary'); let cents = 0;
      for (const item of expenses) { const row = document.createElement('div'); const parts = String(item.amount).split('.'); cents += Number(parts[0]) * 100 + Number((parts[1] || '').padEnd(2, '0')); row.append(textNode('dt', item.name), textNode('dd', `${report.fields.expense_currency || 'SBD'} ${Number(item.amount).toFixed(2)}`)); list.append(row); }
      const row = textNode('div', '', 'expense-summary-total'); row.append(textNode('dt', 'Total'), textNode('dd', `${report.fields.expense_currency || 'SBD'} ${(cents / 100).toFixed(2)}`)); list.append(row); expensesSection.append(list);
    }
    const attachments = section(isFinancial ? 'Receipts' : 'Attachments');
    attachments.querySelector('h3').append(document.createTextNode(' '), textNode('span', String(report.files?.length || 0), 'report-count'));
    if (!report.files?.length) attachments.append(textNode('p', 'No attachments added.', 'report-muted'));
    else {
      const list = textNode('ul', '', 'report-files');
      for (const file of report.files) {
        const item = document.createElement('li'); let control;
        if (file.blob) { control = textNode('button', '', 'local-file-button'); control.type = 'button'; control.addEventListener('click', () => download(file)); }
        else if (navigator.onLine && file.serverAttachmentId && report.serverId) { control = document.createElement('a'); control.href = `/field/reporting/${report.serverId}/attachments/${file.serverAttachmentId}`; }
        else control = textNode('span', '', 'report-file-static');
        const label = document.createElement('span'); label.append(textNode('strong', file.name), textNode('small', file.kind === 'photos' ? (isFinancial ? 'Receipt' : 'Photo') : 'Child consent form')); control.append(label);
        if (file.blob || control.tagName === 'A') { const icon = textNode('span', '↓'); icon.setAttribute('aria-hidden', 'true'); control.append(icon); }
        item.append(control); list.append(item);
      }
      attachments.append(list);
    }
    const activity = section('Report activity');
    const created = textNode('p', '', 'report-activity');
    created.append(textNode('strong', 'Created by'), document.createElement('br'), document.createTextNode(report.creatorName || 'Local demo · unverified identity'), document.createElement('br'), textNode('span', dateText(report.createdAt || report.savedAt)));
    activity.append(created);
    const edits = [...(report.serverEdits || []).map(edit => ({name: edit.actor_source === 'verified' ? [edit.first_name, edit.last_name].filter(Boolean).join(' ') || 'Staff account' : 'Local demo · unverified identity', date: edit.edited_at})), ...(report.localEdits || []).map(edit => ({name:'Local demo · unverified identity', date:edit.editedAt}))];
    if (edits.length) {
      activity.append(textNode('h4', 'Edits')); const list = textNode('ul', '', 'report-activity-list');
      for (const edit of edits) { const item = document.createElement('li'); item.append(textNode('strong', edit.name), document.createElement('br'), textNode('span', dateText(edit.date))); list.append(item); }
      activity.append(list);
    } else activity.append(textNode('p', 'No recorded edits.', 'report-muted'));
    const actions = textNode('div', '', 'report-actions'); target.append(actions);
    if (report.pendingDelete) {
      const undo=textNode('button','Undo deletion','secondary'); undo.type='button';
      undo.addEventListener('click',async()=>{ try { if (report.hadUnsyncedBeforeDelete) await saveLocal({...report,pendingDelete:false,savedAt:new Date().toISOString(),revision:crypto.randomUUID()},report.revision || report.savedAt); else await saveLocal(report,report.revision || report.savedAt,true); location.assign(backToReports()); } catch (error) { alert(error.message); } }); actions.append(undo);
    } else if (!report.serverId || ['Submitted','Returned'].includes(report.status)) {
      const edit=textNode('a','Edit report','button'); edit.href=localLink(report.id,'edit'); actions.append(edit);
      const remove=textNode('button','Delete report','delete-button'); remove.type='button';
      remove.addEventListener('click',async()=>{
        if (!confirm(report.serverId ? 'Delete this report and its attachments?' : 'Delete this report and its attachments? This cannot be undone.')) return;
        try {
          if (report.serverId) await queueDelete(report.serverId);
          else await saveLocal(report,report.revision || report.savedAt,true);
          location.assign(backToReports());
        } catch (error) { alert(error.message || 'The report could not be deleted.'); }
      }); actions.append(remove);
    }
  }
  async function showEditor(found) {
    const section = document.querySelector('#offline-editor'); section.hidden = false;
    const select = form.querySelector('[name=project_id]'); const config = await setting('projects');
    select.replaceChildren(new Option('Choose a project',''));
    const currency = document.querySelector('#expense-currency'); currency.value = config?.currencyCode || 'SBD';
    document.querySelectorAll('.expense-currency').forEach(el => { el.textContent = currency.value; });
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
      document.querySelector('#report-type').disabled = true;
      window.fieldReportType?.loadRows();
      document.querySelector('#report-type').dispatchEvent(new Event('change'));
      document.querySelectorAll('.expense-currency').forEach(el => { el.textContent = currency.value; });
      const files = document.querySelector('#existing-files');
      if (editing.files?.length) files.append(textNode('p','Existing attachments'));
      (editing.files || []).forEach((file,index) => {
        const label = document.createElement('label'); label.className='check'; const input=document.createElement('input'); input.type='checkbox'; input.name='remove_file'; input.value=String(index);
        label.append(input,document.createTextNode(`Remove ${file.name} (${file.kind === 'photos' ? (editing.fields.report_type === 'financial' ? 'receipt' : 'photo') : 'child consent'})`)); files.append(label);
      });
      editing.localExpected = found.unsynced ? (editing.revision || editing.savedAt) : null;
    } else if (params.get('view') === 'edit' || serverPath?.[2]) { displayError(section,'This report could not be found on this device.'); return; }
    if (!found && projectId && [...select.options].some(option => option.value === projectId)) { select.value = projectId; select.disabled = true; }
    if (projectId) document.querySelectorAll('#offline-editor > p a, #offline-editor form > a').forEach(link => { link.href = backToReports(); });
    select.dispatchEvent(new Event('change'));
    if (!found) { const date = form.elements.visit_date; if (!date.value) { const now = new Date(); date.value = [now.getFullYear(), String(now.getMonth() + 1).padStart(2, '0'), String(now.getDate()).padStart(2, '0')].join('-'); } }
  }
  // A server report is queued for deletion until the next successful sync.
  async function queueDelete(serverId) {
    const found=await findReport(`server:${serverId}`);
    if (!found) throw new Error('This report could not be found on this device.');
    if (!['Submitted','Returned'].includes(found.record.status)) throw new Error('This report can no longer be deleted.');
    await saveLocal({...found.record,pendingDelete:true,hadUnsyncedBeforeDelete:found.unsynced,savedAt:new Date().toISOString(),revision:crypto.randomUUID()},found.unsynced ? (found.record.revision || found.record.savedAt) : null);
  }
  window.fieldQueueDelete = queueDelete;
  async function startStandalone() {
    if (location.pathname === '/field' || projectPath) {
      const snapshot = await setting('field-projects');
      const current = snapshot?.current || [], past = snapshot?.past || [];
      if (!projectPath) {
        document.querySelector('#page-title').textContent='My projects';
        const target = document.querySelector('#offline-home'); target.hidden = false;
        const isPast = params.get('tab') === 'past';
        const nav = document.createElement('nav'); nav.className = 'offline-project-tabs';
        for (const [label, href, active] of [['Current','/field',!isPast],['Past','/field?tab=past',isPast]]) { const link=textNode('a',label);link.href=href;if(active)link.setAttribute('aria-current','page');nav.append(link); }
        target.append(nav);
        const rows = isPast ? past : current;
        if (!rows.length) target.append(textNode('p',snapshot ? `No ${isPast ? 'past' : 'current'} projects assigned to you.` : 'Project information is not available on this device.'));
        else {const list=textNode('ul','','report-list');for(const project of rows){const item=document.createElement('li'),link=document.createElement('a');link.href=`/field/projects/${project.id}`;link.append(textNode('strong',project.name),textNode('span',project.location));item.append(link);list.append(item);}target.append(list);}
        return;
      }
      const project = [...current,...past].find(item => String(item.id) === projectId);
      const target=document.querySelector('#offline-project');target.hidden=false;
      target.append(Object.assign(textNode('a','← My projects','report-back'),{href:'/field'}));
      if (!project) {target.append(textNode('p','Project information is not available on this device.'));return;}
      document.querySelector('#page-title').textContent=project.name;
      const summary=textNode('section','','field-project-summary');
      summary.append(textNode('p',`${project.pillar || 'Project'} · ${project.location || 'Location unavailable'}`,'field-project-meta'),textNode('p',project.description || 'No project description has been provided.'));
      target.append(summary);
      const config=await setting('projects');const create=document.querySelector('#offline-new-report');
      create.href=`/field/reporting/new?project=${projectId}`;
      create.hidden=!(config?.projects || []).some(item=>String(item.project_id)===projectId);
      document.querySelector('#offline-list').hidden=false;await renderReports();window.dispatchEvent(new Event('field-list-ready'));return;
    }
    const requestedId = params.get('id') || (serverPath ? `server:${serverPath[1]}` : null);
    const view = params.get('view') || (serverPath ? (serverPath[2] ? 'edit' : 'detail') : location.pathname === '/field/reporting/new' ? 'new' : 'list');
    const title = document.querySelector('#page-title');
    if (view === 'list') { document.querySelector('#offline-list').hidden=false; await renderReports(); window.dispatchEvent(new Event('field-list-ready')); return; }
    const found = requestedId ? await findReport(requestedId) : null;
    if (view === 'detail') { title.textContent='Report details'; showDetail(found); return; }
    title.textContent=view === 'edit' ? 'Edit report' : 'New report'; await showEditor(found);
  }
  if (form) form.addEventListener('submit', async event => {
    if (!standalone && navigator.onLine) return;
    event.preventDefault(); event.stopImmediatePropagation();
    const button = form.querySelector('[type=submit]'); button.disabled = true;
    try {
      if (!window.fieldSession?.isCurrent(scope)) {
        throw new Error('Sign in to the original account before saving this report.');
      }
      let base = editing;
      if (!standalone && form.querySelector('[name=version]')) {
        const match=location.pathname.match(/\/field\/reporting\/(\d+)\/edit$/); const found=match && await findReport(`server:${match[1]}`);
        if (!found) throw new Error('This report could not be loaded from this device. Your changes have not been saved.');
        base=found.record; base.localExpected=found.unsynced ? (base.revision || base.savedAt) : null;
        if (base.pendingDelete) throw new Error('Undo the pending deletion before editing.');
        if (base.baseVersion !== form.querySelector('[name=version]').value) throw new Error('This report changed since it was opened. Reopen the local copy before saving.');
      }
      const data = new FormData(form); const fields = {};
      for (const [key,value] of data.entries()) if (typeof value === 'string' && !['csrf','version','base_revision','operation_id','return_project','remove_file','remove_attachment'].includes(key)) fields[key] = value;
      const project = form.querySelector('[name=project_id]');
      if (project?.disabled) fields.project_id=project.value;
      fields.report_type = form.querySelector('#report-type').value;
      fields.note=(fields.note || '').trim(); if (fields.report_type !== 'financial' && !fields.note) throw new Error('Enter a short note.');
      if (fields.expense_items !== undefined) { let items; try { items=JSON.parse(fields.expense_items || '[]'); } catch { throw new Error('Enter valid expense items.'); } if (!Array.isArray(items) || (fields.report_type === 'financial' && !items.length) || items.length > 20 || items.some(item => !item.name?.trim() || item.name.trim().length > 120 || !/^\d{1,10}(?:\.\d{1,2})?$/.test(item.amount) || Number(item.amount) <= 0)) throw new Error('Enter an item name and a valid amount greater than zero for each expense.'); }
      if (Boolean(fields.latitude) !== Boolean(fields.longitude)) throw new Error('Enter both latitude and longitude, or leave both blank.');
      const removeIndexes=new Set(data.getAll('remove_file').map(Number)), removeServer=new Set(data.getAll('remove_attachment').map(Number));
      const files=(base?.files || []).filter((file,index)=>!removeIndexes.has(index) && !removeServer.has(file.serverAttachmentId));
      for (const input of form.querySelectorAll('input[type=file]')) if (!input.matches(':disabled')) for (const file of input.files) {
        if (file.size > 10*1024*1024) throw new Error('Each file must be 10 MB or smaller.');
        if (!['image/jpeg','image/png','image/webp'].includes(file.type) && !(input.name === 'consent_files' && file.type === 'application/pdf')) throw new Error('Use JPEG, PNG, or WebP images; consent forms may also be PDFs.');
        files.push({kind:input.name,name:file.name,type:file.type,blob:file});
      }
      if (files.length > 10) throw new Error('Choose no more than 10 files in total.');
      const hasConsent=files.some(file=>file.kind==='consent_files');
      if (hasConsent) fields.child_consent_obtained = 'on'; else delete fields.child_consent_obtained;
      if (fields.students_assigned !== undefined && fields.students_attended !== undefined && fields.students_assigned !== '' && fields.students_attended !== '' && Number(fields.students_attended) > Number(fields.students_assigned)) throw new Error('Students who attended school cannot exceed the number assigned to the project.');
      const projectName=base?.projectName || project.selectedOptions?.[0]?.textContent || form.querySelector('[name=project_id] + input')?.value || '';
      const projectPillar=base?.projectPillar || project.selectedOptions?.[0]?.dataset.pillar || '';
      const now=new Date().toISOString();
      const report={...(base || {}),id:base?.id || crypto.randomUUID(),scope:'local-demo',submitterScope:base?.submitterScope || scope,revision:crypto.randomUUID(),fields,projectName,projectPillar,files,createdAt:base?.createdAt || base?.savedAt || now,savedAt:now,localEdits:base ? [...(base.localEdits || []),{editedAt:now,actorSource:'demo'}] : []};
      delete report.localExpected;
      await saveLocal(report,base?.localExpected || null);
      location.assign(projectId && fields.project_id === projectId ? backToReports() : '/field/reporting');
    } catch (error) { showMessage(error.message || 'Could not save on this device. Check storage space and try again.'); }
    finally { button.disabled = false; }
  });
  window.fieldLocal = {openDb,transact,localReports,renderReports,serverToLocal,projectId,scope};
  try { const snapshot=document.querySelector('#field-project-snapshot'); if(snapshot) { const data=JSON.parse(snapshot.textContent); if(Array.isArray(data.current) && Array.isArray(data.past)) transact('settings','readwrite',store=>store.put(data,'field-projects')).catch(()=>{}); } } catch { /* Keep the previous project snapshot. */ }
  if (inlineSnapshot?.report_id) transact('settings','readwrite',store=>store.put(inlineSnapshot,`report:${inlineSnapshot.report_id}`)).catch(()=>{});
  if (!standalone && 'serviceWorker' in navigator) navigator.serviceWorker.register('/field-service-worker.js').catch(()=>{});
  if (navigator.storage?.persist) navigator.storage.persist().catch(()=>{});
  if (standalone && !scope) {
    document.querySelector('#offline-list').hidden = false;
    document.querySelector('#local-reports').replaceChildren(textNode('p', 'Sign in while connected to access reports saved on this device.'));
    document.querySelector('#sync-reports').disabled = true;
  } else if (standalone) startStandalone().catch(()=>displayError(document.querySelector('#offline-editor'),'Reports could not be loaded on this device.'));
  else { cacheProjects(); renderReports(); }
})();
