// Assigned project access and the reporting form’s project selection.
const test = require('node:test');
const assert = require('node:assert/strict');
const knex = require('knex');
const app = require('../index');
const reports = require('../services/field-reports');

test('assigned project workspace scopes reports and selects the project on the form', {skip: !process.env.SRCA_FIELD_TEST_DB}, async () => {
  const db = knex({client:'pg', connection:{host:process.env.SRCA_TEST_PG_HOST || '127.0.0.1', port:Number(process.env.SRCA_TEST_PG_PORT || 5432), user:process.env.SRCA_TEST_PG_USER || 'postgres', password:process.env.SRCA_TEST_PG_PASSWORD, database:process.env.SRCA_FIELD_TEST_DB}});
  let server, userId, pillarId, projectIds=[];
  try {
    const [{user_id}] = await db('user_account').insert({email:'test@test.com'}).returning('user_id'); userId=user_id;
    const [{pillar_id}] = await db('pillar').insert({pillar_name:'Workspace Education'}).returning('pillar_id'); pillarId=pillar_id;
    const projects = await db('project').insert([
      {pillar_id, project_name:'Assigned current', project_status:'Active', description:'Project overview', target_beneficiaries:50, created_by:user_id},
      {pillar_id, project_name:'Assigned past', project_status:'Completed', created_by:user_id},
      {pillar_id, project_name:'Not assigned', project_status:'Active', created_by:user_id},
    ]).returning('project_id');
    projectIds=projects.map(p=>p.project_id);
    await db('worker_project_assignment').insert(projects.slice(0,2).map(p=>({user_id,project_id:p.project_id})));
    await db('project_form_version').insert(projects.map(p=>({project_id:p.project_id,version_number:1,version_status:'Published'})));
    const actor={id:user_id,source:'demo'};
    const a=await reports.saveReport(db,actor,null,{project_id:String(projects[0].project_id),visit_date:'2026-12-03',note:'First project'},[]);
    await reports.saveReport(db,actor,null,{project_id:String(projects[1].project_id),visit_date:'2026-12-03',note:'Past project'},[]);
    app.locals.db=db;app.locals.localUserDirectoryDb=db;app.locals.localUserActorId=user_id;
    server=app.listen(0);await new Promise(resolve=>server.once('listening',resolve));const base=`http://127.0.0.1:${server.address().port}`;
    const login=await fetch(base+'/login',{method:'POST',body:new URLSearchParams({email:'test@test.com',password:'test123456789'}),redirect:'manual'});const cookie=login.headers.get('set-cookie').split(';')[0];const headers={cookie};
    let response=await fetch(base+'/field',{headers});let html=await response.text();assert.equal(response.status,200);assert.match(html,/Assigned current/);assert.doesNotMatch(html,/<strong>Assigned past<\/strong>/);assert.doesNotMatch(html,/<strong>Not assigned<\/strong>/);
    response=await fetch(base+'/field?tab=past',{headers});html=await response.text();assert.match(html,/<strong>Assigned past<\/strong>/);
    response=await fetch(base+`/field/projects/${projects[0].project_id}`,{headers});html=await response.text();assert.equal(response.status,200);assert.match(html,/Project overview/);assert.match(html,new RegExp(`/field/reporting/${a}\\?project=${projects[0].project_id}`));assert.doesNotMatch(html,/>Assigned past<\/strong>/);assert.match(html,/Unsynced reports/);
    response=await fetch(base+`/field/projects/${projects[2].project_id}`,{headers});assert.equal(response.status,404);
    response=await fetch(base+`/field/reporting/new?project=${projects[0].project_id}`,{headers});html=await response.text();assert.match(html,new RegExp(`name="project_id" value="${projects[0].project_id}"`));assert.match(html,new RegExp(`name="return_project" value="${projects[0].project_id}"`));
    const csrf=html.match(/name="csrf" value="([^"]+)"/)[1];
    const data=new FormData();for(const [key,value] of Object.entries({csrf,project_id:String(projects[0].project_id),return_project:String(projects[0].project_id),visit_date:'2026-12-03',note:'Online project report'}))data.append(key,value);
    response=await fetch(base+'/field/reporting',{method:'POST',headers,redirect:'manual',body:data});assert.equal(response.status,303);assert.equal(response.headers.get('location'),`/field/projects/${projects[0].project_id}?saved=1`);
  } finally {
    if(server)await new Promise(resolve=>server.close(resolve));delete app.locals.db;delete app.locals.localUserDirectoryDb;delete app.locals.localUserActorId;
    if(projectIds.length){await db('field_report').whereIn('project_id',projectIds).del();await db('worker_project_assignment').whereIn('project_id',projectIds).del();await db('project_form_version').whereIn('project_id',projectIds).del();await db('project').whereIn('project_id',projectIds).del();}
    if(pillarId)await db('pillar').where('pillar_id',pillarId).del();if(userId)await db('user_account').where('user_id',userId).del();await db.destroy();
  }
});
