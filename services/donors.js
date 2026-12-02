const PAGE_SIZE = 6;
const HISTORY_PAGE_SIZE = 15;

function pageNumber(value, lastPage) {
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed > 0 ? Math.min(parsed, lastPage) : 1;
}
function formatMoney(cents) {
  return `SBD ${new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(cents / 100)}`;
}
function dateLabel(value) {
  if (!value) return '—';
  const [year, month, day] = value.split('-').map(Number);
  return new Intl.DateTimeFormat('en', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }).format(new Date(Date.UTC(year, month - 1, day)));
}

// Spotlights are curated explicitly. A name, a role, or an amount alone must not
// turn an individual donor into an organizational highlight.
function buildDonorPage(data, query = {}, basePath = '/admin/donors') {
  const text = typeof query.q === 'string' ? query.q.trim().slice(0, 120) : '';
  const linkedDonations = data.transactions.filter(t => t.type === 'Income' && t.category === 'Donations' && t.userId);
  const featured = (data.spotlights || []).flatMap(spotlight => {
    const user = data.users.find(item => item.id === spotlight.userId && item.role === 'Donor' && item.organization?.trim());
    if (!user) return [];
    const donations = linkedDonations.filter(t => t.userId === user.id).sort((a, b) => b.date.localeCompare(a.date) || a.id.localeCompare(b.id));
    return [{ ...user, spotlight, donations, totalCents: donations.reduce((sum, donation) => sum + donation.amountCents, 0), lastDonation: donations[0]?.date || null }];
  });
  const normalized = text.toLocaleLowerCase();
  const filtered = featured.filter(user => [user.name, user.organization, user.spotlight.focus].some(value => (value || '').toLocaleLowerCase().includes(normalized)));
  const lastPage = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const page = pageNumber(query.page, lastPage);
  const selected = typeof query.donor === 'string' ? (featured.find(user => user.id === query.donor) || null) : null;
  const donationPages = Math.max(1, Math.ceil((selected?.donations.length || 0) / HISTORY_PAGE_SIZE));
  const donationPage = pageNumber(query.donationPage, donationPages);
  function url(changes = {}, hash = '') {
    const options = { q: text, page, ...changes };
    const search = new URLSearchParams();
    Object.entries(options).forEach(([key, value]) => {
      if (value !== undefined && value !== null && value !== '' && !(key === 'page' && Number(value) === 1) && !(key === 'donationPage' && Number(value) === 1)) search.set(key, String(value));
    });
    return `${basePath}${search.size ? `?${search}` : ''}${hash}`;
  }
  return {
    basePath, text, page, lastPage, total: filtered.length,
    first: filtered.length ? (page - 1) * PAGE_SIZE + 1 : 0,
    last: Math.min(page * PAGE_SIZE, filtered.length),
    donors: filtered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE),
    selected, donationPage, donationPages,
    selectedDonations: selected ? selected.donations.slice((donationPage - 1) * HISTORY_PAGE_SIZE, donationPage * HISTORY_PAGE_SIZE) : [],
    donationFirst: selected?.donations.length ? (donationPage - 1) * HISTORY_PAGE_SIZE + 1 : 0,
    donationLast: selected ? Math.min(donationPage * HISTORY_PAGE_SIZE, selected.donations.length) : 0,
    url, formatMoney, dateLabel
  };
}
module.exports = { buildDonorPage, PAGE_SIZE, HISTORY_PAGE_SIZE };
