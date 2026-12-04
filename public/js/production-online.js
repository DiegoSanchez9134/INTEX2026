// Production never reads or uploads the local demo's unscoped browser data.
if ('serviceWorker' in navigator) navigator.serviceWorker.getRegistrations().then(registrations => {
  for (const registration of registrations) {
    if ([registration.active, registration.waiting, registration.installing].some(worker => worker?.scriptURL.endsWith('/field-service-worker.js'))) registration.unregister();
  }
}).catch(() => {});
if ('caches' in window) caches.keys().then(keys => Promise.all(keys.filter(key => key.startsWith('srca-field-offline-')).map(key => caches.delete(key)))).catch(() => {});
if ('indexedDB' in window) indexedDB.deleteDatabase('srca-field-local-v1');
