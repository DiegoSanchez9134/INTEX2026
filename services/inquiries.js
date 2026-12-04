const { PAGE_SIZE } = require('./user-directory');
const { displayPillarName } = require('./pillar-labels');

const ACTIVE = ['Unresolved', 'Contacted'];
const PAST = ['Closed', 'Converted'];
function inquiryTab(query) { return ['past', 'spam'].includes(query.tab) ? query.tab : 'active'; }
function inquiryPage(query) {
  return typeof query.page === 'string' && /^[1-9]\d{0,5}$/.test(query.page) ? Math.min(Number(query.page), 10000) : 1;
}
const spamExpression = "coalesce(s.spam_override, coalesce((s.report->'assessment'->>'potential_spam')::boolean, false) OR coalesce(jsonb_array_length(s.report->'assessment'->'scam_indicators'), 0) > 0 OR coalesce(s.risk = 'High Risk', false))";
const risks = ['Unscreened', 'Low Risk', 'Needs Review', 'High Risk'];
// Split the directory into active, past and flagged inquiries, with matching counts.
async function getInquiries(db, query) {
  const tab = inquiryTab(query);
  const risk = risks.includes(query.risk) ? query.risk : '';
  const base = () => db('inquiry as i').leftJoin('inquiry_screening as s', 's.inquiry_id', 'i.inquiry_id');
  const counts = await base().select(db.raw(`count(*) filter (where i.inquiry_status in ('Unresolved', 'Contacted') and not (${spamExpression}))::integer as active, count(*) filter (where i.inquiry_status in ('Closed', 'Converted') and not (${spamExpression}))::integer as past, count(*) filter (where ${spamExpression})::integer as spam`)).first();
  function filter(q) {
    if (tab === 'spam') q.whereRaw(spamExpression);
    else q.whereIn('i.inquiry_status', tab === 'past' ? PAST : ACTIVE).whereRaw(`not (${spamExpression})`);
    if (risk) q.whereRaw("coalesce(s.risk, 'Unscreened') = ?", [risk]);
    return q;
  }
  const total = risk ? Number((await filter(base()).count('* as count').first()).count) : Number(counts[tab] || 0);
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const page = Math.min(inquiryPage(query), pages);
  const inquiries = await filter(base())
    .select('i.*', 's.state as screening_state', 's.risk as screening_risk', 's.report as screening_report', 's.screened_at', 's.spam_override', 's.override_reason')
    .select(db.raw("coalesce((select array_agg(ip.pillar_id) from inquiry_pillar ip where ip.inquiry_id = i.inquiry_id), array[]::integer[]) as pillar_ids"))
    .select(db.raw("coalesce((select array_agg(p.pillar_name order by p.pillar_name) from inquiry_pillar ip join pillar p on p.pillar_id = ip.pillar_id where ip.inquiry_id = i.inquiry_id), array[]::text[]) as pillars"))
    .select(db.raw("coalesce((select json_agg(json_build_object('type', s.support_type, 'description', s.support_description) order by s.inquiry_support_id) from inquiry_support s where s.inquiry_id = i.inquiry_id), '[]'::json) as support"))
    .orderBy('i.submitted_at', 'desc').orderBy('i.inquiry_id', 'desc')
    .limit(PAGE_SIZE).offset((page - 1) * PAGE_SIZE);
  return { tab, risk, counts, total, pages, page, inquiries: inquiries.map(item => ({ ...item, pillars: (item.pillars || []).map(displayPillarName) })) };
}
module.exports = { getInquiries, inquiryTab, inquiryPage, ACTIVE, PAST };

const SUPPORT_TYPES = ['Funding', 'Student Projects', 'Volunteering', 'Partnership', 'Mentoring', 'Expertise', 'In-kind'];
const INQUIRY_TYPES = ['donor', 'funder', 'university', 'business', 'volunteer-mentor', 'other'];
class InquiryError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}
// Public submissions and staff edits use the same basic field validation.
function parseInquiry(body, { publicSubmission = false } = {}) {
  const text = (key, max = 250) => {
    if (body[key] === undefined || body[key] === '') return null;
    if (typeof body[key] !== 'string' || body[key].trim().length > max) throw new InquiryError(`Invalid ${key.replaceAll('_', ' ')}.`);
    return body[key].trim() || null;
  };
  const first_name = text('first_name', 100), last_name = text('last_name', 100), email = text('email', 254);
  if (!first_name || !last_name || !email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new InquiryError('Enter a first name, last name, and valid email address.');
  const inquiry_type = text('inquiry_type', 30);
  if (inquiry_type && !INQUIRY_TYPES.includes(inquiry_type)) throw new InquiryError('Choose a valid inquiry type.');
  if (publicSubmission && !inquiry_type) throw new InquiryError('Choose an inquiry type.');
  let country = text('country', 100);
  if (publicSubmission && country && /^[A-Z]{2}$/.test(country)) country = new Intl.DisplayNames(['en'], { type: 'region' }).of(country);
  const inquiry_message = text('inquiry_message', 5000);
  const contact_consent = body.contact_consent === 'on' || body.contact_consent === 'yes';
  if (publicSubmission && (!country || !contact_consent)) throw new InquiryError('Enter your country and consent to being contacted.');
  const amount = key => {
    const value = text(key, 30);
    if (value === null) return null;
    if (!/^\d{1,15}(?:\.\d{1,2})?$/.test(value)) throw new InquiryError('Enter valid non-negative giving amounts with at most two decimal places.');
    return value;
  };
  const giving_range_min = amount('giving_range_min'), giving_range_max = amount('giving_range_max');
  if (giving_range_min !== null && giving_range_max !== null && Number(giving_range_min) > Number(giving_range_max)) throw new InquiryError('The minimum giving amount cannot exceed the maximum.');
  const inquiry_status = 'Unresolved';
  const array = name => body[name] === undefined ? [] : Array.isArray(body[name]) ? body[name] : [body[name]];
  const pillars = [...new Set(array('pillars'))];
  if (pillars.some(id => typeof id !== 'string' || !/^[1-9]\d{0,9}$/.test(id) || Number(id) > 2147483647)) throw new InquiryError('Choose valid pillars.');
  const support = [...new Set(array('support_types'))];
  if (support.some(value => typeof value !== 'string' || value.length > 100)) throw new InquiryError('Choose valid support types.');
  if (publicSubmission && support.some(value => !SUPPORT_TYPES.includes(value))) throw new InquiryError('Choose valid support types.');
  return { fields: { first_name, last_name, email: email.toLowerCase(), phone: text('phone', 100), organization_name: text('organization_name'), role_or_position: text('role_or_position'), country, state_province: text('state_province'), university: text('university'), program: text('program'), inquiry_message, ...(publicSubmission || body.notes !== undefined ? { notes: publicSubmission ? null : text('notes', 10000) } : {}), inquiry_type, giving_range_min, giving_range_max, contact_consent, newsletter_opt_in: body.newsletter_opt_in === 'on' || body.newsletter_opt_in === 'yes', inquiry_status }, pillars: pillars.map(Number), support };
}
function parseWorkflow(value) {
  if (typeof value !== 'string') throw new InquiryError('Choose a valid status or outcome.');
  if (['Unresolved', 'Contacted', 'Closed'].includes(value)) return { inquiry_status: value, resolution_type: null };
  if (value.startsWith('outcome:') && INQUIRY_TYPES.includes(value.slice(8))) return { inquiry_status: 'Converted', resolution_type: value.slice(8) };
  throw new InquiryError('Choose a valid status or outcome.');
}
// Check the previous status too, so an older page does not overwrite a newer change.
async function changeInquiryWorkflow(db, id, value, previousStatus, previousOutcome) {
  const next = parseWorkflow(value);
  return db.transaction(async trx => {
    const current = await trx('inquiry').where('inquiry_id', id).forUpdate().first('inquiry_status', 'resolution_type');
    if (!current) throw new InquiryError('This inquiry could not be found.', 404);
    if (current.inquiry_status !== previousStatus || (current.resolution_type || '') !== (previousOutcome || '')) throw new InquiryError('This inquiry changed since the page was loaded. Refresh the page and try again.', 409);
    if (current.inquiry_status === next.inquiry_status && (current.resolution_type || null) === next.resolution_type) return;
    await trx('inquiry').where('inquiry_id', id).update({ ...next, reviewed_at: PAST.includes(next.inquiry_status) ? trx.fn.now() : null, reviewed_by: null });
    await trx('audit_log').insert({ user_id: null, action_type: 'Updated status', entity_name: 'inquiry', record_id: id, change_summary: `Local demo; no authenticated staff identity; status ${current.inquiry_status} -> ${next.inquiry_status}; outcome ${current.resolution_type || 'none'} -> ${next.resolution_type || 'none'}.` });
  });
}
async function listPillars(db) {
  const rows = await db('pillar').select('pillar_id', 'pillar_name').orderBy('pillar_name');
  return rows.map(row => ({ ...row, pillar_name: displayPillarName(row.pillar_name) }));
}
// Save the inquiry and its selected pillars and support types together.
async function saveInquiry(db, id, input, options = {}) {
  const { fields, pillars, support } = parseInquiry(input, options);
  return db.transaction(async trx => {
    const existing = id ? await trx('inquiry').where('inquiry_id', id).forUpdate().first() : null;
    if (id && !existing) throw new InquiryError('This inquiry could not be found.', 404);
    if (pillars.length && (await trx('pillar').whereIn('pillar_id', pillars).count('pillar_id as count').first()).count != pillars.length) throw new InquiryError('One or more selected pillars no longer exist.');
    if (id) { delete fields.inquiry_status; delete fields.notes; await trx('inquiry').where('inquiry_id', id).update(fields); }
    else id = (await trx('inquiry').insert({ ...fields, source_page: options.publicSubmission ? '/get-involved' : 'admin' }).returning('inquiry_id'))[0].inquiry_id;
    const creatingPublic = options.publicSubmission && !existing;

    // A screening failure must not roll back the inquiry.
    try {
      await trx.transaction(async savepoint => {
        await savepoint('inquiry_screening')
          .insert({ inquiry_id: id, state: 'pending' })
          .onConflict('inquiry_id')
          .merge({
            state: 'pending',
            risk: 'Unscreened',
            report: '{}',
            screened_at: null,
            lease_id: null,
            lease_until: null,
            updated_at: savepoint.fn.now()
          });
      });
    } catch (error) {
      console.error('Could not queue inquiry screening:', error.code || error.name);
    }

    if (!creatingPublic) await trx('inquiry_pillar').where('inquiry_id', id).delete();
    if (pillars.length) await trx('inquiry_pillar').insert(pillars.map(pillar_id => ({ inquiry_id: id, pillar_id })));
    const current = creatingPublic ? [] : await trx('inquiry_support').where('inquiry_id', id).select('inquiry_support_id', 'support_type');
    const removed = current.filter(row => !support.includes(row.support_type)).map(row => row.inquiry_support_id);
    if (removed.length) await trx('inquiry_support').whereIn('inquiry_support_id', removed).delete();
    const added = support.filter(type => !current.some(row => row.support_type === type));
    if (added.length) await trx('inquiry_support').insert(added.map(support_type => ({ inquiry_id: id, support_type })));
    await trx('audit_log').insert({ user_id: null, action_type: existing ? 'Updated' : 'Created', entity_name: 'inquiry', record_id: id, change_summary: options.publicSubmission ? 'Public inquiry submitted.' : 'Inquiry updated through local demo; no authenticated staff identity.' });
    return id;
  });
}
// Flagged deletions keep a record of why staff removed the inquiry.
async function deleteInquiry(db, id, { spam = false, actorId = null } = {}) {
  return db.transaction(async trx => {
    const existing = await trx('inquiry').where('inquiry_id', id).forUpdate().first('inquiry_id');
    if (!existing) throw new InquiryError('This inquiry could not be found.', 404);
    await trx('inquiry_pillar').where('inquiry_id', id).delete();
    await trx('inquiry_support').where('inquiry_id', id).delete();
    await trx('inquiry').where('inquiry_id', id).delete();
    await trx('audit_log').insert({ user_id: actorId, action_type: 'Deleted', entity_name: 'inquiry', record_id: id, change_summary: spam ? 'Staff marked the inquiry as spam and permanently deleted it through local demo.' : 'Inquiry deleted through local demo; no authenticated staff identity.' });
  });
}
async function saveInquiryNotes(db, id, notes) {
  if (typeof notes !== 'string' || notes.length > 10000) throw new InquiryError('Notes must be at most 10,000 characters.');
  return db.transaction(async trx => {
    const changed = await trx('inquiry').where('inquiry_id', id).update({ notes: notes.trim() || null });
    if (!changed) throw new InquiryError('This inquiry could not be found.', 404);
    await trx('audit_log').insert({ user_id: null, action_type: 'Updated notes', entity_name: 'inquiry', record_id: id, change_summary: 'Inquiry notes updated through local demo; no authenticated staff identity.' });
  });
}
Object.assign(module.exports, { SUPPORT_TYPES, INQUIRY_TYPES, InquiryError, parseInquiry, listPillars, saveInquiry, deleteInquiry, saveInquiryNotes, parseWorkflow, changeInquiryWorkflow });
