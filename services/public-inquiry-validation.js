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
const { SUPPORT_TYPES } = require('./inquiries');
const supportTypes = new Set(SUPPORT_TYPES);
// Read the same country list that appears on the form so both sides agree.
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

// Check the public form and keep errors by field so people can fix their answers.
function validateInquiry(body, availablePillars) {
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

  const givingEstimate = inquiryTypes.has(type) && type !== 'volunteer-mentor'
    ? text('giving_estimate_usd', 100) : null;
  if (givingEstimate && !errors.giving_estimate_usd && !/^\d{1,15}(?:\.\d{1,2})?$/.test(givingEstimate)) {
    errors.giving_estimate_usd = 'Enter a non-negative US dollar amount with up to two decimal places, like 25.50.';
  }
  const row = {
    first_name: text('first_name', 100, 'Enter your first name.'),
    last_name: text('last_name', 100, 'Enter your last name.'),
    email,
    phone: text('phone', 80),
    organization_name: text('organization_name', 240),
    role_or_position: text('role_or_position', 240),
    country,
    state_province: text('state_province', 120),
    giving_range_min: givingEstimate,
    giving_range_max: givingEstimate,
    university: type === 'university' ? text('university', 240) : null,
    program: type === 'university' ? text('program', 240) : null,
    inquiry_message: text('inquiry_message', 5000),
  };
  const pillars = selections('pillars', availablePillars, 'Remove any unavailable pillar selections.');
  const support = selections('support_types', supportTypes, 'Remove any unavailable support selections.');
  if (Object.keys(errors).length) throw new InquiryValidationError(errors);
  const filled = Object.fromEntries(Object.entries(row).filter(([, value]) => value !== null));
  return { ...filled, inquiry_type: type, pillars, support_types: support,
    contact_consent: body.contact_consent, newsletter_opt_in: body.newsletter_opt_in };
}

module.exports = { countries, inquiryTypes, supportTypes, InquiryValidationError, validateInquiry };
