const test = require('node:test');
const assert = require('node:assert/strict');
const knex = require('knex');
const sharp = require('sharp');
const { randomBytes, randomUUID, createHash } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { createApp } = require('../index');
const { createAccount } = require('../services/provision-accounts');
const { createCmsMedia } = require('../services/cms-media');
const { createPhotoStorage } = require('../services/photo-storage');
const reports = require('../services/field-reports');
const name = process.env.SRCA_CONNECTIONS_TEST_DB;

test('production admin, public, and worker connections persist with runtime grants', { skip: !name }, async t => {
  assert.match(name, /^srca_auth_test_[a-f0-9]+$/);
  const host = process.env.SRCA_TEST_PG_HOST || '127.0.0.1';
  assert.ok(['127.0.0.1','localhost','::1'].includes(host));
  const connection = { host, port: Number(process.env.SRCA_TEST_PG_PORT || 5432), user: process.env.SRCA_TEST_PG_USER || 'postgres', password: process.env.SRCA_TEST_PG_PASSWORD, database: name };
  const db = knex({ client: 'pg', connection }), pools = [], servers = [];
  const runtimeRole = 'srca_connections_' + randomBytes(4).toString('hex');
  const password = 'Unique test password 12345', origin = 'https://srca.example.test';
  const env = { AUTH_ENABLED:'true', AUTH_ORIGIN:origin, SESSION_SECRET:'5'.repeat(64), AUTH_TRUSTED_PROXY_CIDRS:'10.0.1.0/24', FIELD_OFFLINE_ENABLED:'true' };
  const proxy = { 'X-Forwarded-Proto':'https', 'X-Forwarded-For':'198.51.100.25, 10.0.1.10', Origin:origin };
  const request = (base, path, who, options = {}) => fetch(base + path, { ...options, redirect:'manual', headers:{ ...proxy, ...(who ? { cookie:who.cookie } : {}), ...options.headers } });
  const post = (base,path,who,values) => request(base,path,who,{method:'POST',body:new URLSearchParams(values)});
  const token = (html, key = 'csrf') => html.match(new RegExp(`name="${key}" value="([a-f0-9]{64})"`))?.[1];
  const cookie = response => response.headers.get('set-cookie')?.split(';')[0];
  const objects = new Map(); let failUpload = false;
  const s3 = { async send(command) {
    if (failUpload) throw new Error('Mock upload unavailable');
    const input = command.input;
    if (command.constructor.name === 'PutObjectCommand') objects.set(input.Key, Buffer.from(input.Body));
    return {};
  } };
  const storage = createPhotoStorage({ env:{PHOTO_BUCKET:'mock-private',PHOTO_CDN_HOST:'cdn.example.test',PHOTO_PUBLIC_KEY_ID:'key',PHOTO_SIGNING_KEY_SECRET_ARN:'mock'},s3,secrets:{send:async()=>({SecretString:'mock'})},sign:input=>input.url+'?signed=mock' });
  const start = async () => {
    const pool = knex({client:'pg',connection:{...connection,user:runtimeRole}}); pools.push(pool);
    const app = createApp({env:'production',db:pool,authEnv:env}); app.locals.photoStorage = storage;
    app.locals.cmsMedia = createCmsMedia({env:{CMS_MEDIA_BUCKET:'mock-public',CMS_MEDIA_CDN_ORIGIN:'https://public.example.test'},s3});
    const server=app.listen(0); servers.push(server); await new Promise(resolve=>server.once('listening',resolve));
    return `http://127.0.0.1:${server.address().port}`;
  };
  const login = async (base,email, supplied=password) => {
    const page=await request(base,'/login'), html=await page.text();
    const result=await post(base,'/login',{cookie:cookie(page)},{auth_csrf:token(html,'auth_csrf'),email,password:supplied});
    assert.equal(result.status,303, await result.text()); return {cookie:cookie(result)};
  };
  const page = async (base,path,who) => { const response=await request(base,path,who);assert.equal(response.status,200,await response.clone().text());return response.text(); };
  let admin,worker,reviewer,readonly, adminId,workerId,reviewerId, projectId, pillarId;
  try {
    adminId=await createAccount(db,{email:'admin@connections.test',firstName:'Real',lastName:'Admin',role:'admin',password});
    workerId=await createAccount(db,{email:'worker@connections.test',firstName:'Field',lastName:'Worker',role:'worker',password});
    reviewerId=await createAccount(db,{email:'review@connections.test',firstName:'Review',lastName:'Staff',role:'reviewer',password});
    const viewerId=await createAccount(db,{email:'viewer@connections.test',firstName:'Read',lastName:'Only',role:'worker',password});
    const donor=await db('role').where({role_name:'Donor'}).first();await db('user_role').where({user_id:viewerId}).delete();await db('user_role').insert({user_id:viewerId,role_id:donor.role_id,assigned_by:adminId});
    pillarId=(await db('pillar').insert({pillar_name:'Education'}).returning('pillar_id'))[0].pillar_id;
    await db.raw(`CREATE ROLE "${runtimeRole}" LOGIN`);
    for(const file of ['production-auth-grants.sql','production-workspace-grants.sql','production-connections-grants.sql']) {
      const sql=readFileSync(join(__dirname,'../db',file),'utf8').replace(/\bsrca_app\b/g,`"${runtimeRole}"`).replace('DATABASE srca TO',`DATABASE "${name}" TO`);
      await db.raw(sql);
    }
    const a=await start(),b=await start();
    admin=await login(a,'admin@connections.test');worker=await login(a,'worker@connections.test');reviewer=await login(b,'review@connections.test');readonly=await login(b,'viewer@connections.test');
    await t.test('project create/edit/launch/status/delete persist and reject unauthorized or forged writes',async()=>{
      const form=await page(a,'/admin/projects/new',admin), auth_csrf=token(form,'auth_csrf');assert.ok(auth_csrf);
      const values={name:'Persisted Planning project',auth_csrf};
      assert.equal((await post(a,'/admin/projects',admin,{name:'Missing token'})).status,403);
      assert.equal((await request(a,'/ADMIN/PROJECTS/',admin,{method:'POST',headers:{Origin:'null'},body:new URLSearchParams(values)})).status,403);
      for(const who of [worker,reviewer,readonly]) {
        const ownToken=token(await page(a,'/profile',who),'auth_csrf');
        assert.equal((await post(a,'/admin/projects',who,{...values,auth_csrf:ownToken})).status,403);
      }
      let response=await post(a,'/admin/projects',admin,values);assert.equal(response.status,303);
      projectId=Number(response.headers.get('location').split('/').at(-1));
      assert.equal((await db('project').where({project_id:projectId}).first()).created_by,adminId);
      await page(b,`/admin/projects/${projectId}`,admin);
      const details={...values,name:'Updated project',pillar:String(pillarId),province:'Malaita Province',location:'Auki',mission:'Persisted mission',description:'Project details',budget:'1250',latitude:'-8.76',longitude:'160.70',employees:String(workerId)};
      assert.equal((await post(a,`/admin/projects/${projectId}`,admin,details)).status,303);
      assert.equal((await db('worker_project_assignment').where({project_id:projectId,user_id:workerId}).first()).assignment_status,'Active');
      assert.equal((await post(a,`/admin/projects/${projectId}/launch`,admin,{auth_csrf})).status,303);
      assert.equal((await db('project').where({project_id:projectId}).first()).project_status,'Active');
      assert.equal((await post(a,`/admin/projects/${projectId}/status`,admin,{auth_csrf,status:'Completed'})).status,303);
      assert.equal((await db('project').where({project_id:projectId}).first()).project_status,'Completed');
      assert.equal((await post(a,`/admin/projects/${projectId}/status`,admin,{auth_csrf,status:'In progress'})).status,303);
      response=await post(a,'/admin/projects',admin,{...values,name:'Delete eligible draft'});const removeId=Number(response.headers.get('location').split('/').at(-1));
      assert.equal((await post(a,`/admin/projects/${removeId}/delete`,admin,{auth_csrf})).status,303);assert.equal(await db('project').where({project_id:removeId}).first(),undefined);
      assert.equal((await post(a,`/admin/projects/${projectId}/delete`,admin,{auth_csrf})).status,409);
    });
    await t.test('CMS text and S3 images persist across instances and a fresh app; failures report no success',async()=>{
      const html=await page(a,'/admin/content',admin), csrf=html.match(/name="auth-csrf" content="([a-f0-9]+)"/)[1];
      const json=values=>({method:'POST',headers:{'X-Auth-CSRF':csrf,'Content-Type':'application/json'},body:JSON.stringify(values)});
      const workerToken=token(await page(a,'/profile',worker),'auth_csrf');
      assert.equal((await request(a,'/admin/content/publish',worker,{method:'POST',headers:{'X-Auth-CSRF':workerToken,'Content-Type':'application/json'},body:JSON.stringify({home:{banner:'Forbidden'}})})).status,403);
      const image=await sharp({create:{width:12,height:12,channels:3,background:'blue'}}).png().toBuffer();
      failUpload=true;assert.equal((await request(a,'/admin/content/photos',admin,{method:'POST',headers:{'X-Auth-CSRF':csrf,'Content-Type':'image/png'},body:image})).status,503);failUpload=false;
      let response=await request(a,'/admin/content/photos',admin,{method:'POST',headers:{'X-Auth-CSRF':csrf,'Content-Type':'image/png'},body:image});assert.equal(response.status,201);const {src}=await response.json();
      assert.match(src,/^https:\/\/public.example.test\/cms-public\//);assert.ok(objects.has(src.split('.test/')[1]));
      const config=require('../data/page-editor');const photoField=config.pages.home.fields.find(field=>field.kind==='photo');
      response=await request(a,'/admin/content/publish',admin,json({home:{banner:'Production persisted text',[photoField.id]:{src,alt:'Persistent image'}}}));assert.equal(response.status,200,await response.text());
      for(const base of [b,await start()]) {const publicHtml=await page(base,'/');assert.match(publicHtml,/Production persisted text/);assert.ok(publicHtml.includes(src));}
      assert.equal((await request(a,'/admin/content/publish',admin,json({home:{[photoField.id]:{src:'https://evil.test/image.jpg',alt:'invalid'}}}))).status,400);
      await db.raw(`REVOKE INSERT ON cms_page FROM "${runtimeRole}"`);
      assert.equal((await request(a,'/admin/content/publish',admin,json({home:{banner:'Must roll back'}}))).status,503);
      assert.match(await page(b,'/'),/Production persisted text/);
      await db.raw(`GRANT INSERT ON cms_page TO "${runtimeRole}"`);
    });
    await t.test('setup links are canonical, expiring, single-use and never promote local passwords',async()=>{
      const form=await page(a,'/admin/users/new',admin),csrf=token(form);const role=await db('role').where({role_name:'Worker'}).first();
      let response=await post(a,'/admin/users',admin,{csrf,first_name:'Invited',last_name:'User',email:'invite@connections.test',roles:String(role.role_id)});assert.equal(response.status,303);
      const path=response.headers.get('location').split('?')[0], userId=Number(path.split('/').at(-1));
      response=await post(a,`${path}/worker-invite`,admin,{csrf});assert.equal(response.status,200);let html=await response.text();const url=html.match(/value="(https:\/\/[^" ]+accept-invitation#token=[a-f0-9]+)"/)[1];assert.ok(url.startsWith(origin));assert.equal(new URL(url).search,'');
      const setupPath=new URL(url).pathname, setup=await request(b,setupPath);assert.equal(setup.headers.get('referrer-policy'),'same-origin');const setupWho={cookie:cookie(setup)},setupCsrf=token(await setup.text(),'auth_csrf');
      const setupToken=new URLSearchParams(new URL(url).hash.slice(1)).get('token');
      assert.equal((await post(b,'/accept-invitation',setupWho,{token:setupToken,password,confirmPassword:password})).status,403);
      const values={auth_csrf:setupCsrf,token:setupToken,password,confirmPassword:password};
      assert.equal((await post(b,'/accept-invitation/inspect',setupWho,{token:setupToken})).status,403);
      assert.equal((await post(b,'/accept-invitation/inspect',setupWho,values)).status,200);
      assert.equal((await post(b,'/accept-invitation',setupWho,values)).status,303);assert.equal((await post(b,'/accept-invitation/inspect',setupWho,values)).status,410);assert.equal((await post(b,'/accept-invitation',setupWho,values)).status,410);
      assert.ok(await db('account_password').where({user_id:userId}).first());assert.equal(await db('local_admin_credential').where({user_id:userId}).first(),undefined);await login(a,'invite@connections.test');
      response=await post(a,'/admin/users',admin,{csrf,first_name:'Expired',last_name:'User',email:'expired@connections.test',roles:String(role.role_id)});const expiredPath=response.headers.get('location').split('?')[0];
      await post(a,`${expiredPath}/worker-invite`,admin,{csrf});const expired=await db('account_setup_token').where({user_id:Number(expiredPath.split('/').at(-1))}).first();await db('account_setup_token').where({token_hash:expired.token_hash}).update({expires_at:new Date(0)});
      const signup = await request(a, '/signup');
      assert.equal(signup.status, 200);
      const signupHtml = await signup.text();
      assert.doesNotMatch(signupHtml, /name="password"/);
      const applicantSession = { cookie: cookie(signup) };
      const application = {
        auth_csrf: token(signupHtml, 'auth_csrf'), first_name: 'Access', last_name: 'Request',
        email: 'REQUEST@connections.test', requested_role: 'Worker',
      };
      assert.equal((await post(a, '/signup', applicantSession, { ...application, auth_csrf: '' })).status, 403);
      const wrongOrigin = await request(a, '/signup', applicantSession, {
        method: 'POST', headers: { Origin: 'https://untrusted.example.test' }, body: new URLSearchParams(application),
      });
      assert.equal(wrongOrigin.status, 403);
      assert.equal((await post(a, '/signup', applicantSession, { ...application, requested_role: 'Unsupported' })).status, 422);
      const sent = await post(a, '/signup', applicantSession, application);
      assert.equal(sent.status, 303, await sent.clone().text());
      assert.match(await page(a, sent.headers.get('location'), applicantSession), /administrator will email you a link/);
      assert.equal((await post(a, '/signup', applicantSession, application)).status, 303);
      const applicants = await db('user_account').where({email:'request@connections.test'});
      assert.equal(applicants.length, 1);
      const applicant = applicants[0];
      assert.equal((await db('access_request').where({ user_id: applicant.user_id })).length, 1);
      assert.equal(await db('user_role').where({ user_id: applicant.user_id }).first(), undefined);
      assert.match(await page(a, '/admin/users?tab=requests', admin), /request@connections.test/);
      const approvePath = `/admin/users/${applicant.user_id}/approve`;
      const decision = { csrf, role_id: String(role.role_id) };
      await db.raw(`REVOKE UPDATE (requested_role) ON public.access_request FROM "${runtimeRole}"`);
      try {
        const blocked = await post(a, approvePath, admin, decision);
        assert.equal(blocked.status, 503);
        assert.match(await blocked.text(), /missing permission to approve this request/);
        assert.ok(await db('access_request').where({ user_id: applicant.user_id }).first());
        assert.equal(await db('user_role').where({ user_id: applicant.user_id }).first(), undefined);
      } finally {
        await db.raw(`GRANT UPDATE (requested_role) ON public.access_request TO "${runtimeRole}"`);
      }
      const approved = await request(a, approvePath, admin, {
        method: 'POST', headers: { 'X-Requested-With': 'XMLHttpRequest' }, body: new URLSearchParams(decision),
      });
      assert.equal(approved.status, 200);
      assert.match((await approved.json()).message, /setup link/);
      assert.equal((await db('user_account').where({user_id:applicant.user_id}).first()).account_status,'Invited');
      assert.equal(await db('account_password').where({user_id:applicant.user_id}).first(),undefined);
      const invite = await post(a, `/admin/users/${applicant.user_id}/worker-invite`, admin, { csrf });
      assert.equal(invite.status, 200);
      const inviteUrl = new URL((await invite.text()).match(/value="(https:\/\/[^" ]+accept-invitation#token=[a-f0-9]+)"/)[1]);
      const inviteToken = new URLSearchParams(inviteUrl.hash.slice(1)).get('token');
      const setupPage = await request(a, '/accept-invitation');
      const setupSession = { cookie: cookie(setupPage) };
      const setupValues = { auth_csrf: token(await setupPage.text(), 'auth_csrf'), token: inviteToken, password, confirmPassword: password };
      assert.equal((await post(a, '/accept-invitation', setupSession, setupValues)).status, 303);
      assert.equal((await post(a, '/accept-invitation', setupSession, setupValues)).status, 410);
      const activated = await login(a, 'request@connections.test');
      assert.equal((await request(a, '/field', activated)).status, 200);
      assert.equal((await request(a, '/admin', activated)).status, 403);
      const [rejected]=await db('user_account').insert({email:'reject@connections.test'}).returning('user_id');await db('access_request').insert({user_id:rejected.user_id});assert.equal((await post(a,`/admin/users/${rejected.user_id}/reject`,admin,{csrf})).status,303);assert.equal((await db('user_account').where({user_id:rejected.user_id}).first()).account_status,'Deactivated');
      // Exercise real expiration with a token whose plaintext is known to the test.
      const plain='e'.repeat(64);await db('account_setup_token').where({token_hash:expired.token_hash}).update({token_hash:createHash('sha256').update(plain).digest('hex')});assert.equal((await post(b,'/accept-invitation/inspect',setupWho,{auth_csrf:setupCsrf,token:plain})).status,410);
    });
    await t.test('offline sync is account scoped, resumable, idempotent and preserves returned history and revisions',async()=>{
      const html=await page(a,`/field/projects/${projectId}`,worker);assert.match(html,/field-offline\.js/);assert.match(html,new RegExp(`field-offline-scope" content="user-${workerId}"`));
      const headers={'X-Offline-Scope':`user-${workerId}`};let response=await request(a,'/field/reporting/sync/token',worker,{headers});assert.equal(response.status,200);const {csrf}=await response.json();
      assert.equal((await request(a,'/field/reporting/sync/token',worker,{headers:{'X-Offline-Scope':'user-99999'}})).status,403);
      const json=(values)=>({method:'POST',headers:{...headers,'X-Report-CSRF':csrf,'Content-Type':'application/json'},body:JSON.stringify(values)});
      const image=await sharp({create:{width:12,height:12,channels:3,background:'red'}}).png().toBuffer();
      const manifest={operationId:randomUUID(),action:'create',serverId:null,fields:{project_id:String(projectId),visit_date:'2026-12-03',note:'Resumable worker report'},baseAttachmentIds:[],keptAttachmentIds:[],files:[{kind:'photos',name:'mock.png',type:'image/png',size:image.length,sha256:createHash('sha256').update(image).digest('hex')}]};
      let result=await request(a,'/field/reporting/sync/start',worker,json(manifest));assert.equal(result.status,200,await result.text());
      result=await request(b,`/field/reporting/sync/${manifest.operationId}/files/0/chunks/0`,worker,{method:'PUT',headers:{...headers,'X-Report-CSRF':csrf,'Content-Type':'application/octet-stream'},body:image});assert.equal(result.status,200);
      assert.equal((await request(b,`/field/reporting/sync/${manifest.operationId}`,reviewer,{headers})).status,403);
      let completed=await request(b,`/field/reporting/sync/${manifest.operationId}/finish`,worker,json({}));assert.equal(completed.status,200,await completed.clone().text());completed=await completed.json();
      const replay=await request(a,`/field/reporting/sync/${manifest.operationId}/finish`,worker,json({}));assert.deepEqual(await replay.json(),completed);assert.equal((await db('field_report')).length,1);
      const id=completed.reportId;let report=await reports.getReport(db,{id:workerId,source:'verified'},id);
      // A child-only write changes the parent's monotonic revision in the same transaction.
      const revision=BigInt(report.report_revision);await db('field_report_detail').where({report_id:id}).update({note:'Direct detail change'});report=await reports.getReport(db,{id:workerId,source:'verified'},id);assert.ok(BigInt(report.report_revision)>revision);
      const update={...manifest,operationId:randomUUID(),action:'update',serverId:id,baseVersion:String(report.updated_at.getTime()),baseRevision:String(revision),baseAttachmentIds:report.attachments.map(file=>file.attachment_id),keptAttachmentIds:report.attachments.map(file=>file.attachment_id),files:[]};
      await request(a,'/field/reporting/sync/start',worker,json(update));assert.equal((await request(a,`/field/reporting/sync/${update.operationId}/finish`,worker,json({}))).status,409);
      const workerRole=await db('role').where({role_name:'Worker'}).first(),editPermission=await db('permission').where({permission_name:'Edit own drafts'}).first();
      await db('role_permission').where({role_id:workerRole.role_id,permission_id:editPermission.permission_id}).delete();
      assert.equal((await request(a,'/field/reporting/sync/start',worker,json({...update,operationId:randomUUID()}))).status,403);
      assert.equal((await request(a,`/field/reporting/sync/${update.operationId}/finish`,worker,json({}))).status,403);
      await db('role_permission').insert({role_id:workerRole.role_id,permission_id:editPermission.permission_id});
      await reports.reviewReport(db,{id:reviewerId,source:'verified'},id,'return','Revise the note');
      const returned=await reports.getReport(db,{id:workerId,source:'verified'},id);const revise={...update,operationId:randomUUID(),baseVersion:String(returned.updated_at.getTime()),baseRevision:String(returned.report_revision),fields:{...manifest.fields,note:'Revised after return'}};
      await request(a,'/field/reporting/sync/start',worker,json(revise));response=await request(b,`/field/reporting/sync/${revise.operationId}/finish`,worker,json({}));assert.equal(response.status,200,await response.clone().text());const revised=await response.json();assert.notEqual(revised.reportId,id);
      assert.equal((await db('field_report').where({report_id:revised.reportId}).first()).previous_report_id,id);assert.equal((await db('field_report').where({report_id:id}).first()).report_status,'Returned');
      assert.equal((await request(a,`/photos/${-revised.report.attachments[0].attachment_id}/link`,reviewer)).status,200);
      await assert.rejects(db('field_report_detail').where({report_id:id}).update({note:'Forbidden history edit'}),/historical/);
      const logoutHtml=await page(a,'/field',worker);assert.equal((await post(a,'/logout',worker,{auth_csrf:token(logoutHtml,'auth_csrf')})).status,303);assert.equal((await request(a,`/field/reporting/sync/${manifest.operationId}`,worker,{headers})).status,403);
      worker=await login(a,'worker@connections.test');
    });
    await t.test('online financial reporting and consent documents retain their production permissions',async()=>{
      const html=await page(a,`/field/reporting/new?project=${projectId}`,worker),csrf=token(html);
      const data=new FormData();for(const [key,value] of Object.entries({csrf,operation_id:randomUUID(),project_id:String(projectId),report_type:'financial',visit_date:'2026-12-03',expense_currency:'SBD',expense_items:JSON.stringify([{name:'Transport',amount:'25.50'}])}))data.set(key,value);
      assert.equal((await request(a,'/field/reporting',worker,{method:'POST',body:data})).status,303);
      const detail=await db('field_report_detail').where({report_type:'financial'}).first();assert.equal((await db('field_report_expense').where({report_id:detail.report_id}).first()).amount,'25.50');
      const workerActor={id:workerId,source:'verified'};
      const consentId=await reports.saveReport(db,workerActor,null,{project_id:String(projectId),visit_date:'2026-12-03',note:'Consent document',child_consent_obtained:'on'},[{fieldname:'consent_files',originalname:'consent.pdf',mimetype:'application/pdf',buffer:Buffer.from('%PDF-1.4\n')}]);
      const attachment=await db('field_report_attachment').where({report_id:consentId}).first();
      const existing=await reports.getReport(db,workerActor,consentId);
      const edit=new FormData();for(const [key,value] of Object.entries({csrf,operation_id:randomUUID(),project_id:String(projectId),visit_date:'2026-12-03',note:'Consent retained after online edit',version:String(existing.updated_at.getTime()),base_revision:String(existing.report_revision),preserve_child_consent:'1'}))edit.set(key,value);
      assert.equal((await request(a,`/field/reporting/${consentId}/update`,worker,{method:'POST',body:edit})).status,303);
      assert.equal((await db('field_report_detail').where({report_id:consentId}).first()).child_consent_obtained,true);
      assert.equal((await request(a,`/field/reporting/${consentId}/attachments/${attachment.attachment_id}`,worker)).status,200);
      assert.equal((await request(b,`/admin/field-reports/${consentId}/attachments/${attachment.attachment_id}`,admin)).status,200);
      assert.equal((await request(b,`/admin/field-reports/${consentId}/attachments/${attachment.attachment_id}`,reviewer)).status,404);
      await assert.rejects(pools[0]('account_password').delete(),error=>error.code==='42501');
    });
    await t.test('profile uses production credentials, enforces current password and revokes sessions',async()=>{
      let html=await page(a,'/field/profile',worker),auth_csrf=token(html,'auth_csrf');
      assert.equal((await post(a,'/field/profile',worker,{auth_csrf,email:'worker2@connections.test',currentPassword:'wrong'})).status,403);
      assert.equal((await post(a,'/field/profile',worker,{auth_csrf,email:'admin@connections.test',currentPassword:password})).status,409);
      assert.equal((await post(a,'/field/profile',worker,{auth_csrf,email:' WORKER2@CONNECTIONS.TEST ',currentPassword:password,newPassword:'Another unique password 123',confirmPassword:'Another unique password 123'})).status,303);
      assert.equal((await request(b,'/field',worker)).headers.get('location'),'/login');assert.equal((await db('user_account').where({user_id:workerId}).first()).email,'worker2@connections.test');assert.equal(await db('local_admin_credential').where({user_id:workerId}).first(),undefined);
      worker=await login(b,'worker2@connections.test','Another unique password 123');
      html=await page(a,`/admin/users/${workerId}`,admin);const csrf=token(html);assert.equal((await post(a,`/admin/users/${workerId}/deactivate`,admin,{csrf,confirm:'yes'})).status,303);assert.equal((await request(b,'/field',worker)).headers.get('location'),'/login');
    });
    await t.test('public inquiries save and staff can manage them without a screening provider',async()=>{
      const old={enabled:process.env.PUBLIC_INQUIRIES_ENABLED,origin:process.env.PUBLIC_INQUIRY_ORIGIN};process.env.PUBLIC_INQUIRIES_ENABLED='true';process.env.PUBLIC_INQUIRY_ORIGIN=origin;
      try {
        const response=await post(a,'/get-involved',null,{first_name:'Public',last_name:'Visitor',email:'visitor@connections.test',inquiry_type:'donor',country:'US',contact_consent:'on',pillars:String(pillarId),support_types:'Funding'});assert.equal(response.status,303,await response.text());
        const inquiry=await db('inquiry').where({email:'visitor@connections.test'}).first();assert.equal(inquiry.inquiry_status,'Unresolved');
        const html=await page(b,'/admin/partner-inquiries',admin);assert.match(html,/visitor@connections.test/);const csrf=token(html);
        assert.equal((await post(a,`/admin/partner-inquiries/${inquiry.inquiry_id}/notes`,admin,{csrf,notes:'Manual follow-up works'})).status,303);assert.equal((await db('inquiry').where({inquiry_id:inquiry.inquiry_id}).first()).notes,'Manual follow-up works');
        assert.equal((await request(a,'/admin/partner-inquiries',reviewer)).status,403);
      } finally {for(const [key,value] of Object.entries({PUBLIC_INQUIRIES_ENABLED:old.enabled,PUBLIC_INQUIRY_ORIGIN:old.origin})){if(value===undefined)delete process.env[key];else process.env[key]=value;}}
    });
  } finally {
    for(const server of servers)await new Promise(resolve=>server.close(resolve));for(const pool of pools)await pool.destroy();
    await db.raw(`DROP OWNED BY "${runtimeRole}"`);await db.raw(`DROP ROLE "${runtimeRole}"`);await db.destroy();
  }
});
