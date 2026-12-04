const { posix } = require('node:path');
// Retire any worker registered by the unscoped local-demo reporting client.
module.exports = function productionOffline(req, res, next) {
  if (req.app.get('env') !== 'production') return next();
  if (req.app.locals.fieldOfflineEnabled) return next();
  let path;
  try { path = posix.normalize(decodeURIComponent(req.path)).toLowerCase(); }
  catch { return res.sendStatus(400); }
  if (path === '/field-service-worker.js') return res.type('js').set('Cache-Control', 'no-store').send(`
self.addEventListener('install', e => e.waitUntil(self.skipWaiting()));
self.addEventListener('activate', e => e.waitUntil((async () => {
  for (const key of await caches.keys()) if (key.startsWith('srca-field-offline-')) await caches.delete(key);
  await self.registration.unregister();
})()));`);
  if (path === '/field-offline-shell.html' || path === '/js/field-offline.js' || path === '/js/field-sync.js') return res.set('Cache-Control', 'no-store').sendStatus(404);
  return next();
};
