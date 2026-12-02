const { PAGE_SIZE } = require('./user-directory');

const ACTIVE = ['New', 'Contacted'];
const PAST = ['Closed', 'Converted'];
function inquiryTab(query) { return query.tab === 'past' ? 'past' : 'active'; }
function inquiryPage(query) {
  return typeof query.page === 'string' && /^[1-9]\d{0,5}$/.test(query.page) ? Math.min(Number(query.page), 10000) : 1;
}
async function getInquiries(db, query) {
  const tab = inquiryTab(query);
  const statuses = tab === 'past' ? PAST : ACTIVE;
  const counts = await db('inquiry').select(db.raw("count(*) filter (where inquiry_status in ('New', 'Contacted'))::integer as active, count(*) filter (where inquiry_status in ('Closed', 'Converted'))::integer as past")).first();
  const total = Number(counts[tab]);
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const page = Math.min(inquiryPage(query), pages);
  const inquiries = await db('inquiry as i')
    .select('i.*')
    .select(db.raw("coalesce((select array_agg(p.pillar_name order by p.pillar_name) from inquiry_pillar ip join pillar p on p.pillar_id = ip.pillar_id where ip.inquiry_id = i.inquiry_id), array[]::text[]) as pillars"))
    .select(db.raw("coalesce((select json_agg(json_build_object('type', s.support_type, 'description', s.support_description) order by s.inquiry_support_id) from inquiry_support s where s.inquiry_id = i.inquiry_id), '[]'::json) as support"))
    .whereIn('i.inquiry_status', statuses).orderBy('i.submitted_at', 'desc').orderBy('i.inquiry_id', 'desc')
    .limit(PAGE_SIZE).offset((page - 1) * PAGE_SIZE);
  return { tab, counts, total, pages, page, inquiries };
}
async function completeInquiry(db, id) {
  return db.transaction(async trx => {
    const changed = await trx('inquiry').where({ inquiry_id: id }).whereIn('inquiry_status', ACTIVE)
      .update({ inquiry_status: 'Closed' });
    if (!changed) return false;
    await trx('audit_log').insert({ user_id: null, action_type: 'Closed', entity_name: 'inquiry', record_id: id, change_summary: 'Marked complete in the local development inquiry preview; no authenticated database user.' });
    return true;
  });
}
module.exports = { getInquiries, completeInquiry, inquiryTab, inquiryPage, ACTIVE, PAST };
