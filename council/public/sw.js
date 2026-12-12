// ホーム画面のアプリ用の小さな見張り役（Service Worker）。
// 画面を開く時だけ見張り、PCが寝ている・会議室が止まっている時は「つながりません」の画面を出す。
// 会議の中身（/api/）や声はここを通さず、そのままPCへ取りに行く（古い内容を見せないため）。
const CACHE = 'kemy-shell-v1';
const OFFLINE = '/offline.html';
const SHELL = [OFFLINE, '/icons/icon-192.png', '/icons/apple-touch-icon.png'];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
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
  if (req.mode !== 'navigate') return; // ページを開く時だけ
  event.respondWith(
    fetch(req)
      .then((res) => (res.status >= 500 ? caches.match(OFFLINE).then((r) => r || res) : res))
      .catch(() => caches.match(OFFLINE).then((r) => r || Response.error())),
  );
});
