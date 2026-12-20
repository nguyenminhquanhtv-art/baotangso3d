// HTV 3D Virtual Museum Service Worker
// Persistent disk caching for paintings, thumbnails, fonts, and static app shell.
// Range requests (GLB/MP4 chunk streaming) bypass the SW and are cached directly
// in CacheStorage ('htv-museum-glb-v1' / 'htv-museum-mp4-v1') by glbLoader & TurntableVideoStage.

const SHELL_CACHE = 'htv-museum-shell-v1';
const IMAGE_CACHE = 'htv-museum-img-v1';
const FONT_CACHE = 'htv-museum-fonts-v1';

const MAX_IMAGE_ENTRIES = 120;

self.addEventListener('install', (event) => {
  self.skipWaiting();
  event.waitUntil(
    caches.open(SHELL_CACHE).then((cache) => {
      return cache.addAll(['/']).catch(() => undefined);
    })
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => {
        const keep = new Set([
          SHELL_CACHE,
          IMAGE_CACHE,
          FONT_CACHE,
          'htv-museum-glb-v1',
          'htv-museum-mp4-v1',
        ]);
        return Promise.all(
          keys.map((key) => {
            if (!keep.has(key)) {
              return caches.delete(key);
            }
            return Promise.resolve(false);
          })
        );
      })
      .then(() => self.clients.claim())
  );
});

function isImageRequest(request, url) {
  if (request.destination === 'image') return true;
  if (/\.(png|jpe?g|webp|gif|svg|avif|ico)(\?.*)?$/i.test(url.pathname)) return true;
  if (url.pathname.includes('/api/media') && /[?&](kind=image|type=image)/i.test(url.search)) {
    return true;
  }
  return false;
}

function isStaticAsset(url) {
  return (
    url.origin === self.location.origin &&
    /\.(js|mjs|css|woff2?|ttf|otf)(\?.*)?$/i.test(url.pathname)
  );
}

function isFontCdn(url) {
  return (
    url.hostname === 'fonts.googleapis.com' ||
    url.hostname === 'fonts.gstatic.com'
  );
}

async function trimCache(cacheName, maxEntries) {
  try {
    const cache = await caches.open(cacheName);
    const keys = await cache.keys();
    if (keys.length <= maxEntries) return;
    const excess = keys.length - maxEntries;
    for (let i = 0; i < excess; i++) {
      await cache.delete(keys[i]);
    }
  } catch {
    // ignore quota/trim errors
  }
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  // Never intercept byte-range streaming (GLB chunks / MP4 streaming / intro video)
  if (request.headers.has('range')) return;

  const url = new URL(request.url);

  // Skip non-HTTP(S), Vite dev internals, Firebase, Firestore, Google Auth, and mutating API routes
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return;
  if (
    url.hostname.includes('firestore.googleapis.com') ||
    url.hostname.includes('identitytoolkit.googleapis.com') ||
    url.hostname.includes('securetoken.googleapis.com') ||
    url.hostname.includes('firebaseinstallations.googleapis.com') ||
    url.hostname.includes('accounts.google.com')
  ) {
    return;
  }
  if (url.pathname.startsWith('/@') || url.pathname.startsWith('/node_modules/')) return;
  if (url.pathname.startsWith('/api/') && !url.pathname.includes('/api/media')) return;
  // Let video files bypass SW so Range streaming works reliably on iOS Safari
  if (request.destination === 'video' || /\.(mp4|webm|mov|m4v)(\?.*)?$/i.test(url.pathname)) {
    return;
  }

  // 1. Google Fonts: Cache-First
  if (isFontCdn(url)) {
    event.respondWith(
      caches.open(FONT_CACHE).then(async (cache) => {
        const hit = await cache.match(request);
        if (hit) return hit;
        const res = await fetch(request);
        if (res && (res.status === 200 || res.type === 'opaque')) {
          cache.put(request, res.clone()).catch(() => undefined);
        }
        return res;
      })
    );
    return;
  }

  // 2. Paintings & Images: Cache-First (instant across room switches)
  if (isImageRequest(request, url)) {
    event.respondWith(
      caches.open(IMAGE_CACHE).then(async (cache) => {
        const hit = await cache.match(request);
        if (hit) return hit;
        try {
          const res = await fetch(request);
          if (res && (res.status === 200 || res.type === 'opaque')) {
            const ct = res.headers.get('content-type') || '';
            if (!ct.includes('text/html')) {
              cache
                .put(request, res.clone())
                .then(() => trimCache(IMAGE_CACHE, MAX_IMAGE_ENTRIES))
                .catch(() => undefined);
            }
          }
          return res;
        } catch (err) {
          if (hit) return hit;
          throw err;
        }
      })
    );
    return;
  }

  // 3. Same-origin JS/CSS bundles: Stale-While-Revalidate
  if (isStaticAsset(url)) {
    event.respondWith(
      caches.open(SHELL_CACHE).then(async (cache) => {
        const hit = await cache.match(request);
        const networkPromise = fetch(request)
          .then((res) => {
            if (res && res.status === 200) {
              cache.put(request, res.clone()).catch(() => undefined);
            }
            return res;
          })
          .catch(() => undefined);
        return hit || (await networkPromise) || new Response('', { status: 504, statusText: 'Offline' });
      })
    );
    return;
  }
});
