/* Service Worker —— 离线可用 + 主屏 App
 *
 * 缓存策略分三档，因为三类资源性质完全不同：
 *   1. 界面文件（html/css/js/图标）：安装时预缓存，之后 cache-first
 *      —— 她打开就得立刻出画面，不能等网络
 *   2. 音频（audio/）：runtime 缓存，用到才存
 *      —— 4071 条 62MB，全量预缓存会把首次安装拖到分钟级
 *   3. 页面导航：network-first，断网回退缓存
 *      —— 这样你更新了内容，她刷新就能拿到新版
 */
const VERSION = 'v13';
const CORE_CACHE = `core-${VERSION}`;
const AUDIO_CACHE = `audio-${VERSION}`;
const ART_CACHE = `art-${VERSION}`;
const STROKE_CACHE = `stroke-${VERSION}`;

// 音频缓存上限。1000 字 × 4 类，全存约 62MB；限制在 1600 条既够轮转，
// 又不会把 iPad 的空间吃掉。超了按入库顺序淘汰最早的。
const AUDIO_LIMIT = 1600;

const CORE = [
  './',
  './index.html',
  './assets/style.css',
  './assets/app.js',
  './assets/data.js',
  './assets/art-data.js',
  './manifest.webmanifest',
  './icons/icon-180.png',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/favicon-32.png',
];

self.addEventListener('install', e => {
  e.waitUntil(
    caches.open(CORE_CACHE)
      .then(c => c.addAll(CORE))
      .then(() => self.skipWaiting())
      .catch(() => self.skipWaiting())   // 少一个文件也不该整个装不上
  );
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys()
      .then(keys => Promise.all(
        keys.filter(k => ![CORE_CACHE, AUDIO_CACHE, ART_CACHE, STROKE_CACHE].includes(k))
            .map(k => caches.delete(k))
      ))
      .then(() => self.clients.claim())
  );
});

/** 音频写入后按数量淘汰，避免无限增长 */
async function trimAudio(cache) {
  const keys = await cache.keys();
  if (keys.length <= AUDIO_LIMIT) return;
  const drop = keys.length - AUDIO_LIMIT;
  for (let i = 0; i < drop; i++) await cache.delete(keys[i]);
}

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;   // 只管自己域名下的

  // ---- 音频：cache-first，用到才存 ----
  if (url.pathname.includes('/audio/')) {
    e.respondWith((async () => {
      const cache = await caches.open(AUDIO_CACHE);
      const hit = await cache.match(req);
      if (hit) return hit;
      try {
        const res = await fetch(req);
        if (res.ok) {
          cache.put(req, res.clone());
          trimAudio(cache);       // 不 await，别让淘汰拖慢播放
        }
        return res;
      } catch (err) {
        return new Response('', { status: 504 });
      }
    })());
    return;
  }

  // ---- 贴纸：cache-first ----
  if (url.pathname.includes('/art/')) {
    e.respondWith((async () => {
      const cache = await caches.open(ART_CACHE);
      const hit = await cache.match(req);
      if (hit) return hit;
      try {
        const res = await fetch(req);
        if (res.ok) cache.put(req, res.clone());
        return res;
      } catch (err) {
        return new Response('', { status: 504 });
      }
    })());
    return;
  }

  // ---- 笔顺数据：cache-first ----
  // 每个字一个 json（约 2KB），学到才拉。描红时要即时出引导线，
  // 走网络策略会有一秒空白，所以一旦存下来就永远走本地。
  if (url.pathname.includes('/stroke/')) {
    e.respondWith((async () => {
      const cache = await caches.open(STROKE_CACHE);
      const hit = await cache.match(req);
      if (hit) return hit;
      try {
        const res = await fetch(req);
        if (res.ok) cache.put(req, res.clone());
        return res;
      } catch (err) {
        return new Response('', { status: 504 });
      }
    })());
    return;
  }

  // ---- 其它静态资源：network-first，断网回退缓存 ----
  // 之前是 cache-first，结果是：改了 app.js 部署上去，手机上永远还是旧代码，
  // 界面看着像"点不动"。这个项目会频繁改，宁可多等一次网络。
  if (url.pathname.match(/\.(css|js|png|jpg|jpeg|webp|svg|webmanifest)$/)) {
    e.respondWith((async () => {
      const cache = await caches.open(CORE_CACHE);
      try {
        const net = await fetch(req);
        if (net && net.ok) cache.put(req, net.clone());
        return net;
      } catch (err) {
        return (await cache.match(req)) || new Response('', { status: 504 });
      }
    })());
    return;
  }

  // ---- 页面导航：network-first，断网用缓存 ----
  if (req.mode === 'navigate') {
    e.respondWith((async () => {
      try {
        const res = await fetch(req);
        const cache = await caches.open(CORE_CACHE);
        cache.put(req, res.clone());
        return res;
      } catch (err) {
        const cache = await caches.open(CORE_CACHE);
        return (await cache.match(req)) || (await cache.match('./index.html'));
      }
    })());
  }
});
