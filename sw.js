/* SMC Chart — service worker : rend l'appli installable et l'ouvre vite.
   - page et icônes : réseau d'abord (toujours la dernière version en ligne, page revalidée sans attendre le cache du navigateur), copie en cache en secours ;
   - bibliothèque du graphique (copie locale vendor/, version fixe dans son nom) : cache d'abord ;
   - journées d'historique du Volume Delta (data/szd/AAAA-MM-JJ.json?v=…) : cache d'abord, elles ne changent plus ;
   - données OKX : jamais mises en cache, toujours en direct ;
   - notifications d'alertes envoyées par le serveur quand l'appli est fermée (Firebase Cloud Messaging, web push). */
const VERSION = "smc-chart-v1";
const LIB = "vendor/lightweight-charts-4.2.3.js"; // hébergée avec l'appli : plus de dépendance à unpkg.com
const SHELL = ["./", "index.html", "stats.html", "manifest.webmanifest", LIB, "icons/icon-192.png", "icons/icon-512.png", "icons/apple-touch-icon.png"];
self.addEventListener("install", (e) => e.waitUntil((async () => {
  const c = await caches.open(VERSION);
  await Promise.all(SHELL.map((u) => c.add(new Request(u, { cache: "reload" })).catch(() => null)));
  await self.skipWaiting();
})()));
self.addEventListener("activate", (e) => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (k !== VERSION && k !== VERSION + "-szd") await caches.delete(k);
  await self.clients.claim();
})()));
self.addEventListener("fetch", (e) => {
  const req = e.request; if (req.method !== "GET") return;
  const u = new URL(req.url);
  if (u.origin === location.origin && /\/data\/szd\/\d{4}-\d\d-\d\d\.json$/.test(u.pathname) && u.searchParams.has("v"))
    e.respondWith(caches.open(VERSION + "-szd").then(async (c) => (await c.match(req)) || fetch(req).then((r) => { if (r.ok) c.put(req, r.clone()); return r; })));
  else if (u.origin === location.origin && u.pathname.endsWith("/" + LIB))
    e.respondWith(caches.open(VERSION).then(async (c) => (await c.match(req, { ignoreSearch: true })) || fetch(req).then((r) => { if (r.ok) c.put(req, r.clone()); return r; })));
  else if (u.origin === location.origin) e.respondWith((async () => {
    const c = await caches.open(VERSION);
    // page : on revalide toujours auprès de GitHub (sinon le cache du navigateur peut servir l'ancienne version pendant 10 min)
    const page = req.mode === "navigate" || /\/(index\.html)?$/.test(u.pathname);
    try { const r = page ? await fetch(u.href, { cache: "no-cache", credentials: "same-origin" }) : await fetch(req); if (r.ok && !u.pathname.includes("/data/szd/")) c.put(req, r.clone()); return r; }
    catch (err) { return (await c.match(req, { ignoreSearch: true })) || (req.mode === "navigate" && await c.match("index.html")) || Response.error(); }
  })());
});

/* ---- alertes appli fermée : le serveur (functions/index.js) envoie un message ; on l'affiche toujours (obligatoire sur iPhone) ---- */
self.addEventListener("push", (e) => {
  let j = {};
  try { j = e.data ? e.data.json() : {}; } catch (x) { j = { data: { title: "ObsiTX", body: e.data ? e.data.text() : "" } }; }
  const d = Object.assign({}, j.notification || {}, j.data || {}), title = d.title || "ObsiTX";
  e.waitUntil(self.registration.showNotification(title, {
    body: d.body || "", tag: d.tag || title, renotify: true, icon: "icons/icon-192.png", badge: "icons/icon-192.png",
    data: { url: d.url || "./" }
  }));
});
/* toucher la notification : ouvre GraphView (ou le remet au premier plan s'il est déjà ouvert) */
self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  e.waitUntil((async () => {
    const all = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    for (const c of all) if (c.url.startsWith(self.registration.scope) && "focus" in c) return c.focus();
    return self.clients.openWindow(self.registration.scope);
  })());
});
