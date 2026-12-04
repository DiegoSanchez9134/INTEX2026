const express = require('express');
const path = require('path');

// Local developer settings are optional and never override the process environment.
// Production and Node's test runner do not load the developer's private settings.
if ((!process.env.NODE_ENV || process.env.NODE_ENV === 'development') && !process.env.NODE_TEST_CONTEXT) {
  for (const filename of ['.env.local', '.env']) {
    const result = require('dotenv').config({ path: path.join(__dirname, filename), quiet: true });
    if (result.error && result.error.code !== 'ENOENT') throw result.error;
  }
}
const publicRoutes = require('./routes/public');
const workspaceRoutes = require('./routes/workspaces');
const { demoSession } = require('./middleware/demo-session');
const { createProductionAuth } = require('./services/production-auth');

function createApp(options = {}) {
const app = express();
if (options.env) app.set('env', options.env);

app.locals.assetCdnUrl = process.env.ASSET_CDN_URL || '';

const { createDatabase, LOOPBACK_HOSTS } = require('./config/database');

// Used by the directory to detect an old running server serving newer assets.
app.locals.userManagementVersion = '4';
app.locals.inquiryManagementVersion = '5';
app.locals.fieldSyncVersion = '1';
app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));

app.disable('x-powered-by');
app.locals.fieldOfflineEnabled = app.get('env') !== 'production' || (options.authEnv || process.env).FIELD_OFFLINE_ENABLED === 'true';

// Serve only the static shell; private data is fetched after verified sign-in.
app.use(require('./middleware/production-offline'));
app.use(express.static(path.join(__dirname, 'public')));
app.use(express.urlencoded({ extended: false, limit: '20kb' }));
app.use(demoSession);
app.use((req, res, next) => {
  res.locals.path = req.path;
  res.locals.developmentWorkspace = Boolean(res.locals.demoUser);
  res.locals.fieldOfflineScope = (res.locals.demoUser || res.locals.fieldUser)
    ? require('./services/field-offline-scope').fieldOfflineScope(req) : null;
  next();
});

app.get('/health/live', (req, res) => res.json({ status: 'ok' }));

// Connect only when database settings were explicitly provided. Developers without
// database credentials can still use the local demo fixtures and admin screens.
const db = Object.hasOwn(options, 'db') ? options.db : createDatabase(process.env);
app.locals.localDatabase = app.get('env') === 'development' && LOOPBACK_HOSTS.has(process.env.DATABASE_HOST);
app.locals.db = db;
app.use(createProductionAuth({ app, db, env: options.authEnv || process.env }));

if (app.get('env') === 'development') {
  const projectActorId = process.env.LOCAL_PROJECT_ACTOR_ID;
  if (/^[1-9]\d{0,9}$/.test(projectActorId || '') && Number(projectActorId) <= 2147483647) {
    app.locals.localProjectActorId = Number(projectActorId);
  }
}

// This prototype directory is available only with an explicit opt-in and a local database.
if (process.env.LOCAL_USER_DIRECTORY === 'true' && app.get('env') === 'development' &&
    app.locals.localDatabase && db) {
  app.locals.localUserDirectoryDb = db;
  const actorId = process.env.LOCAL_USER_ACTOR_ID;
  if (/^[1-9]\d{0,9}$/.test(actorId || '') && Number(actorId) <= 2147483647) app.locals.localUserActorId = Number(actorId);
}
if (process.env.LOCAL_INQUIRIES === 'true' && app.get('env') === 'development' &&
    app.locals.localDatabase && db) {
  app.locals.localInquiriesDb = db;
  require('./services/inquiry-screening').startScreeningWorker(db);
}
if (app.get('env') === 'production' && db && app.locals.productionAuthService) {
  require('./services/inquiry-screening').startScreeningWorker(db);
}
app.get('/health/ready', async (_req, res) => {
  res.set('Cache-Control', 'no-store');

  if (!db) {
    return res.status(503).json({
      status: 'not ready',
      reason: 'Database not configured',
    });
  }

  try {
    await db.raw('SELECT 1');
    return res.json({ status: 'ok' });
  } catch (error) {
    console.error('Database readiness check failed:', error.code || error.name);
    return res.status(503).json({
      status: 'not ready',
      reason: 'Database unavailable',
    });
  }
});

app.use(publicRoutes);

app.use(require('./routes/inquiries'));

app.use(require('./routes/users'));

app.use(require('./routes/field-reports'));

app.use(workspaceRoutes);

app.use(require('./srca-photo-routes')(db));

app.use((req, res) => 
  res.status(404).render('errors/message', 
    { 
      title: 'Page not found', message: 'We could not find that page.' 
    }));

app.use((err, req, res, next) => {
  console.error('Request failed:', err.code || err.name);
  res.status(500).render('errors/message', 
    { 
      title: 'Something went wrong', 
      message: 'Please try again later.' 
    });
});

return app;
}
const app = createApp();
if (require.main === module) {
  const port = process.env.PORT || 3000;
  const host = app.get('env') === 'development' ? '0.0.0.0' : undefined;
  app.listen(port, host, () => console.log(`SRCA listening on ${host || 'all interfaces'}:${port}`));
}
module.exports = app;
module.exports.createApp = createApp;
