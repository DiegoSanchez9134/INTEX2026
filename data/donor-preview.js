// Entirely fictional records for local design review. This is not persistent storage.
// User and ledger records are separate, mirroring the intended integration boundary.
const users = [
  { id: 'd1', name: 'Avery Example', username: 'avery.example', email: 'avery@example.test', organization: 'Example Community Fund', role: 'Donor', location: 'Utah, United States', joined: '2026-03-12' },
  { id: 'd2', name: 'Morgan Sample', username: 'morgan.sample', email: 'morgan@example.test', organization: '', role: 'Donor', location: 'California, United States', joined: '2026-05-06' },
  { id: 'd3', name: 'Jordan Demo', username: 'jordan.demo', email: 'jordan@example.test', organization: 'Sample Partners', role: 'Donor', location: 'Queensland, Australia', joined: '2026-06-21' },
  { id: 'd4', name: 'Taylor Placeholder', username: 'taylor.placeholder', email: 'taylor@example.test', organization: '', role: 'Donor', location: '', joined: '2026-09-01' },
  ...Array.from({ length: 14 }, (_, i) => ({ id: `sample-${i + 1}`, name: `Sample Donor ${String(i + 1).padStart(2, '0')}`, username: `sample${i + 1}`, email: `sample${i + 1}@example.test`, organization: i % 3 === 0 ? 'Example Organization' : '', role: 'Donor', location: '', joined: '2026-10-01' })),
  { id: 'd5', name: 'Casey Illustrative', username: 'casey.illustrative', email: 'casey@example.test', organization: 'Example Horizons Foundation', role: 'Donor', location: 'Oregon, United States', joined: '2026-11-01' },
  { id: 'f1', name: 'Sample Funder', username: 'sample.funder', email: 'funder@example.test', organization: 'Example Institution', role: 'Funder', location: '', joined: '2026-01-01' }
];

// Amounts are integer cents in SBD. An explicit userId is the only association;
// unlinked ledger entries and grants are not attributed to an individual donor.
const transactions = [
  { id: 't1', userId: 'd1', type: 'Income', category: 'Donations', amountCents: 250000, date: '2026-10-10', description: 'General support' },
  { id: 't2', userId: 'd1', type: 'Income', category: 'Donations', amountCents: 125000, date: '2026-06-02', description: 'Education support' },
  { id: 't3', userId: 'd2', type: 'Income', category: 'Donations', amountCents: 100000, date: '2026-08-15', description: 'General support' },
  { id: 't4', userId: 'd3', type: 'Income', category: 'Donations', amountCents: 500000, date: '2026-11-03', description: 'Community support' },
  { id: 't5', userId: null, type: 'Income', category: 'Donations', amountCents: 75000, date: '2026-11-08', description: 'Unlinked donation' },
  { id: 't6', userId: 'f1', type: 'Income', category: 'Grants & sponsorships', amountCents: 800000, date: '2026-10-25', description: 'Example grant' }
];

// Curation is illustrative only; these narratives are fictional design copy.
// No donation threshold is implied, and these entries are not a proposed DB schema.
const spotlights = [
  { userId: 'd1', focus: 'Education & opportunity', story: 'An example of an organization interested in helping open doors to education and opportunity.', color: 'sage' },
  { userId: 'd3', focus: 'Community partnerships', story: 'An example of a partner interested in working alongside communities for lasting change.', color: 'ocean' },
  { userId: 'd5', focus: 'Long-term support', story: 'An example of a foundation interested in supporting community-led work over time.', color: 'gold' }
];

module.exports = { users, transactions, spotlights };
