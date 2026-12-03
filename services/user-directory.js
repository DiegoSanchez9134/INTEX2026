// Directory queries for the supplied SRCA schema. All filters use bound parameters.
const PAGE_SIZE = 15;
const STATUSES = Object.freeze(['Invited', 'Active', 'Suspended', 'Deactivated']);

function filtersFromQuery(query) {
  const text = value => typeof value === 'string' ? value.trim().slice(0, 100) : '';
  const rawPage = text(query.page);
  const page = /^[1-9]\d{0,5}$/.test(rawPage) ? Math.min(Number(rawPage), 10000) : 1;
  const status = text(query.status);
  return { search: text(query.search), role: text(query.role), status: STATUSES.includes(status) ? status : '', page };
}

async function getUserDirectory(db, query) {
  const filters = filtersFromQuery(query);
  const roles = await db('role').select('role_id', 'role_name').orderBy('role_name');
  if (!roles.some(role => role.role_name === filters.role)) filters.role = '';

  function filtered() {
    const q = db('user_account as u').whereNull('u.removed_at');
    if (filters.search) {
      const pattern = `%${filters.search.replace(/[\\%_]/g, '\\$&')}%`;
      q.whereRaw("(u.first_name ILIKE ? ESCAPE '\\' OR u.last_name ILIKE ? ESCAPE '\\' OR u.email ILIKE ? ESCAPE '\\' OR concat_ws(' ', u.first_name, u.last_name) ILIKE ? ESCAPE '\\')", [pattern, pattern, pattern, pattern]);
    }
    if (filters.status) q.where('u.account_status', filters.status);
    if (filters.role) q.whereExists(db('user_role as ur').join('role as r', 'r.role_id', 'ur.role_id').select(db.raw('1')).whereRaw('ur.user_id = u.user_id').where('r.role_name', filters.role));
    return q;
  }

  const [statsResult, countResult] = await Promise.all([
    db('user_account').whereNull('removed_at').select(db.raw("count(*)::integer as total, count(*) filter (where account_status = 'Active')::integer as active, count(*) filter (where account_status = 'Invited')::integer as invited, count(*) filter (where account_status in ('Suspended', 'Deactivated'))::integer as inactive" )).first(),
    filtered().count({ count: 'u.user_id' }).first()
  ]);
  const total = Number(countResult.count);
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  filters.page = Math.min(filters.page, pages);
  const users = await filtered()
    .select('u.user_id', 'u.first_name', 'u.last_name', 'u.email', 'u.account_status', 'u.created_at', 'u.last_login_at')
    .select(db.raw("coalesce((select array_agg(r.role_name order by r.role_name) from user_role ur join role r on r.role_id = ur.role_id where ur.user_id = u.user_id), array[]::text[]) as roles"))
    .orderByRaw("lower(coalesce(u.last_name, '')), lower(coalesce(u.first_name, '')), u.user_id")
    .limit(PAGE_SIZE).offset((filters.page - 1) * PAGE_SIZE);
  return { filters, roles, statuses: STATUSES, stats: statsResult, users, total, pages, pageSize: PAGE_SIZE };
}
module.exports = { getUserDirectory, filtersFromQuery, PAGE_SIZE, STATUSES };
