const CACHE = 'srca-field-offline-v19';
const SHELL = ['/field-offline-shell.html','/css/field-offline.css','/css/field-detail.css','/js/field-session.js','/js/field-offline.js','/js/report-type.js','/js/report-education.js','/js/field-sync.js'];
// Cache the field shell and its assets before the worker starts handling offline visits.
self.addEventListener('install', event => event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(SHELL)).then(() => self.skipWaiting())));
self.addEventListener('activate', event => event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(key => key.startsWith('srca-field-offline-') && key !== CACHE).map(key => caches.delete(key)))).then(() => self.clients.claim())));
// Try the network first and fall back to the saved shell when it is unavailable.
self.addEventListener('fetch', event => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || url.origin !== self.location.origin) return;
  if (event.request.mode === 'navigate' && (url.pathname === '/field' || /^\/field\/projects\/\d+$/.test(url.pathname) || url.pathname === '/field/reporting' || url.pathname === '/field/reporting/new' || /^\/field\/reporting\/\d+(?:\/edit)?$/.test(url.pathname))) {
    event.respondWith(fetch(event.request).catch(() => caches.match('/field-offline-shell.html')));
  } else if (SHELL.includes(url.pathname)) {
    event.respondWith(fetch(event.request).catch(() => caches.match(url.pathname)));
  }
});
