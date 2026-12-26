/* ==========================================================================
   PyShare - Progressive Web App Service Worker
   ========================================================================== */

const CACHE_NAME = 'pyshare-shell';
const PRECACHE_RESOURCES = [
  '/guide.html',
  '/manifest.json',
  '/styles.css',
  '/client_styles.css',
  '/scripts.js',
  '/js/core/actions.js',
  '/js/core/chat.js',
  '/js/core/dialogs.js',
  '/js/core/drop-files.js',
  '/js/core/feedback-form.js',
  '/js/core/format.js',
  '/js/core/host-name.js',
  '/js/core/html.js',
  '/js/core/icons.js',
  '/js/core/mode.js',
  '/js/core/nav.js',
  '/js/core/shell.js',
  '/js/core/theme.js',
  '/js/core/toast.js',
  '/js/core/updates.js',
  '/js/core/upload-queue.js',
  '/app_icon.png',
  '/app_icon.ico'
];

self.addEventListener('install', (event) => {
  self.skipWaiting();
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => {
      return cache.addAll(PRECACHE_RESOURCES).catch(() => {});
    })
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => {
      return Promise.all(
        keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key))
      );
    }).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);

  // Dynamic endpoints must bypass cache completely
  if (
    event.request.mode === 'navigate' ||
    url.pathname.startsWith('/api/') ||
    url.pathname.startsWith('/view/') ||
    url.pathname.startsWith('/download/') ||
    url.pathname.startsWith('/login') ||
    event.request.method !== 'GET'
  ) {
    return;
  }
  // Network first with cache fallback
  event.respondWith(
    fetch(event.request)
      .then((response) => {
        if (response.status === 200) {
          const clone = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(event.request, clone));
        }
        return response;
      })
      .catch(() => caches.match(event.request))
  );
});
