// ホーム画面のアプリ用（Service Worker）。
// 画面の部品（ページ・見た目・プログラム・アイコン）を iPhone の中に覚えておき、アイコンを押したら
// PCや電波の状態に関係なく、すぐに会議室の画面を開く。新しい版はその裏で取りに行き、次に開いた時に使う。
// 会議の中身（/api/）と成果物（/artifacts/）はここを通さず、毎回PCへ取りに行く（古い内容を見せないため）。
const CACHE = 'kemy-app-v2';
const SHELL = ['/', '/app.js', '/stage.js', '/style.css', '/manifest.webmanifest', '/icons/icon.svg', '/icons/icon-192.png', '/icons/apple-touch-icon.png'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE)
      .then((c) => Promise.all(SHELL.map((u) => c.add(u).catch(() => {}))))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== location.origin || url.pathname.startsWith('/api/') || url.pathname.startsWith('/artifacts/')) return;
  const key = url.pathname === '/index.html' ? '/' : url.pathname;
  event.respondWith(
    caches.open(CACHE).then(async (cache) => {
      const cached = await cache.match(key);
      const fresh = fetch(req)
        .then((res) => {
          if (res.ok) cache.put(key, res.clone());
          return res;
        })
        .catch(() => null);
      if (cached) {
        event.waitUntil(fresh);
        return cached;
      }
      return (await fresh) || new Response('', { status: 503 });
    }),
  );
});
