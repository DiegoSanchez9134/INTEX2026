const express = require('express');
const { canInviteWorker, createWorkerInvitation } = require('../services/worker-invitations');
const { localAdminDatabase, pendingRequests, approveAdmin, REQUEST_ROLES } = require('../services/admin-access');
const { randomBytes, timingSafeEqual } = require('node:crypto');
const requireWorkspaceAccess = require('../middleware/workspace-access');
const { getUserDirectory, STATUSES } = require('../services/user-directory');
const { UserError, rolesAndUser, saveUser, deleteUser } = require('../services/user-management');
const { getUserProjects, updateUserProjects } = require('../services/user-projects');
const { actorHasPermission } = require('../services/access-control');
const productionAccounts = require('../services/production-accounts');

// Production uses the verified session identity and database-backed Manage access permission.
function createUserRouter({ authorize, context }) {
  const router = express.Router();
  router.use('/admin/users', authorize);
  // These checks are shared by the user forms and account actions.
  function csrf(req) {
    if (!req.session.userCsrf) req.session.userCsrf = randomBytes(32).toString('hex');
    return req.session.userCsrf;
  }
  function validCsrf(req, res, next) {
    const token = req.body?.csrf;
    if (typeof token !== 'string' || !/^[a-f0-9]{64}$/.test(token) || !req.session.userCsrf || !timingSafeEqual(Buffer.from(token, 'hex'), Buffer.from(req.session.userCsrf, 'hex'))) return res.status(403).send('Invalid request token. Reload the page and try again.');
    next();
  }
  function enabled(req, res, next) {
    const { db, actor } = context(req);
    if (!db || !actor) return res.status(503).render('errors/message', { title: 'Account changes unavailable', message: 'The database and an authorized account are required to change users.' });
    next();
  }
  function idFrom(req) {
    if (!/^[1-9]\d{0,9}$/.test(req.params.id) || Number(req.params.id) > 2147483647) throw new UserError('The account could not be found.', 404);
    return Number(req.params.id);
  }
  function reportError(error, res, next) {
    if (error instanceof UserError) return res.status(error.status).render('errors/message', { title: 'Account unavailable', message: error.message });
    if (error.code === '23505') return res.status(409).render('errors/message', { title: 'Account not saved', message: 'An account with this email already exists.' });
    return next(error);
  }
  // Load the directory and access requests for the management page.
  router.get('/admin/users', async (req, res) => {
    const { db, actor } = context(req);
    if (!db) return res.render('admin/users', { title: 'User Management', directory: null, error: null, editable: false, demo: true });
    try {
      const directory = await getUserDirectory(db, req.query);
      return res.render('admin/users', { title: 'User Management', directory, error: null, editable: Boolean(actor), demo: actor?.source !== 'verified', csrf: actor ? csrf(req) : null, approved: req.query.approved === '1' });
    } catch (error) {
      console.error('User directory query failed:', error.code || error.name);
      return res.status(503).render('admin/users', { title: 'User Management', directory: null, editable: false, demo: actor?.source !== 'verified', error: 'The database could not be reached or its user schema is unavailable. Check your database settings and schema.' });
    }
  });
  router.get('/admin/users/requests/:id', enabled, async (req, res, next) => {
    try {
      const { db, actor } = context(req);
      if (!await actorHasPermission(db, actor, 'Manage access')) return res.sendStatus(403);
      const request = await pendingRequests(db).where('account.user_id', idFrom(req)).first();
      if (!request) return res.sendStatus(404);
      const roles = await db('role').whereIn('role_name', REQUEST_ROLES).select('role_id', 'role_name').orderBy('role_name');
      return res.render('admin/user-request', { title: 'Access request', request, roles, csrf: csrf(req) });
    } catch (error) { return reportError(error, res, next); }
  });
  // Handle access requests and worker invitations before managing existing users.
  router.post('/admin/users/:id/approve', validCsrf, async (req, res, next) => {
    if (res.locals.productionAuth) {
      try {
        const { db, actor } = context(req);
        const userId = idFrom(req);
        if (!await productionAccounts.reviewAccessRequest(db, userId, actor.id, Number(req.body.role_id), true)) return res.sendStatus(404);
        return req.xhr
          ? res.json({ ok: true, message: 'Request approved. Open the account details to check whether a setup link is needed.' })
          : res.redirect(303, `/admin/users/${userId}`);
      } catch (error) {
        if (error.code === '42501') {
          const object = /(?:^| - )(permission denied for (?:table|sequence) [a-z_][a-z_0-9]*)$/i.exec(error.message)?.[1];
          console.error('Access request approval database permissions:', error.code, object);
          return res.status(503).render('errors/message', {
            title: 'Approval unavailable',
            message: 'The application database account is missing permission to approve this request. The request is still pending. Ask the database administrator to check the approval grants.',
          });
        }
        return reportError(error, res, next);
      }
    }
    const db = res.locals.localDemo && localAdminDatabase(req.app);
    if (!db || !res.locals.demoUser) return res.sendStatus(503);
    try {
      const id = idFrom(req);
      if (!/^[1-9]\d{0,9}$/.test(req.body.role_id || '')) return res.status(400).send('Choose a role.');
      const approved = await approveAdmin(db, id, res.locals.demoUser, req.session.demoAdmin === true, Number(req.body.role_id));
      if (!approved) return res.sendStatus(404);
      if (req.xhr) return res.json({ ok: true });
      return res.redirect(303, '/admin/users?tab=active&approved=1');
    } catch (error) { return reportError(error, res, next); }
  });
  router.post('/admin/users/:id/reject', enabled, validCsrf, async (req, res, next) => {
    if (res.locals.productionAuth) {
      try {
        const { db, actor } = context(req);
        if (!await productionAccounts.reviewAccessRequest(db, idFrom(req), actor.id, null, false)) return res.sendStatus(404);
        return req.xhr ? res.json({ ok: true }) : res.redirect(303, '/admin/users?tab=requests');
      } catch (error) { return reportError(error, res, next); }
    }
    try {
      const { db, actor } = context(req);
      if (!await actorHasPermission(db, actor, 'Manage access')) return res.sendStatus(403);
      const id = idFrom(req);
      const removed = await db.transaction(async trx => {
        const request = await trx('access_request').where({ user_id: id }).forUpdate().first('user_id');
        if (!request) return false;
        const account = await trx('user_account').where({ user_id: id, account_status: 'Invited' }).whereNull('removed_at').forUpdate().first('user_id');
        if (!account) return false;
        if (await trx('user_role').where({ user_id: id }).first('user_id')) throw new UserError('This request has an assigned role and cannot be deleted.', 409);
        await trx('access_request').where({ user_id: id }).delete();
        await trx('local_admin_credential').where({ user_id: id }).delete();
        await trx('user_account').where({ user_id: id }).delete();
        return true;
      });
      if (!removed) return res.sendStatus(404);
      if (req.xhr) return res.json({ ok: true });
      return res.redirect(303, '/admin/users?tab=requests');
    } catch (error) { return reportError(error, res, next); }
  });
  router.post('/admin/users/:id/worker-invite', enabled, validCsrf, async (req, res, next) => {
    if (!res.locals.productionAuth && (!res.locals.localDemo || !res.locals.demoUser)) return res.sendStatus(404);
    try {
      const { db, actor } = context(req);
      const id = idFrom(req);
      const invite = res.locals.productionAuth ? await productionAccounts.createSetupInvitation(db, id, actor.id)
        : await createWorkerInvitation(db, id, res.locals.demoUser.userId || actor.id);
      const ajax = req.xhr;
      if (!invite) {
        const message = 'This account is not eligible for password setup.';
        return ajax ? res.status(409).json({ error: message }) : showForm(req, res, next, 'view', 409, message);
      }

      const url = new URL('/accept-invitation', res.locals.productionAuth ? req.app.locals.productionAuthService.origin : `http://localhost:${req.socket.localPort}`);
      // Fragments never reach ALB/nginx access logs. The setup page exchanges
      // the fragment through a same-origin, CSRF-protected POST body.
      if (res.locals.productionAuth) url.hash = 'token=' + invite.token;
      else url.searchParams.set('token', invite.token);
      res.set({ 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
      if (ajax) return res.json({ url: url.href });
      return showForm(req, res, next, 'view', 200, null, null, url.href);
    } catch (error) { return reportError(error, res, next); }
  });
  // The same forms work as full pages and inside the directory modals.
  async function showForm(req, res, next, mode, status = 200, error = null, input = null, inviteUrl = null) {
    try {
      const id = mode === 'create' ? null : idFrom(req);
      const { db, actor } = context(req);
      const { roles, user } = await rolesAndUser(db, id);
      if (id && await db('access_request').where({ user_id: id }).first('user_id')) return res.redirect(303, `/admin/users/requests/${id}`);
      const projectData = mode === 'view' ? await getUserProjects(db, id, roles.filter(role => user.roles.includes(role.role_id)).map(role => role.role_name)) : null;
      const canEditProjects = Boolean(projectData && actor && await actorHasPermission(db, actor, 'Manage assignments'));
      const workerInvite = res.locals.productionAuth
        ? mode === 'view' && ['Active', 'Invited'].includes(user.account_status) && user.roles.length > 0 && !await db('account_password').where({ user_id: id }).first()
        : mode === 'view' && Boolean(actor && res.locals.localDemo && res.locals.demoUser)
          && await db.schema.withSchema('public').hasTable('local_admin_credential') && Boolean(await canInviteWorker(db, id));
      let values = user;
      if (input) values = {
        ...user,
        first_name: typeof input.first_name === 'string' ? input.first_name : '',
        last_name: typeof input.last_name === 'string' ? input.last_name : '',
        email: typeof input.email === 'string' ? input.email : '',
        account_status: typeof input.account_status === 'string' ? input.account_status : user?.account_status,
        roles: (input.roles === undefined ? [] : Array.isArray(input.roles) ? input.roles : [input.roles]).map(Number)
      };
      return res.status(status).render('admin/user-detail', { title: mode === 'create' ? 'Add User' : mode === 'edit' ? 'Edit User' : 'User Details', mode, user: values, roles, projectData, canEditProjects, workerInvite, inviteUrl, statuses: STATUSES, csrf: csrf(req), error, actorId: actor?.id, demo: actor?.source !== 'verified', saved: req.query.saved === '1' });
    } catch (error) { return reportError(error, res, next); }
  }
  router.get('/admin/users/new', enabled, (req, res, next) => showForm(req, res, next, 'create'));
  router.get('/admin/users/:id/edit', enabled, (req, res, next) => showForm(req, res, next, 'edit'));
  router.get('/admin/users/:id', (req, res, next) => {
    if (!context(req).db) return res.status(503).render('errors/message', { title: 'User directory unavailable', message: 'Configure the database to view account details.' });
    return showForm(req, res, next, 'view');
  });
  // Create and edit go through the same validation and permission rules.
  async function save(req, res, next, mode) {
    try {
      const id = mode === 'create' ? null : idFrom(req);
      if (mode === 'deactivate' && req.body.confirm !== 'yes') throw new UserError('Confirm deactivation before continuing.');
      const { db, actor } = context(req);
      const saved = await saveUser(db, actor, id, req.body, mode === 'deactivate');
      if (req.get('X-Requested-With') === 'XMLHttpRequest') return res.json({ ok: true, userId: saved });
      return res.redirect(303, `/admin/users/${saved}?saved=1`);
    } catch (error) {
      if (mode !== 'deactivate' && (error instanceof UserError && [400, 409].includes(error.status) || error.code === '23505')) {
        if (mode === 'edit' && error.message === 'Review this access request before changing the account.') return reportError(error, res, next);
        return showForm(req, res, next, mode === 'create' ? 'create' : 'edit', error.status || 409, error.code === '23505' ? 'An account with this email already exists.' : error.message, req.body);
      }
      return reportError(error, res, next);
    }
  }
  router.post('/admin/users', enabled, validCsrf, (req, res, next) => save(req, res, next, 'create'));
  router.post('/admin/users/:id/update', enabled, validCsrf, (req, res, next) => save(req, res, next, 'edit'));
  router.post('/admin/users/:id/projects', enabled, validCsrf, async (req, res, next) => {
    try {
      const id = idFrom(req);
      const { db, actor } = context(req);
      await updateUserProjects(db, actor, id, req.body.projects);
      if (req.get('X-Requested-With') === 'XMLHttpRequest') return res.json({ ok: true, userId: id });
      return res.redirect(303, `/admin/users/${id}?saved=1`);
    } catch (error) { return reportError(error, res, next); }
  });
  router.post('/admin/users/:id/deactivate', enabled, validCsrf, (req, res, next) => save(req, res, next, 'deactivate'));
  router.post('/admin/users/:id/delete', enabled, validCsrf, async (req, res, next) => {
    try {
      if (req.body.confirm !== 'yes') throw new UserError('Confirm deletion before continuing.');
      const { db, actor } = context(req);
      await deleteUser(db, actor, idFrom(req));
      if (req.get('X-Requested-With') === 'XMLHttpRequest') return res.json({ ok: true });
      return res.redirect(303, '/admin/users?deleted=1');
    } catch (error) { return reportError(error, res, next); }
  });
  return router;
}
function resDb(req) { return req.res.locals.productionAuth ? req.app.locals.db : req.app.locals.localUserDirectoryDb; }
const localRouter = createUserRouter({
  authorize: requireWorkspaceAccess,
  context: req => ({ db: resDb(req), actor: req.user ? { id: req.user.user_id, source: 'verified', production: true } : req.session?.adminUserId ? { id: req.session.adminUserId, source: 'verified' } : req.app.locals.localUserActorId ? { id: req.app.locals.localUserActorId, source: 'demo' } : null })
});
module.exports = localRouter;
module.exports.createUserRouter = createUserRouter;
