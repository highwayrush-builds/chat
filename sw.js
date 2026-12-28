const V = "chat-v12";
const SHELL = ["./", "./index.html", "./app.js", "./manifest.webmanifest", "./icon-192.png", "./icon-512.png"];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(V).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()).catch(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys()
      .then((ks) => Promise.all(ks.filter((k) => k !== V).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// App shell and the two JS libraries are cached here. Model weights are cached by
// WebLLM / wllama themselves, so their requests are left alone.
self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  let u;
  try { u = new URL(req.url); } catch { return; }
  const mine = u.origin === location.origin || u.hostname.endsWith("jsdelivr.net");
  if (!mine) return;

  const sameOrigin = u.origin === location.origin;
  e.respondWith((async () => {
    const c = await caches.open(V);
    if (sameOrigin) {
      // network-first so a new version lands; cache keeps it working offline
      try {
        const res = await fetch(req, { cache: "reload" });
        if (res && res.ok) c.put(req, res.clone());
        return res;
      } catch (err) {
        const hit = await c.match(req);
        if (hit) return hit;
        if (req.mode === "navigate") {
          const shell = await c.match("./index.html");
          if (shell) return shell;
        }
        throw err;
      }
    }
    const hit = await c.match(req);
    if (hit) return hit;
    const res = await fetch(req);
    if (res && (res.ok || res.type === "opaque")) c.put(req, res.clone());
    return res;
  })());
});
