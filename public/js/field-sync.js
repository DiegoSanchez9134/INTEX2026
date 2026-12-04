(() => {
  'use strict';
  const button=document.querySelector('#sync-reports');
  if (!button || !window.fieldLocal) return;
  const status=document.querySelector('#sync-status'), conflicts=document.querySelector('#sync-conflicts');
  const local=window.fieldLocal; const CHUNK=512*1024;
  let running=false, token='';
  function el(tag,text,cls){const node=document.createElement(tag);node.textContent=text;if(cls)node.className=cls;return node;}
  async function request(path,options={}) {
    if (!window.fieldSession.isCurrent(local.scope)) throw new Error('The signed-in account changed. Reopen reporting before syncing.');
    let response;
    try { response=await fetch(path,{credentials:'same-origin',cache:'no-store',...options,headers:{...options.headers,'X-Offline-Scope':local.scope}}); }
    catch { const error=new Error('Connection interrupted. Sync can resume when connected.'); error.name='SyncConnectionError'; throw error; }
    if(!response.headers.get('content-type')?.includes('application/json')) throw new Error('Sign in again before syncing.');
    const data=await response.json();
    if(!response.ok && !data.conflict) throw new Error(data.error || 'Sync could not finish.');
    return data;
  }
  function headers(json=false){return {'X-Report-CSRF':token,...(json?{'Content-Type':'application/json'}:{})};}
  // Freeze the report and files into a job before starting an upload.
  async function prepareJob(reportId) {
    const db=await local.openDb();
    return new Promise((resolve,reject)=>{
      const tx=db.transaction(['reports','sync_jobs'],'readwrite'), reports=tx.objectStore('reports'),jobs=tx.objectStore('sync_jobs');
      let result; const existing=jobs.get(reportId);
      existing.onsuccess=()=>{
        if(existing.result){result=existing.result;return;}
        const read=reports.get(reportId);read.onsuccess=()=>{
          const record=read.result;if(!record)return;
          const files=record.pendingDelete ? [] : (record.files || []).filter(file=>file.blob).map(file=>({kind:file.kind,name:file.name,type:file.type || file.blob.type,size:file.blob.size,blob:file.blob}));
          const refs=(record.files||[]).filter(file=>file.serverAttachmentId).map(file=>Number(file.serverAttachmentId));
          const manifest={operationId:crypto.randomUUID(),action:record.pendingDelete?'delete':record.serverId?'update':'create',serverId:record.serverId||null,baseVersion:record.baseVersion||null,baseRevision:record.baseRevision ?? null,fields:record.fields||{},baseAttachmentIds:record.baseAttachmentIds||[],keptAttachmentIds:refs,files:files.map(({kind,name,type,size})=>({kind,name:String(name).slice(0,180),type:type||'application/octet-stream',size}))};
          result={reportId,operationId:manifest.operationId,revision:record.revision||record.savedAt,record,manifest,files};jobs.add(result);
        };
      };
      tx.oncomplete=()=>{db.close();resolve(result);};tx.onabort=tx.onerror=()=>{db.close();reject(new Error('Could not prepare sync on this device.'));};
    });
  }
  async function updateJob(job) {
    const db=await local.openDb();
    return new Promise((resolve,reject)=>{
      const tx=db.transaction('sync_jobs','readwrite'),store=tx.objectStore('sync_jobs'),read=store.get(job.reportId);let changed=false;
      read.onsuccess=()=>{if(!read.result || read.result.operationId!==job.operationId){changed=true;tx.abort();}else store.put(job);};
      tx.oncomplete=()=>{db.close();resolve();};tx.onabort=tx.onerror=()=>{db.close();reject(new Error(changed?'This sync has already changed in another tab.':'Could not update sync on this device.'));};
    });
  }
  async function finishLocal(job,discard,keep=false) {
    const db=await local.openDb();
    return new Promise((resolve,reject)=>{
      const tx=db.transaction(['reports','sync_jobs'],'readwrite'),reports=tx.objectStore('reports'),jobs=tx.objectStore('sync_jobs');let changed=false;
      const jobRead=jobs.get(job.reportId);
      jobRead.onsuccess=()=>{
        if(!jobRead.result) return;
        if(jobRead.result.operationId!==job.operationId){changed=true;tx.abort();return;}
        const read=reports.get(job.reportId);
        read.onsuccess=()=>{
          const current=read.result;
          if(current && (current.revision||current.savedAt)!==job.revision){changed=true;tx.abort();return;}
          if(!keep && current) reports.delete(job.reportId);
          jobs.delete(job.reportId);
        };
      };
      tx.oncomplete=()=>{db.close();resolve();};tx.onabort=tx.onerror=()=>{db.close();reject(new Error(changed?'The local report changed during sync. It has been kept on this device.':'Could not finish sync on this device.'));};
    });
  }
  async function cancelJob(job,choice) {
    job.cancelChoice=choice; await updateJob(job);
    let result;
    try { result=await request(`/field/reporting/sync/${job.operationId}`,{method:'DELETE',headers:headers()}); }
    catch(error){if(error.message==='Sync operation not found.') result={cancelled:true};else throw error;}
    if(result.completed) {await finishLocal(job,false);return 'already synced';}
    await finishLocal(job,choice==='discard',choice==='keep'); return choice==='keep'?'kept on this device':'server version kept';
  }
  // Send the saved chunks and resume from the progress the server already has.
  async function uploadJob(job,resolution) {
    if (job.record?.submitterScope && job.record.submitterScope !== local.scope) {
      throw new Error('Sign in with the account that submitted this report before syncing.');
    }
    if(job.cancelChoice) return cancelJob(job,job.cancelChoice);
    const started=await request('/field/reporting/sync/start',{method:'POST',headers:headers(true),body:JSON.stringify(job.manifest)});
    if(started.completed){await finishLocal(job,false);return 'synced';}
    const have=new Set(started.chunks.map(part=>`${part.file_index}:${part.chunk_index}`));
    for(let i=0;i<job.files.length;i++) {
      const file=job.files[i], count=Math.ceil(file.size/CHUNK);
      for(let chunk=0;chunk<count;chunk++) {
        if(have.has(`${i}:${chunk}`)) continue;
        const data=file.blob.slice(chunk*CHUNK,Math.min(file.size,(chunk+1)*CHUNK));
        await request(`/field/reporting/sync/${job.operationId}/files/${i}/chunks/${chunk}`,{method:'PUT',headers:{...headers(),'Content-Type':'application/octet-stream'},body:data});
      }
    }
    const result=await request(`/field/reporting/sync/${job.operationId}/finish`,{method:'POST',headers:headers(true),body:JSON.stringify(resolution || job.resolution || {})});
    if(result.conflict) return result;
    await finishLocal(job,false);return 'synced';
  }
  function versionCard(title,fields,files) {
    const card=el('div','','sync-version');card.append(el('h4',title));
    if (fields?.report_type === 'financial') { let items=[]; try { items=typeof fields.expense_items === 'string' ? JSON.parse(fields.expense_items) : fields.expense_items || []; } catch {} card.append(el('p',`Report type: Financial`),el('p',`Report date: ${fields.visit_date || 'Not provided'}`)); for (const item of items) card.append(el('p',`${item.name}: ${fields.expense_currency || 'SBD'} ${item.amount}`)); card.append(el('p',`Attachments: ${files?.length ? files.map(file=>file.name || file.file_name).join(', ') : 'None'}`)); return card; }
    const labels={visit_date:'Visit date',beneficiary_count:'People served',note:'Note',students_assigned:'Students assigned',students_attended:'Students attended',employee_count:'Employees',hours_worked:'Hours',monthly_revenue:'Monthly revenue (SBD)',latitude:'Latitude',longitude:'Longitude',child_consent_obtained:'Child consent form'};
    for(const [key,label] of Object.entries(labels)) {let value=fields?.[key]; if(key==='child_consent_obtained') value=value===true || value==='on'?'Yes':'No';card.append(el('p',`${label}: ${value === null || value === undefined || value === '' ? 'Not provided' : value}`));}
    card.append(el('p',`Attachments: ${files?.length ? files.map(file=>file.name || file.file_name).join(', ') : 'None'}`));return card;
  }
  async function conflictAction(action) {
    if(running) return;
    running=true;button.disabled=true;
    window.fieldSnapshotGeneration=(window.fieldSnapshotGeneration || 0)+1;
    try { await action(); }
    catch(error) { status.textContent=error.message; }
    finally { running=false;button.disabled=false; }
  }
  // Let the worker compare both versions before choosing how to resolve a conflict.
  function showConflict(job,conflict) {
    const section=el('section','','sync-conflict');section.append(el('h3',`Review changes · ${job.record.projectName}`));
    const message=conflict.reason==='missing'?'The server report is no longer available.':conflict.reason==='locked'?'The server report can no longer be edited.':conflict.reason==='attachment_missing'?'An attachment in your version was removed on the server.':'This report changed on the server while you were offline.';
    section.append(el('p',message));
    const versions=el('div','','sync-versions');versions.append(versionCard(job.manifest.action==='delete'?'Your version · marked for deletion':'Your version',job.record.fields,job.record.files));
    if(conflict.current) versions.append(versionCard('Server version',conflict.current,conflict.current.attachments));
    else versions.append(el('div','Server report not found.','sync-version'));section.append(versions);
    const actions=el('div','','sync-actions');
    if(conflict.reason==='changed' && conflict.current) {
      const keep=el('button',job.manifest.action==='delete'?'Delete server report':'Keep my version','report-button');keep.type='button';
      keep.addEventListener('click',async()=>{
        if(!confirm(job.manifest.action==='delete'?'Delete the changed server report?':'Replace the server fields with your version? New server attachments will be kept.')) return;
        await conflictAction(async()=>{job.resolution={choice:'local',expectedRevision:String(conflict.current.report_revision)};await updateJob(job);const result=await uploadJob(job,job.resolution);if(typeof result==='object' && result.conflict){section.remove();showConflict(job,result);}else {section.remove();await local.renderReports();status.textContent='Report synced.';await refreshSnapshot();}});
      });actions.append(keep);
    }
    const server=el('button','Use server version','report-secondary');server.type='button';
    server.addEventListener('click',async()=>{
      if(!confirm('Discard your local changes and use the server version?'))return;
      await conflictAction(async()=>{
        const check=await request(`/field/reporting/sync/${job.operationId}/finish`,{method:'POST',headers:headers(true),body:'{}'});
        if(!check.conflict){await finishLocal(job,false);section.remove();status.textContent='Report was already synced.';}
        else if((check.current?.report_revision ?? null)!==(conflict.current?.report_revision ?? null) || check.reason!==conflict.reason){section.remove();showConflict(job,check);}
        else {await cancelJob(job,'discard');section.remove();status.textContent='Server version kept.';}
        await local.renderReports();await refreshSnapshot();
      });
    });actions.append(server);
    const later=el('button','Keep on device','report-secondary');later.type='button';later.addEventListener('click',async()=>{
      await conflictAction(async()=>{const result=await cancelJob(job,'keep');section.remove();status.textContent=`Report ${result}.`;await local.renderReports();});
    });actions.append(later);section.append(actions);conflicts.append(section);
  }
  // Refresh local project and report data after syncing the pending work.
  async function refreshSnapshot() {
    let after=0,projects=[],all=[],currencyCode='SBD';
    do {
      const page=await request(`/field/reporting/sync/snapshot?after=${after}`);
      if(![local.scope, 'local-demo'].includes(page.scope) || page.version!==5 || !Array.isArray(page.reports)) throw new Error('Could not refresh reports.');
      if(after===0) { projects=page.projects; currencyCode=page.currencyCode || 'SBD'; }
      all.push(...page.reports);after=page.next || 0;
    } while(after);
    const config={scope:'local-demo',version:5,projects,reports:all,currencyCode,completeSnapshot:true};
    await local.transact('settings','readwrite',store=>store.put(config,'projects'));
    const target=document.querySelector('#server-reports');
    if(target) {
      target.replaceChildren();
      const visible=all.filter(report=>!local.projectId || String(report.project_id)===local.projectId);
      if(!visible.length) target.append(el('p','No reports yet.'));
      else {
        const list = el('ul', '', 'report-list');
        for (const report of [...visible].reverse()) {
          const item = el('li', '');
          item.dataset.serverReportId = report.report_id;
          const link = el('a', '');
          link.href = `/field/reporting/${report.report_id}${local.projectId ? `?project=${local.projectId}` : ''}`;
          const metadata = `${report.report_type === 'financial' ? 'Financial · ' : ''}${report.visit_date} · ${report.report_status}`;
          const submitter = report.created_by_verified && [report.creator_first_name, report.creator_last_name].filter(Boolean).join(' ').trim();
          const label = submitter ? `Submitted by ${submitter}` : 'Submitter unknown';
          link.append(
            el('strong', local.projectId ? label : report.project_name),
            el('span', local.projectId ? `${report.visit_date} · ${report.report_status}` : metadata),
          );
          item.append(link);
          list.append(item);
        }
        target.append(list);
      }
    }
    await local.renderReports();
  }
  // Work through the queue one report at a time and leave failed jobs for retry.
  async function run() {
    if(running) return;running=true;button.disabled=true;conflicts.replaceChildren();
    window.fieldSnapshotGeneration=(window.fieldSnapshotGeneration || 0)+1;
    try {
      status.textContent='Connecting…'; const session=await request('/field/reporting/sync/token'); token=session.csrf;
      if (!local.scope || session.offlineScope !== local.scope || !window.fieldSession.isCurrent(local.scope)) throw new Error('The signed-in account changed. Reopen reporting before syncing.');
      if(!token) throw new Error('Sign in again before syncing.');
      const reports=(await local.localReports()).filter(report=>!local.projectId || String(report.fields?.project_id)===local.projectId);let failures=0,issues=0;
      for(let i=0;i<reports.length;i++) {
        status.textContent=`Syncing ${i+1} of ${reports.length}…`;
        try {const job=await prepareJob(reports[i].id);if(!job)continue;const result=await uploadJob(job);if(typeof result==='object' && result.conflict){issues++;showConflict(job,result);}}
        catch(error){failures++;conflicts.append(el('p',`${reports[i].projectName}: ${error.message}`,'local-error'));if(error.name==='SyncConnectionError') break;}
      }
      await refreshSnapshot();
      const remaining=(await local.localReports()).filter(report=>!local.projectId || String(report.fields?.project_id)===local.projectId).length;
      status.textContent=issues || failures ? `${issues+failures} report${issues+failures===1?' needs':'s need'} attention.` : remaining ? `${remaining} report${remaining===1?' is':'s are'} waiting to sync.` : 'Sync complete.';
    }catch(error){status.textContent=error.message || 'Sync could not finish. Try again when connected.';}
    finally{running=false;button.disabled=false;}
  }
  button.addEventListener('click',run);
  const listVisible=()=>!document.querySelector('#offline-list')?.hidden;
  window.addEventListener('online',()=>{if(!running && listVisible()) run();});
  window.addEventListener('field-list-ready',()=>{if(navigator.onLine && !running && listVisible()) local.localReports().then(reports=>{if(reports.some(report=>!local.projectId || String(report.fields?.project_id)===local.projectId)) run();}).catch(()=>{});});
  if (navigator.onLine && listVisible() && !button.disabled) local.transact('sync_jobs','readonly',store=>store.getAll()).then(jobs=>{if(jobs.length && !running) run();}).catch(()=>{});
})();
