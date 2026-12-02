const express = require('express');
const path = require('path');
const publicRoutes = require('./routes/public');
const workspaceRoutes = require('./routes/workspaces');

const app = express();
app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));
app.disable('x-powered-by');
app.use(express.static(path.join(__dirname, 'public')));
app.use(express.urlencoded({ extended: false, limit: '20kb' }));
app.use((req, res, next) => {
  res.locals.path = req.path;
  res.locals.developmentWorkspace = req.app.get('env') === 'development';
  next();
});
app.get('/health/live', (req, res) => res.json({ status: 'ok' }));
// Readiness stays unavailable until the application has a configured data store.
app.get('/health/ready', (req, res) => res.status(503).json({ status: 'not ready', reason: 'Database not configured' }));
app.use(publicRoutes);
app.use(require('./routes/donor-preview'));
app.use(workspaceRoutes);
app.use((req, res) => res.status(404).render('errors/message', { title: 'Page not found', message: 'We could not find that page.' }));
app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).render('errors/message', { title: 'Something went wrong', message: 'Please try again later.' });
});

if (require.main === module) {
  const port = process.env.PORT || 3000;
  app.listen(port, () => console.log(`SRCA listening on port ${port}`));
}
module.exports = app;
