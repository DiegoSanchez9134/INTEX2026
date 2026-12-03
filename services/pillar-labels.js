const BASIC_NEEDS_ALIASES = new Set(['water & sanitation', 'water and sanitation', 'clean water']);

function displayPillarName(value) {
  if (typeof value !== 'string') return value;
  const normalized = value.trim().toLowerCase().replace(/\s+/g, ' ');
  return BASIC_NEEDS_ALIASES.has(normalized) ? 'Basic Human Needs' : value;
}

module.exports = { displayPillarName };
