// TechZineer service worker: app shell works offline, news.json always tries the network first.
const CACHE = "techzineer-v25";
const SHELL = ["app.html", "app.css", "app.js", "manifest.webmanifest", "icons/icon-192.png", "icons/icon-512.png", "icons/favicon.png",
  "icons/mark.svg",
  "fonts/fira-400.woff2", "fonts/fira-500.woff2", "fonts/fira-600.woff2", "fonts/fira-700.woff2", "fonts/archivo-black.woff2"];

self.addEventListener("install", e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", e => {
  e.waitUntil(
    caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", e => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== location.origin) return; // leave images/fonts from other sites alone
  if (url.pathname.includes("/admin/") || url.pathname.endsWith("blocklist.json")) return; // admin always live, never cached
  // only the app is cached; the website (home, story pages, site.css) always comes fresh from the network
  const p = url.pathname;
  if (!(p.endsWith("app.html") || /\/(app\.(js|css)|manifest\.webmanifest|news\.json|config\.json|events\.json|learn\.json)$/.test(p) || /\/(icons|fonts|videos)\//.test(p))) return;

  // News: network first, fall back to the last copy so the app works offline
  if (/(news|config|events|learn)\.json$/.test(url.pathname)) {
    e.respondWith(
      fetch(e.request).then(res => {
        if (res.ok && !res.redirected) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)); }   // never keep the sign-in page as news
        return res;
      }).catch(() => caches.match(e.request))
    );
    return;
  }

  // App shell: cache first, refresh in the background
  e.respondWith(
    caches.match(e.request).then(hit => {
      const net = fetch(e.request).then(res => {
        if (res.ok && !res.redirected) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)); }
        return res;
      }).catch(() => hit);
      return hit || net;
    })
  );
});
