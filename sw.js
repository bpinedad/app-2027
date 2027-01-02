const CACHE_NAME = 'personal-app-2027-v27';
const APP_SHELL = ['./', './index.html', './manifest.json', './settings-actions.js', './data-cache.js', './todo-lists.js', './markdown-renderer.js', './local-ai.js?v=27', './local-ai-worker.js?v=27'];
const INDEX_URL = new URL('./index.html', self.registration.scope).href;

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE_NAME).then(cache => cache.addAll(APP_SHELL))
  );
  self.skipWaiting();
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys().then(keys =>
      Promise.all(keys.filter(k => k !== CACHE_NAME).map(k => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', event => {
  const req = event.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== self.location.origin) {
    return;
  }

  event.respondWith((async () => {
    const cache = await caches.open(CACHE_NAME);
    try {
      const response = await fetch(req, { cache: req.mode === 'navigate' ? 'no-store' : 'default' });
      if (response.ok) {
        try {
          await cache.put(req, response.clone());
          if (req.mode === 'navigate') {
            await cache.put(INDEX_URL, response.clone());
          }
        } catch (error) {
          console.error('No se pudo actualizar el caché de la app:', error);
        }
      }
      return response;
    } catch (error) {
      const cached = await cache.match(req);
      if (cached) return cached;
      if (req.mode === 'navigate') {
        const cachedIndex = await cache.match(INDEX_URL);
        if (cachedIndex) return cachedIndex;
      }
      throw error;
    }
  })());
});
