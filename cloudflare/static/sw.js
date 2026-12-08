/* PCC — service worker : application installable, ouverture rapide, page hors ligne.
 * L'API (/api/) n'est jamais mise en cache (données personnelles, fraîcheur). */
const V = 'pcc-__V__';
const OFFLINE = `<!doctype html><html lang="fr"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Hors ligne · PCC</title><style>body{margin:0;font:16px/1.5 system-ui,sans-serif;background:#141414;color:#fff;display:grid;place-items:center;min-height:100vh;text-align:center;padding:24px}button{font:600 16px system-ui;padding:12px 20px;border-radius:10px;border:0;background:#fff;color:#141414;margin-top:12px}</style><div><h1>Pas de connexion</h1><p>La plateforme PCC a besoin d’internet pour synchroniser les données.</p><button onclick="location.reload()">Réessayer</button></div></html>`;
self.addEventListener('install', e => { e.waitUntil(caches.open(V).then(c => c.addAll(['/', '/manifest.webmanifest', '/icons/icon-192.png']).catch(() => {}))); self.skipWaiting(); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== V).map(k => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', e => {
  const r = e.request, u = new URL(r.url);
  if (r.method !== 'GET' || u.origin !== location.origin || u.pathname.startsWith('/api/')) return;
  if (r.mode === 'navigate') { // réseau d'abord : toujours la dernière version
    e.respondWith(fetch(r).then(res => { if (res.ok && u.pathname === '/') { const c = res.clone(); caches.open(V).then(x => x.put('/', c)); } return res; })
      .catch(() => caches.match(u.pathname === '/' ? '/' : r).then(m => m || new Response(OFFLINE, { headers: { 'content-type': 'text/html; charset=utf-8' } }))));
    return;
  }
  const immutable = u.searchParams.has('v') || u.pathname.startsWith('/fonts/') || u.pathname.startsWith('/icons/');
  e.respondWith(caches.match(r).then(m => {
    const net = fetch(r).then(res => { if (res.ok) { const c = res.clone(); caches.open(V).then(x => x.put(r, c)); } return res; });
    return immutable && m ? m : net.catch(() => m || Response.error()); // versionné : cache d'abord ; sinon réseau d'abord
  }));
});
