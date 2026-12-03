// These roles correspond to staff, field staff, and board members in the supplied schema.
const STAFF_ROLES = new Set(['Worker', 'Employee / Project Manager', 'Board Member', 'Tech/Admin Staff', 'Leadership / Administrator', 'Partner', 'Donor']);
function canAssignProjects(roleNames) { return roleNames.some(name => STAFF_ROLES.has(name)); }
module.exports = { canAssignProjects };
