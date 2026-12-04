// Field report validation and attachment handling.
const test = require('node:test');
const assert = require('node:assert/strict');
const { parseReport, prepareFiles } = require('../services/field-reports');
const sharp = require('sharp');
const valid = { project_id:'1', visit_date:'2026-12-02', note:'A visit', beneficiary_count:'0', latitude:'-9.123456', longitude:'160.123456' };
test('report validation preserves zero and rejects invalid dates, numbers and GPS pairs', () => {
  assert.equal(parseReport(valid).beneficiary_count, 0);
  assert.equal(parseReport({...valid,students_assigned:'5',students_attended:'0'}).students_attended,0);
  assert.equal(parseReport({...valid,students_assigned:'',students_attended:''}).students_assigned,null);
  for (const changes of [{visit_date:'2026-02-30'}, {employee_count:'-1'}, {monthly_revenue:'1.234'}, {longitude:''}, {latitude:'91'}, {note:' '}, {project_id:'0'}, {students_assigned:'-1'}, {students_assigned:'1.5'}, {students_assigned:'5',students_attended:'6'}]) assert.throws(() => parseReport({...valid,...changes}));
});
test('report attachments validate content and resize images', async () => {
  const image = await sharp({create:{width:2000,height:100,channels:3,background:'red'}}).png().toBuffer();
  const files = await prepareFiles([{fieldname:'photos',originalname:'large.png',buffer:image},{fieldname:'consent_files',originalname:'form.pdf',buffer:Buffer.from('%PDF-1.4\n')}]);
  assert.equal(files[0].content_type,'image/jpeg');
  assert.equal((await sharp(files[0].content).metadata()).width,1600);
  assert.equal(files[1].kind,'child_consent');
  await assert.rejects(prepareFiles([{fieldname:'photos',originalname:'fake.jpg',buffer:Buffer.from('not an image')}]),/valid JPEG/);
  await assert.rejects(prepareFiles([{fieldname:'photos',originalname:'form.pdf',buffer:Buffer.from('%PDF-1.4\n')}]),/valid JPEG/);
});

test('financial reports require itemized positive monetary amounts', () => {
  const base={project_id:'1',visit_date:'2026-12-02',report_type:'financial',expense_currency:'SBD',expense_items:JSON.stringify([{name:' Supplies ',amount:'10.25'}])};
  assert.deepEqual(parseReport(base).expense_items,[{name:'Supplies',amount:'10.25'}]);
  for (const items of [[],[{name:'',amount:'1'}],[{name:'Item',amount:'0'}],[{name:'Item',amount:'1.234'}],[{name:'Item',amount:'-2'}],Array.from({length:21},()=>({name:'x',amount:'1'}))]) assert.throws(()=>parseReport({...base,expense_items:JSON.stringify(items)}));
  assert.throws(()=>parseReport({...base,expense_items:'invalid'}));
});

test('general reports can include optional SBD expenses', () => {
  const base = {project_id:'1', visit_date:'2026-12-02', note:'Visit', expense_currency:'SBD'};
  assert.deepEqual(parseReport({...base, expense_items:'[]'}).expense_items, []);
  assert.deepEqual(parseReport({...base, expense_items:'[{\"name\":\"Fuel\",\"amount\":\"12.50\"}]'}).expense_items, [{name:'Fuel', amount:'12.50'}]);
});
