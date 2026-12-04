const accessDenied = require('./access-denied');

module.exports = function workspaceAccess(req, res, next) {
  res.set('Cache-Control', 'no-store');

  if (res.locals.productionAuth) {
    if (!req.user) return res.redirect('/login');
    // Match Express's decoded, case-insensitive parameter paths as well.
    let path;
    try { path = decodeURIComponent(req.originalUrl.split('?')[0]).toLowerCase().replace(/\/+$/, ''); }
    catch { return res.sendStatus(400); }
    const permissions = req.user.permissions;
    const allowed = permission => permissions.includes(permission) ? next() : accessDenied(req, res);
    if (path.startsWith('/dev/')) return res.sendStatus(404);
    if (/^\/(?:field\/)?profile$/.test(path)) return next();
    if (/^\/my-projects(?:\/|$)/.test(path)) return allowed('View assigned projects');
    if (/^\/field(?:\/|$)/.test(path)) {
      if (/^\/field\/reporting\/\d+\/(?:edit|update|delete)$/.test(path) && !permissions.includes('Edit own drafts')) return accessDenied(req, res);
      return allowed('Submit field reports');
    }
    if (/^\/admin\/(?:report-reviews|field-reports)(?:\/|$)/.test(path) || /^\/admin\/projects\/\d+\/reports\/latest$/.test(path)) return allowed('Review reports');
    if (/^\/admin\/users(?:\/|$)/.test(path)) return allowed('Manage access');
    if (/^\/admin\/partner-inquiries(?:\/|$)/.test(path)) return allowed('Manage inquiries');
    if (/^\/admin\/content(?:\/|$)/.test(path)) return allowed('Publish website content');
    if (/^\/admin\/child-consent-forms$/.test(path)) return allowed('Review reports');
    if (/^\/admin\/projects(?:\/|$)/.test(path) && (req.method !== 'GET' && req.method !== 'HEAD' || /\/(?:new|edit)$/.test(path))) {
      if (!permissions.includes('Manage assignments')) return accessDenied(req, res);
      return allowed('Manage projects');
    }
    if (/^\/admin\/(?:communications|finances)$/.test(path)) return allowed('Access admin workspace');
    if (req.method === 'GET' && (path === '/admin' || path === '/admin/statistics' || /^\/admin\/projects(?:\/\d+)?$/.test(path))) return allowed('Access admin workspace');
    // Other adapters contain local previews or mutations without production checks.
    return res.sendStatus(404);
  }

  if (res.locals.localDemo) {
    const path = req.originalUrl.split('?')[0];
    if (path.startsWith('/profile') && (res.locals.demoUser || res.locals.fieldUser || res.locals.viewerUser)) return next();
    if (path.startsWith('/field') && (res.locals.fieldUser || res.locals.demoUser)) return next();
    if (path.startsWith('/admin/users') && res.locals.demoUser && res.locals.demoUser.role !== 'Admin' && !res.locals.demoUser.permissions.includes('Manage access')) return accessDenied(req, res);
    if (res.locals.demoUser) return next();
    if (res.locals.fieldUser || res.locals.viewerUser) return accessDenied(req, res);
    return res.redirect('/login');
  }

  return res.status(503).render('errors/message', {
    title: 'Workspace unavailable',
    message: 'Staff workspaces will be available after secure sign-in and data storage are implemented.'
  });
};
