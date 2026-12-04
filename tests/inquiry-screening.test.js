// AI response validation and the checks used to screen inquiries.
const test = require('node:test');
const assert = require('node:assert/strict');
const { validateAssessment, emailCheck, verifyEmail, analyze, redact } = require('../services/inquiry-screening');
const assessment = { risk: 'Low Risk', potential_spam: false, summary: 'A proposal.', scam_indicators: [], spam_indicators: [], missing_information: [], inconsistencies: [], inquiry_type: 'university', pillar: 'Education', relevance_and_value: 'Education proposal', priority: 'Normal', recommended_action: 'Review.' };
test('validates structured output and requires evidence for spam or high risk', () => {
  assert.deepEqual(validateAssessment(assessment), assessment);
  assert.throws(() => validateAssessment({ ...assessment, risk: 'High Risk' }), /Unsupported/);
  assert.throws(() => validateAssessment({ ...assessment, potential_spam: true }), /Unsupported/);
  assert.throws(() => validateAssessment({ ...assessment, risk: 'Invented' }), /Invalid/);
  assert.throws(() => validateAssessment({ ...assessment, spam_indicators: ['x'], extra: 1 }), /Invalid/);
});
test('domain checks distinguish invalid and inconclusive without claiming deliverability', async () => {
  assert.equal((await emailCheck('broken')).status, 'invalid');
  assert.match((await emailCheck('a@example.org', { resolveMx: async () => [{ exchange: 'mail.example.org' }] })).detail, /Mailbox existence/);
  assert.equal((await emailCheck('a@example.org', { resolveMx: async () => { throw Object.assign(new Error(), { code: 'ENOTFOUND' }); } })).status, 'invalid');
  assert.equal((await emailCheck('a@example.org', { resolveMx: async () => { throw new Error('outage'); } })).status, 'inconclusive');
});
test('sends only a redacted contextual prompt and rejects refusal or incomplete output', async () => {
  const old = global.fetch;
  try {
    global.fetch = async (_url, options) => {
      const request = JSON.parse(options.body);
      assert.equal(request.store, false);
      assert.doesNotMatch(request.input, /private@example.org|555-123-4567|Secret Name|private notes/);
      assert.match(request.instructions, /untrusted/);
      return { ok: true, json: async () => ({ status: 'completed', output: [{ content: [{ type: 'output_text', text: JSON.stringify(assessment) }] }] }) };
    };
    const item = { first_name: 'Secret Name', email: 'private@example.org', notes: 'private notes', inquiry_message: 'Contact private@example.org or 555-123-4567', inquiry_type: 'university' };
    assert.deepEqual(await analyze(item, 'test-key', 'model'), assessment);
    global.fetch = async () => ({ ok: true, json: async () => ({ status: 'completed', output: [{ content: [{ type: 'refusal', refusal: 'No' }] }] }) });
    await assert.rejects(analyze(item, 'test-key', 'model'), /refused/);
    global.fetch = async () => ({ ok: true, json: async () => ({ status: 'incomplete', output: [] }) });
    await assert.rejects(analyze(item, 'test-key', 'model'), /incomplete/);
    await assert.rejects(analyze(item, '', ''), /not configured/);
    assert.match(redact('reach a@b.com'), /removed/);
  } finally { global.fetch = old; }
});

test('email provider uses server-side POST and treats uncertain responses conservatively', async () => {
  const old = global.fetch;
  try {
    global.fetch = async (url, options) => {
      assert.equal(url, 'https://api.zerobounce.net/v2/validate');
      assert.equal(options.method, 'POST');
      assert.equal(options.body.get('email'), 'person@localhost.invalid');
      return { ok: true, json: async () => ({ status: 'unknown', sub_status: 'greylisted' }) };
    };
    const result = await verifyEmail('person@localhost.invalid', 'example', { resolveMx: async () => [{ exchange: 'mail.example.org' }] });
    assert.equal(result.status, 'inconclusive'); assert.match(result.detail, /greylisted/);
  } finally { global.fetch = old; }
});

test('Gemini sends a structured screening request and handles quota and blocked responses', async () => {
  const old = global.fetch;
  try {
    global.fetch = async (url, options) => {
      assert.equal(url, 'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent');
      assert.equal(options.headers['x-goog-api-key'], 'test-key');
      const body = JSON.parse(options.body);
      assert.match(body.systemInstruction.parts[0].text, /untrusted/);
      assert.equal(body.generationConfig.responseMimeType, 'application/json');
      assert.ok(body.generationConfig.responseJsonSchema.properties.risk);
      assert.doesNotMatch(JSON.stringify(body.contents), /private@example.org/);
      return { ok: true, json: async () => ({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text: JSON.stringify(assessment) }] } }] }) };
    };
    assert.deepEqual(await analyze({ inquiry_message: 'Email private@example.org' }, 'test-key', 'gemini-3.5-flash-lite', 'gemini'), assessment);
    global.fetch = async () => ({ ok: false, status: 429 });
    await assert.rejects(analyze({}, 'test-key', 'model', 'gemini'), /quota/);
    global.fetch = async () => ({ ok: true, json: async () => ({ candidates: [{ finishReason: 'SAFETY' }] }) });
    await assert.rejects(analyze({}, 'test-key', 'model', 'gemini'), /blocked/);
    await assert.rejects(analyze({}, 'test-key', '../bad', 'gemini'), /Invalid AI model/);
  } finally { global.fetch = old; }
});

test('worker logs repeated database failures once and reports recovery', async () => {
  const { startScreeningWorker } = require('../services/inquiry-screening');
  const messages = [];
  let failing = true;
  const db = { transaction: async () => {
    if (failing) throw Object.assign(new Error('secret data relation "inquiry_screening" does not exist'), { code: '42P01' });
    return null;
  } };
  const stop = startScreeningWorker(db, { intervalMs: 5, logger: {
    error: (...args) => messages.push(args.join(' ')), info: (...args) => messages.push(args.join(' '))
  } });
  try {
    await new Promise(resolve => setTimeout(resolve, 35));
    assert.equal(messages.length, 1);
    assert.match(messages[0], /42P01.*inquiry_screening/);
    assert.doesNotMatch(messages[0], /secret data/);
    failing = false;
    await new Promise(resolve => setTimeout(resolve, 25));
    assert.equal(messages.length, 2);
    assert.match(messages[1], /restored/);
  } finally { stop(); }
});
