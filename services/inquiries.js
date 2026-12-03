const { readFileSync } = require('node:fs');
const path = require('node:path');

const inquiryTypes = new Map([
  ['donor', 'Donor'],
  ['funder', 'Funder'],
  ['university', 'University'],
  ['business', 'Business'],
  ['volunteer-mentor', 'Volunteer or mentor'],
  ['other', 'Other'],
]);
const pillarNames = new Map([
  ['education', 'Education'],
  ['clean-water', 'Clean Water'],
  ['job-creation', 'Job Creation'],
]);
const supportTypes = new Set([
  'Funding', 'Student Projects', 'Volunteering', 'Partnership', 'Mentoring', 'Expertise', 'In-kind',
]);
const countries = new Set(Array.from(
  readFileSync(path.join(__dirname, '../views/partials/inquiry-country-options.ejs'), 'utf8')
    .matchAll(/value="([A-Z]{2})"/g),
  match => match[1]
));

class InquiryValidationError extends Error {
  constructor(fields) {
    super('Check the highlighted fields.');
    this.fields = fields;
  }
}

function validateInquiry(body = {}) {
  const errors = {};
  function text(field, maxLength, requiredMessage) {
    const value = body[field] ?? '';
    if (typeof value !== 'string' || value.includes('\0')) {
      errors[field] = 'Enter a single text value.';
      return null;
    }
    const trimmed = value.trim();
    if (trimmed.length > maxLength) errors[field] = `Use ${maxLength} characters or fewer.`;
    if (!trimmed && requiredMessage) errors[field] = requiredMessage;
    return trimmed || null;
  }

  function selections(field, allowed, message) {
    const values = [body[field] ?? []].flat();
    if (values.some(value => !allowed.has(value))) errors[field] = message;
    return [...new Set(values)];
  }

  function amount(field) {
    const value = text(field, 100);
    if (value === null || errors[field]) return value;
    const format = /^\+?(?:\d+(?:\.\d*)?|\.\d+)(?:e([+-]?\d+))?$/i.exec(value);
    const exponent = Number(format?.[1] ?? 0);
    if (!format || !Number.isFinite(Number(value)) || exponent < -16000 || exponent > 10000) {
      errors[field] = 'Enter a non-negative giving amount, like 25.50.';
    }
    return value;
  }

  const type = body.inquiry_type;
  if (!inquiryTypes.has(type)) errors.inquiry_type = 'Choose an inquiry type from the list.';
  const emailMessage = 'Enter a valid email address, like name@example.com';
  const email = text('email', 254, emailMessage);
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) errors.email = emailMessage;
  const country = text('country', 2);
  if (!countries.has(country)) errors.country = 'Choose a country from the list.';
  if (body.contact_consent !== 'on') errors.contact_consent = 'Consent to being contacted is required.';
  if (![undefined, 'on'].includes(body.newsletter_opt_in)) {
    errors.newsletter_opt_in = 'Use the checkbox to choose whether to receive updates.';
  }

  const giving = type === 'donor' || type === 'funder';
  const row = {
    first_name: text('first_name', 120, 'Enter your first name.'),
    last_name: text('last_name', 120, 'Enter your last name.'),
    email,
    phone: text('phone', 80),
    organization_name: text('organization_name', 240),
    role_or_position: text('role_or_position', 240),
    country,
    state_province: text('state_province', 120),
    giving_range_min: giving ? amount('giving_range_min') : null,
    giving_range_max: giving ? amount('giving_range_max') : null,
    university: type === 'university' ? text('university', 240) : null,
    program: type === 'university' ? text('program', 240) : null,
    inquiry_message: `Inquiry type: ${inquiryTypes.get(type)}\n\n${text('inquiry_message', 5000, 'Enter a message.')}`,
    newsletter_opt_in: body.newsletter_opt_in === 'on',
    contact_consent: true,
    source_page: '/get-involved',
  };
  const pillars = selections('pillars', pillarNames, 'Remove any unavailable pillar selections.');
  const support = selections('support_types', supportTypes, 'Remove any unavailable support selections.');
  if (Object.keys(errors).length) throw new InquiryValidationError(errors);
  return { row, pillars: pillars.map(value => pillarNames.get(value)), support };
}

async function saveInquiry(db, { row, pillars, support }) {
  return db.transaction(async trx => {
    const [{ inquiry_id }] = await trx('public.inquiry').insert(row).returning('inquiry_id');
    if (pillars.length) {
      const matches = await trx('public.pillar').whereIn('pillar_name', pillars)
        .where('is_active', true).select('pillar_id');
      if (matches.length !== pillars.length) {
        throw new InquiryValidationError({ pillars: 'A selected pillar is currently unavailable. Update your selections.' });
      }
      await trx('public.inquiry_pillar').insert(matches.map(({ pillar_id }) => ({ inquiry_id, pillar_id })));
    }
    if (support.length) {
      await trx('public.inquiry_support').insert(support.map(support_type => ({ inquiry_id, support_type })));
    }
  });
}

module.exports = { countries, inquiryTypes, pillarNames, supportTypes, InquiryValidationError, validateInquiry, saveInquiry };
