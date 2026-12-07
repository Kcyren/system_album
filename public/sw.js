// Surgthflur - Music service worker: makes the site installable and keeps the
// app shell available offline. Music/video and API data always come from
// the network so visitors never see stale tracks or fake numbers.
// The Creator Studio's Music Studio also works offline (songs live in the browser).
const VERSION = 'sa-v16';
const SHELL = [
  '/',
  '/css/site.css',
  '/js/app.js',
  '/js/ui.js',
  '/js/fx.js',
  '/js/story.js',
  '/js/edits.js',
  '/media/flame-cover.jpg',
  '/brand/logo-mark.svg',
  '/brand/logo-animated.svg',
  '/brand/wordmark-animated.svg',
  '/manifest.webmanifest',
  '/icons/icon.svg',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
];
// Music Studio: saved when the worker installs (each on its own, so one missing file can't block it)
const MUSIC = ['app', 'beats', 'chords', 'cloud', 'collab', 'dj', 'engine', 'fader', 'icons', 'ideas', 'keys', 'knob', 'launchpad', 'library', 'lyrics',
  'pianoroll', 'practice', 'rec-worklet', 'reference', 'rhymes', 'sliders', 'song', 'templates', 'tuner', 'tune-worklet', 'video', 'voicebeat'];
const STUDIO = ['/studio', '/css/studio.css', '/js/studio.js', '/studio.webmanifest', '/icons/apple-touch-icon.png', '/icons/icon-maskable-512.png',
  ...MUSIC.map((name) => `/js/music/${name}.js`)];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(VERSION)
    .then((cache) => cache.addAll(SHELL).then(() => Promise.all(STUDIO.map((url) => cache.add(url).catch(() => {})))))
    .then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== VERSION).map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== location.origin) return;
  if (url.pathname.startsWith('/api/') || url.pathname === '/unsubscribe') return;

  // The studio page: always the newest from the network; offline, the saved copy
  // (it then opens the Music Studio on this device — no sign-in needed to make music).
  if (url.pathname === '/studio' && request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response.ok && response.type === 'basic') {
            const copy = response.clone();
            caches.open(VERSION).then((cache) => cache.put('/studio', copy));
          }
          return response;
        })
        .catch(() => caches.match('/studio').then((cached) => cached || Response.error())),
    );
    return;
  }
  if (url.pathname.startsWith('/studio')) return;

  // Pages: try the network first, fall back to the cached shell when offline.
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request).catch(() => caches.match('/').then((cached) => cached || Response.error())),
    );
    return;
  }

  // Static files: always try the network first so updates show immediately,
  // and fall back to the saved copy when offline.
  event.respondWith(
    fetch(request)
      .then((response) => {
        if (response.ok) {
          const copy = response.clone();
          caches.open(VERSION).then((cache) => cache.put(request, copy));
        }
        return response;
      })
      .catch(() => caches.match(request).then((cached) => cached || Response.error())),
  );
});
