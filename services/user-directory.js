// Directory queries for the supplied SRCA schema. All filters use bound parameters.
const PAGE_SIZE = 15;
const STATUSES = Object.freeze(['Invited', 'Active', 'Suspended', 'Deactivated']);

function filtersFromQuery(query) {
  const text = value => typeof value === 'string' ? value.trim().slice(0, 100) : '';
  const rawPage = text(query.page);
  const page = /^[1-9]\d{0,5}$/.test(rawPage) ? Math.min(Number(rawPage), 10000) : 1;
  const tab = text(query.tab);
  return { search: text(query.search), tab: ['active', 'inactive', 'requests'].includes(tab) ? tab : 'active', page };
}

// Keep the search, tab and pagination filters together so the counts match the table.
async function getUserDirectory(db, query) {
  const filters = filtersFromQuery(query);

  function filtered() {
    const q = db('user_account as u').whereNull('u.removed_at');
    const request = db('access_request as ar').select(db.raw('1')).whereRaw('ar.user_id = u.user_id');
    if (filters.tab === 'requests') q.where('u.account_status', 'Invited').whereExists(request);
    else if (filters.tab === 'active') q.where('u.account_status', 'Active').whereNotExists(request);
    else q.whereIn('u.account_status', ['Invited', 'Suspended', 'Deactivated']).whereNotExists(request);
    if (filters.search) {
      const pattern = `%${filters.search.replace(/[\\%_]/g, '\\$&')}%`;
      q.whereRaw("(u.first_name ILIKE ? ESCAPE '\\' OR u.last_name ILIKE ? ESCAPE '\\' OR u.email ILIKE ? ESCAPE '\\' OR concat_ws(' ', u.first_name, u.last_name) ILIKE ? ESCAPE '\\' OR EXISTS (SELECT 1 FROM user_role ur JOIN role r ON r.role_id = ur.role_id WHERE ur.user_id = u.user_id AND (r.role_name ILIKE ? ESCAPE '\\' OR (CASE r.role_name WHEN 'Worker' THEN 'Field Staff' WHEN 'Tech/Admin Staff' THEN 'Tech' ELSE r.role_name END) ILIKE ? ESCAPE '\\')) OR EXISTS (SELECT 1 FROM access_request ar WHERE ar.user_id = u.user_id AND (ar.requested_role ILIKE ? ESCAPE '\\' OR (CASE ar.requested_role WHEN 'Worker' THEN 'Field Staff' WHEN 'Tech/Admin Staff' THEN 'Tech' ELSE ar.requested_role END) ILIKE ? ESCAPE '\\')))", [pattern, pattern, pattern, pattern, pattern, pattern, pattern, pattern]);
    }
    return q;
  }

  const countResult = await filtered().count({ count: 'u.user_id' }).first();
  const total = Number(countResult.count);
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  filters.page = Math.min(filters.page, pages);
  const users = await filtered()
    .select('u.user_id', 'u.first_name', 'u.last_name', 'u.email', 'u.account_status', 'u.created_at', 'u.last_login_at')
    .select(db.raw("coalesce((select array_agg(r.role_name order by r.role_name) from user_role ur join role r on r.role_id = ur.role_id where ur.user_id = u.user_id), array[]::text[]) as roles"))
    .select(db.raw('(select ar.requested_role from access_request ar where ar.user_id = u.user_id) as requested_role'))
    .orderByRaw("lower(coalesce(u.last_name, '')), lower(coalesce(u.first_name, '')), u.user_id")
    .limit(PAGE_SIZE).offset((filters.page - 1) * PAGE_SIZE);
  return { filters, users, total, pages, pageSize: PAGE_SIZE };
}
module.exports = { getUserDirectory, filtersFromQuery, PAGE_SIZE, STATUSES };
