const cachePrefix = "roam-selfhost-shell-";
const cacheName = cachePrefix + "1.2.0-r2";
const shell = [
  "/offline.html", "/journal.css", "/favicon.svg", "/icons.svg", "/manifest.webmanifest",
  ...[
    "app", "pwa", "model", "curated-places", "discovery", "discovery-dialog", "history",
    "ui", "store", "device-data", "journal-client", "map", "taiwan-map", "geo", "dialogs", "permissions",
    "reorder", "conversation", "conversation-dialog", "voice", "voice-processor"
  ].map(name => "/js/" + name + ".js"),
  ...[
    "hero", "qixingtan", "pine", "nightmarket", "qingshui", "liyu", "ranch", "brown",
    "sanxiantai", "tiehua"
  ].map(name => "/assets/" + name + ".webp"),
  ...["roam-192", "roam-512", "roam-mask"].map(name => "/assets/" + name + ".png")
];

self.addEventListener("install", event => {
  // Keep open journals on their current version until those windows close.
  const resources = shell.map(path => new Request(new URL(path, self.location.origin), {cache: "reload"}));
  event.waitUntil(caches.open(cacheName).then(cache => cache.addAll(resources)));
});

self.addEventListener("activate", event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(name => name.startsWith(cachePrefix) && name !== cacheName)
      .map(name => caches.delete(name)));
    await self.clients.claim();
  })());
});

self.addEventListener("message", event => {
  if (event.data !== "check-device-cleanup" || !event.ports[0]) return;
  event.waitUntil(self.clients.matchAll({type: "window", includeUncontrolled: true}).then(windows => {
    const editing = windows.some(client => ["/", "/offline.html"].includes(new URL(client.url).pathname));
    event.ports[0].postMessage({editing});
  }));
});

self.addEventListener("fetch", event => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== self.location.origin) return;
  if (request.mode === "navigate" && url.pathname === "/") {
    event.respondWith(fetch(request, {cache: "no-cache"}).catch(async () => {
      const cache = await caches.open(cacheName);
      return await cache.match("/offline.html") || Response.error();
    }));
    return;
  }
  if (!shell.includes(url.pathname)) return;
  event.respondWith(caches.open(cacheName).then(async cache =>
    await cache.match(url.pathname) || fetch(request)));
});
