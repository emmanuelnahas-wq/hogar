/**
 * HOGAR — Service Worker (sw.js)
 * Cacheo offline con estrategia network-first para actualizaciones rápidas + soporte Push.
 */

const CACHE_NAME = 'hogar-shell-v23';
const APP_SHELL = [
  './',
  './index.html',
  './manifest.json?v=2.14',
  './css/styles.css?v=2.19',
  './icons/favicon.svg',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './js/config.js?v=2.19',
  './js/storage.js?v=2.19',
  './js/api.js?v=2.19',
  './js/sync.js?v=2.19',
  './js/calendarSync.js?v=2.19',
  './js/ui.js?v=2.19',
  './js/modules/salud.js?v=2.19',
  './js/modules/agenda.js?v=2.19',
  './js/modules/listas.js?v=2.19',
  './js/modules/comidas.js?v=2.19',
  './js/modules/mantenimiento.js?v=2.19',
  './js/modules/gastos.js?v=2.19',
  './js/modules/usuarios.js?v=2.19',
  './js/push.js?v=2.19',
  './js/app.js?v=2.19'
];

self.addEventListener('install', function (event) {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then(function (cache) {
        return cache.addAll(APP_SHELL);
      })
      .then(function () {
        return self.skipWaiting();
      })
  );
});

self.addEventListener('activate', function (event) {
  event.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(
        keys.map(function (key) {
          if (key !== CACHE_NAME) {
            return caches.delete(key);
          }
          return null;
        })
      );
    }).then(function () {
      return self.clients.claim();
    })
  );
});

self.addEventListener('fetch', function (event) {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  // No cachear peticiones externas (Google APIs, Apps Script, CDN)
  if (url.origin !== self.location.origin) return;

  // Network-first con fallback a caché para evitar versiones viejas atascadas
  event.respondWith(
    fetch(req)
      .then(function (res) {
        if (res && res.status === 200) {
          const clone = res.clone();
          caches.open(CACHE_NAME).then(function (cache) {
            cache.put(req, clone);
          });
        }
        return res;
      })
      .catch(function () {
        return caches.match(req).then(function (cached) {
          if (cached) return cached;
          if (req.mode === 'navigate') return caches.match('./index.html');
          return new Response('Sin conexión', { status: 503, statusText: 'Offline' });
        });
      })
  );
});

// Notificaciones Push en segundo plano (cuando FCM esté configurado)
self.addEventListener('push', function (event) {
  let payload = {
    title: 'HOGAR',
    body: 'Tienes una nueva notificación en HOGAR.',
    data: { modulo: 'hoy' }
  };

  if (event.data) {
    try {
      const parsed = event.data.json();
      if (parsed.notification) {
        payload.title = parsed.notification.title || payload.title;
        payload.body = parsed.notification.body || payload.body;
      } else {
        payload.title = parsed.title || payload.title;
        payload.body = parsed.body || payload.body;
      }
      if (parsed.data) payload.data = parsed.data;
    } catch (e) {
      payload.body = event.data.text() || payload.body;
    }
  }

  event.waitUntil(
    self.registration.showNotification(payload.title, {
      body: payload.body,
      icon: './icons/icon-192.png',
      badge: './icons/icon-192.png',
      tag: (payload.data && payload.data.notifId) || ('hogar-push-' + Date.now()),
      renotify: true,
      data: payload.data,
      vibrate: [200, 100, 200]
    })
  );
});

// Al tocar una notificación, enfoca o abre la PWA
self.addEventListener('notificationclick', function (event) {
  event.notification.close();
  const data = event.notification.data || {};
  const tab = data.modulo || 'hoy';
  const targetUrl = './#tab=' + encodeURIComponent(tab);

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function (clientsList) {
      for (let i = 0; i < clientsList.length; i++) {
        const c = clientsList[i];
        if ('focus' in c) {
          c.focus();
          if (c.postMessage) {
            c.postMessage({ type: 'NAVIGATE_TAB', tab: tab });
          }
          return;
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
    })
  );
});
