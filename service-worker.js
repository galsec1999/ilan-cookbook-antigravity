const SW_VERSION = 'ilan-cookbook-v3.0.0';
const CACHE_NAME = `ilan-cookbook-cache-${SW_VERSION}`;

const CORE_ASSETS = [
  './',
  './index.html',
  './styles.css',
  './app.js',
  './qr.js',
  './manifest.webmanifest',
  './icon-192.png',
  './icon-512.png',
  './apple-touch-icon.png',
  './data/recipes.json',
  './data/chapters.json',
  './data/guides.json',
  './data/public-additions.json',
  './assets/images/hero-salmon-soup.webp',
  './assets/images/indian-spicy.webp',
  './assets/images/dish-shakshuka.webp',
  './assets/images/dish-ramen.webp',
  './assets/images/dish-hummus-falafel.webp',
  './assets/images/dish-sushi.webp',
  './assets/images/dish-dumplings.webp',
  './assets/images/dish-pasta.webp',
  './assets/images/dish-tacos.webp',
  './assets/images/dish-biryani.webp',
  './assets/images/dish-dal-paneer.webp',
  './assets/images/dish-kubbeh.webp',
  './assets/images/dish-breads-burekas.webp',
  './assets/images/dish-thai-curry.webp',
  './assets/images/dish-korean-bibimbap.webp',
  './assets/images/dish-kebab-skewers.webp',
  './assets/images/dish-stuffed-veg.webp',
  './assets/images/dish-miso-soup.webp',
  './assets/images/dish-fried-rice.webp',
  './assets/images/dish-drinks-chai.webp',
  './assets/images/chinese-wok.webp',
  './assets/images/stew-pot.webp',
  './assets/images/dessert-bakery.webp',
  './assets/images/fish-platter.webp',
  './assets/images/crispy-chicken.webp',
  './assets/images/soup-noodles.webp',
  './assets/images/salads-breads.webp',
  './assets/qr/cookbook-home.svg',
  './assets/qr/video-jp-001.svg'
];

async function notifyClients(msg) {
  const clients = await self.clients.matchAll({ includeUncontrolled: true });
  for (const client of clients) {
    client.postMessage(msg);
  }
}

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    let done = 0;
    const total = CORE_ASSETS.length;
    for (const asset of CORE_ASSETS) {
      try {
        const req = new Request(asset, { cache: 'reload' });
        const resp = await fetch(req);
        if (resp.ok) {
          await cache.put(asset, resp);
        }
      } catch (_) {
        // Ignore single-asset failure during offline install
      }
      done += 1;
      await notifyClients({ type: 'CACHE_PROGRESS', done, total, version: SW_VERSION });
    }
    await notifyClients({ type: 'CACHE_READY', total, version: SW_VERSION });
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(
      keys
        .filter((k) => k.startsWith('ilan-cookbook-cache-') && k !== CACHE_NAME)
        .map((k) => caches.delete(k))
    );
    await self.clients.claim();
    await notifyClients({ type: 'SW_ACTIVATED', version: SW_VERSION });
  })());
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
  if (event.data && event.data.type === 'CHECK_CACHE_STATUS') {
    caches.open(CACHE_NAME).then(async (cache) => {
      const keys = await cache.keys();
      const ready = keys.length >= CORE_ASSETS.length - 1;
      event.source?.postMessage({
        type: ready ? 'CACHE_READY' : 'CACHE_PROGRESS',
        done: keys.length,
        total: CORE_ASSETS.length,
        version: SW_VERSION
      });
    });
  }
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  // Only handle same-origin requests; external videos/links stay online-only
  if (url.origin !== self.location.origin) return;

  // Navigation requests (including ?recipe=...) -> serve cached index.html fallback when offline
  if (req.mode === 'navigate') {
    event.respondWith((async () => {
      try {
        const networkResp = await fetch(req);
        const cache = await caches.open(CACHE_NAME);
        if (networkResp.ok) {
          cache.put('./index.html', networkResp.clone());
        }
        return networkResp;
      } catch (_) {
        const cache = await caches.open(CACHE_NAME);
        return (await cache.match('./index.html')) || (await cache.match('./'));
      }
    })());
    return;
  }

  // Static assets & JSON data: cache-first with background refresh
  event.respondWith((async () => {
    const cache = await caches.open(CACHE_NAME);
    const cached = await cache.match(req, { ignoreSearch: false });
    if (cached) {
      // Quietly refresh JSON data in background when online
      if (url.pathname.endsWith('.json')) {
        fetch(req).then((fresh) => {
          if (fresh && fresh.ok) cache.put(req, fresh);
        }).catch(() => {});
      }
      return cached;
    }
    try {
      const resp = await fetch(req);
      if (resp.ok) {
        cache.put(req, resp.clone());
      }
      return resp;
    } catch (_) {
      return new Response('Offline', { status: 503, statusText: 'Offline' });
    }
  })());
});
