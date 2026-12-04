// Financial reports, receipts, retries and approved project spending.
const test = require('node:test');
const assert = require('node:assert/strict');
const knex = require('knex');
const sharp = require('sharp');
const {randomUUID} = require('node:crypto');
const reports = require('../services/field-reports');
const sync = require('../services/field-sync');
const {getWorkspaceProjects} = require('../services/workspace-data');
const name = process.env.SRCA_FIELD_TEST_DB;

test('financial report retries, edits, receipts and approved project spend', {skip:!name}, async () => {
  assert.match(name, /^srca_field_test_[a-f0-9]+$/);
  const db = knex({client:'pg',connection:{host:process.env.SRCA_TEST_PG_HOST || '127.0.0.1', port:Number(process.env.SRCA_TEST_PG_PORT || 5432), user:process.env.SRCA_TEST_PG_USER || 'postgres', password:process.env.SRCA_TEST_PG_PASSWORD, database:name}});
  const trx = await db.transaction();
  try {
    await trx.raw(`ALTER TABLE project ADD COLUMN project_type text, ADD COLUMN mission text, ADD COLUMN next_step text, ADD COLUMN latitude numeric, ADD COLUMN longitude numeric, ADD COLUMN updated_at timestamptz DEFAULT now();
      CREATE TABLE project_budget (project_id integer, approved_amount numeric(14,2), budget_status text);
      CREATE TABLE expense (project_id integer, amount numeric(14,2), approval_status text, currency_code text);`);
    const [{user_id}] = await trx('user_account').insert({email:'financial@example.test',account_status:'Active'}).returning('user_id');
    await trx('role').insert({role_name:'Leadership / Administrator'}).onConflict('role_name').ignore();
    const role=await trx('role').where('role_name','Leadership / Administrator').first('role_id');
    await trx('user_role').insert({user_id,role_id:role.role_id,assigned_by:user_id});
    const [{pillar_id}]=await trx('pillar').insert({pillar_name:'Financial test'}).returning('pillar_id');
    const [{project_id}]=await trx('project').insert({pillar_id,project_name:'Financial project',created_by:user_id}).returning('project_id');
    await trx('project_form_version').insert({project_id,version_number:1,version_status:'Published'});
    await trx('project_budget').insert({project_id,approved_amount:'100.00',budget_status:'Approved'});
    await trx('expense').insert({project_id,amount:'5.00',approval_status:'Approved',currency_code:'SBD'});
    const actor={id:user_id,source:'verified'};
    const image=await sharp({create:{width:10,height:10,channels:3,background:'white'}}).png().toBuffer();
    const objects=new Map();const storage={async upload({key,body}){objects.set(key,body);}};
    const fields={project_id:String(project_id),visit_date:'2026-12-02',report_type:'financial',expense_currency:'SBD',expense_items:JSON.stringify([{name:'Materials',amount:'12.50'},{name:'Transport',amount:'2.25'}])};
    const manifest={operationId:randomUUID(),action:'create',serverId:null,baseVersion:null,fields,baseAttachmentIds:[],keptAttachmentIds:[],files:[{kind:'photos',name:'receipt.png',type:'image/png',size:image.length}]};
    await sync.start(trx,actor,manifest);await sync.upload(trx,actor,manifest.operationId,0,0,image);
    const saved=await sync.finish(trx,actor,manifest.operationId,{}, {storage});
    await sync.finish(trx,actor,manifest.operationId,{}, {storage});
    assert.equal((await trx('field_report').where('report_id',saved.reportId)).length,1);
    assert.equal((await trx('field_report_expense').where('report_id',saved.reportId)).length,2);
    assert.equal(saved.report.attachments.length,1); assert.equal(objects.size,1);
    const ejs=require('ejs'); const path=require('node:path');
    const modal=await ejs.renderFile(path.join(__dirname,'../views/partials/report-review-modal.ejs'), {project:{id:project_id,name:'Financial project'},report:{...saved.report,created_at:new Date(saved.report.created_at)},preview:false,csrf:'test'});
    assert.match(modal,/Materials/);assert.match(modal,/14\.75/);assert.match(modal,/Receipts/);
    let project=(await getWorkspaceProjects(trx,'SBD')).find(p=>p.id===String(project_id));assert.equal(project.spent,5);
    const changed={...fields,expense_items:JSON.stringify([{name:'Materials',amount:'13.50'},{name:'Transport',amount:'2.25'}]),version:String(new Date(saved.report.updated_at).getTime())};
    await reports.saveReport(trx,actor,saved.reportId,changed,[],{storage});
    const updated=await reports.getReport(trx,actor,saved.reportId);assert.equal(updated.expense_items[0].amount,'13.50');
    assert.ok(BigInt(updated.report_revision)>BigInt(saved.report.report_revision));
    await trx('review').insert({report_id:saved.reportId,review_status:'Approved'});
    await trx('field_report').where('report_id',saved.reportId).update({report_status:'Approved'});
    project=(await getWorkspaceProjects(trx,'SBD')).find(p=>p.id===String(project_id));assert.equal(project.spent,20.75);assert.equal(project.budget-project.spent,79.25);
    assert.equal(project.reportId,null,'financial reports do not replace the latest visit');
  } finally { await trx.rollback(); await db.destroy(); }
});
