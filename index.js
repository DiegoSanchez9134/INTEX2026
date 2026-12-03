const express = require('express');
const path = require('path');
const { userInfo } = require('node:os');
const publicRoutes = require('./routes/public');
const workspaceRoutes = require('./routes/workspaces');
const { demoSession } = require('./middleware/demo-session');

const app = express();

const knex = require('knex');
const { readFileSync } = require('node:fs');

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

// Readiness stays unavailable until the application has a configured data store.
const dbSettings = {
  host: process.env.DATABASE_HOST,
  port: Number(process.env.DATABASE_PORT || 5432),
  database: process.env.DATABASE_NAME,
  user: process.env.DATABASE_USER,
  password: process.env.DATABASE_PASSWORD,
};

// A plain local start can use Postgres.app without supplying connection variables.
if (require.main === module && app.get('env') === 'development'
    && !['HOST', 'PORT', 'NAME', 'USER', 'PASSWORD'].some(key => process.env['DATABASE_' + key] !== undefined)) {
  dbSettings.host = '127.0.0.1';
  dbSettings.database = 'srca';
  dbSettings.user = userInfo().username;
}

const localDatabase = app.get('env') === 'development'
  && ['127.0.0.1', 'localhost', '::1'].includes(dbSettings.host);

const dbConfigured = [
  dbSettings.host,
  dbSettings.database,
  dbSettings.user,
  localDatabase || dbSettings.password,
].every(Boolean);

const db = dbConfigured
  ? knex({
      client: 'pg',
      connection: {
        ...dbSettings,
        ssl: localDatabase ? false : {
          ca: readFileSync(path.join(__dirname, 'srca-rds-ca.pem'), 'utf8'),
          rejectUnauthorized: true,
        },
        connectionTimeoutMillis: 3000,
      },
      pool: { min: 0, max: 5 },
      acquireConnectionTimeout: 5000,
    })
  : null;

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
    console.error('Aurora readiness check failed:', error.code || error.name);
    return res.status(503).json({
      status: 'not ready',
      reason: 'Database unavailable',
    });
  }
});

app.locals.db = db;
app.locals.localDatabase = localDatabase;
app.use(publicRoutes);

app.use(require('./routes/donor-preview'));

app.use(require('./routes/users'));

app.use(workspaceRoutes);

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