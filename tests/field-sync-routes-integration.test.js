// Session checks and retry behavior for the offline sync endpoints.
const test=require('node:test');const assert=require('node:assert/strict');const knex=require('knex');const {randomUUID}=require('crypto');const app=require('../index');
const name=process.env.SRCA_FIELD_TEST_DB;
test('sync HTTP endpoints require a session and token and keep retries idempotent',{skip:!name},async()=>{
  assert.match(name,/^srca_field_test_[a-f0-9]+$/);const db=knex({client:'pg',connection:{host:process.env.SRCA_TEST_PG_HOST||'127.0.0.1',port:Number(process.env.SRCA_TEST_PG_PORT||5432),user:process.env.SRCA_TEST_PG_USER||'postgres',password:process.env.SRCA_TEST_PG_PASSWORD,database:name}});let server;
  try{
    const [{user_id}]=await db('user_account').insert({email:'sync-route@example.test'}).returning('user_id');const [{pillar_id}]=await db('pillar').insert({pillar_name:'Route Education'}).returning('pillar_id');const [{project_id}]=await db('project').insert({pillar_id,project_name:'Route project',created_by:user_id}).returning('project_id');await db('project_form_version').insert({project_id,version_number:1,version_status:'Published'});
    app.locals.localUserDirectoryDb=db;app.locals.localUserActorId=user_id;server=app.listen(0);await new Promise(r=>server.once('listening',r));const base=`http://127.0.0.1:${server.address().port}`;
    let r=await fetch(base+'/field/reporting/sync/token',{redirect:'manual'});assert.equal(r.status,302);
    r=await fetch(base+'/login',{method:'POST',body:new URLSearchParams({email:'test@test.com',password:'test123456789'}),redirect:'manual'});const cookie=r.headers.get('set-cookie').split(';')[0];const headers={cookie};
    const token=(await (await fetch(base+'/field/reporting/sync/token',{headers})).json()).csrf;const manifest={operationId:randomUUID(),action:'create',serverId:null,baseVersion:null,fields:{project_id:String(project_id),visit_date:'2026-12-02',note:'Sync route'},baseAttachmentIds:[],keptAttachmentIds:[],files:[]};
    r=await fetch(base+'/field/reporting/sync/start',{method:'POST',headers:{...headers,'Content-Type':'application/json'},body:JSON.stringify(manifest)});assert.equal(r.status,403);
    const post={method:'POST',headers:{...headers,'Content-Type':'application/json','X-Report-CSRF':token},body:JSON.stringify(manifest)};r=await fetch(base+'/field/reporting/sync/start',post);assert.equal(r.status,200);
    const finish={method:'POST',headers:{...headers,'Content-Type':'application/json','X-Report-CSRF':token},body:'{}'};r=await fetch(base+`/field/reporting/sync/${manifest.operationId}/finish`,finish);const result=await r.json();assert.equal(r.status,200);assert.equal(result.report.note,'Sync route');
    r=await fetch(base+`/field/reporting/sync/${manifest.operationId}/finish`,finish);assert.equal((await r.json()).reportId,result.reportId);assert.equal((await db('field_report').where('user_id',user_id)).length,1);
    r=await fetch(base+'/field/reporting/sync/snapshot?after=0',{headers});const snapshot=await r.json();assert.equal(snapshot.reports.length,1);assert.equal(snapshot.reports[0].report_id,result.reportId);
    const formVersion=(await db('project_form_version').where('project_id',project_id).first()).form_version_id;
    const many=await db('field_report').insert(Array.from({length:51},()=>({project_id,user_id,form_version_id:formVersion,report_status:'Submitted'}))).returning('report_id');
    await db('field_report_detail').insert(many.map(row=>({report_id:row.report_id,visit_date:'2026-12-02',note:'Paged report'})));
    const first=await (await fetch(base+'/field/reporting/sync/snapshot?after=0',{headers})).json();assert.equal(first.reports.length,50);assert.ok(first.next);
    const second=await (await fetch(base+`/field/reporting/sync/snapshot?after=${first.next}`,{headers})).json();assert.equal(second.reports.length,2);assert.equal(second.next,null);

    r=await fetch(base+`/field/reporting/sync/${manifest.operationId}`,{method:'DELETE',headers:{...headers,'X-Report-CSRF':token}});assert.equal((await r.json()).completed,true);
  }finally{if(server)await new Promise(r=>server.close(r));delete app.locals.localUserDirectoryDb;delete app.locals.localUserActorId;await db.destroy();}
});
