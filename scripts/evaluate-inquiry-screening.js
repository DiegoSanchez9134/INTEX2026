// Uses fictional examples only; requires an explicitly configured model and API key.
const cases = require('../tests/fixtures/screening-evaluation.json');
const { analyze } = require('../services/inquiry-screening');
async function main() {
  const provider = process.env.INQUIRY_SCREENING_PROVIDER || 'openai';
  const key = provider === 'gemini' ? process.env.GEMINI_API_KEY : process.env.OPENAI_API_KEY;
  if (!['openai', 'gemini'].includes(provider) || !key || !process.env.INQUIRY_SCREENING_MODEL) throw new Error('Configure the provider, its API key and INQUIRY_SCREENING_MODEL. Check your provider billing before running.');
  const results = [];
  for (const entry of cases) {
    try {
      const a = await analyze({ ...entry, inquiry_message: entry.message });
      results.push({ id: entry.id, expected_type: entry.expected_type, actual_type: a.inquiry_type, expected_pillar: entry.expected_pillar, actual_pillar: a.pillar, expected_spam: entry.spam, predicted_spam: a.potential_spam || a.risk === 'High Risk', expected_missing: entry.missing, predicted_missing: a.missing_information.length > 0 });
    } catch (error) { results.push({ id: entry.id, error: error.message }); }
  }
  const ok = results.filter(x => !x.error);
  const count = fn => ok.filter(fn).length;
  const metric = { total: cases.length, evaluated: ok.length, errors: results.length - ok.length, type_matches: count(x => x.actual_type.toLowerCase() === x.expected_type.toLowerCase()), pillar_matches: count(x => x.actual_pillar.toLowerCase() === x.expected_pillar.toLowerCase()), spam_true_positive: count(x => x.expected_spam && x.predicted_spam), spam_false_positive: count(x => !x.expected_spam && x.predicted_spam), spam_false_negative: count(x => x.expected_spam && !x.predicted_spam), spam_true_negative: count(x => !x.expected_spam && !x.predicted_spam), missing_matches: count(x => x.expected_missing === x.predicted_missing) };
  process.stdout.write(JSON.stringify({ provider, model: process.env.INQUIRY_SCREENING_MODEL, date: new Date().toISOString(), metric, results }, null, 2) + '\n');
  if (metric.errors) process.exitCode = 1;
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
