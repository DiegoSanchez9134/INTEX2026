const express = require('express');
const path = require('path');
const { userInfo } = require('node:os');

// Local developer settings are optional and never override the process environment.
// Production and Node's test runner do not load the developer's private settings.
if ((!process.env.NODE_ENV || process.env.NODE_ENV === 'development') && !process.env.NODE_TEST_CONTEXT) {
  const result = require('dotenv').config({ path: path.join(__dirname, '.env.local'), quiet: true });
  if (result.error && result.error.code !== 'ENOENT') throw result.error;
}
const publicRoutes = require('./routes/public');
const workspaceRoutes = require('./routes/workspaces');
const { demoSession } = require('./middleware/demo-session');

const app = express();

app.locals.assetCdnUrl = process.env.ASSET_CDN_URL || '';

const { createDatabase, LOOPBACK_HOSTS } = require('./config/database');

// Used by the directory to detect an old running server serving newer assets.
app.locals.userManagementVersion = '3';
app.locals.inquiryManagementVersion = '4';
app.locals.fieldSyncVersion = '1';
app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));

app.disable('x-powered-by');

app.use(express.static(path.join(__dirname, 'public')));
app.use(express.urlencoded({ extended: false, limit: '20kb' }));
app.use(demoSession);
app.use((req, res, next) => {
  res.locals.path = req.path;
  res.locals.developmentWorkspace = Boolean(res.locals.demoUser);
  next();
});

app.get('/health/live', (req, res) => res.json({ status: 'ok' }));

// One configured pool is shared by database-backed services.
const useLocalDefaults = require.main === module && app.get('env') === 'development'
  && !['HOST', 'PORT', 'NAME', 'USER', 'PASSWORD'].some(key => process.env['DATABASE_' + key] !== undefined);
const databaseEnv = useLocalDefaults
  ? { ...process.env, DATABASE_HOST: '127.0.0.1', DATABASE_NAME: 'srca', DATABASE_USER: userInfo().username }
  : process.env;
const db = createDatabase(databaseEnv);
app.locals.localDatabase = app.get('env') === 'development' && LOOPBACK_HOSTS.has(databaseEnv.DATABASE_HOST);
app.locals.db = db;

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
  console.error(err);
  res.status(500).render('errors/message', 
    { 
      title: 'Something went wrong', 
      message: 'Please try again later.' 
    });
});

if (require.main === module) {
  const port = process.env.PORT || 3000;
  const host = app.get('env') === 'development' ? 'localhost' : undefined;
  app.listen(port, host, () => console.log(`SRCA listening on port ${port}`));
}
module.exports = app;
