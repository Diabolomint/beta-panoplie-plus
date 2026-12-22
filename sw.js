// Panoplie+ sur GitHub Pages : ajoute les en-têtes d'isolation (mémoire partagée, pour « Arrêter »), que GitHub Pages ne
// permet pas de régler, et garde les fichiers lourds dans le navigateur : seule la première visite les télécharge.
// VERSION (empreinte du contenu) est posée par outils/construire.py : une nouvelle publication renouvelle le cache.
const CACHE = "panoplie-42a049b04303";
const LOURD = /\/(pyodide|pglite|python|images)\/|\/base\.pglite$/;
const ecritures = new Map();                            // mises en cache en cours, par adresse

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", e => e.waitUntil((async () => {
  for (const nom of await caches.keys()) if (nom.startsWith("panoplie-") && nom !== CACHE) await caches.delete(nom);
  await self.clients.claim();
})()));

function isoler(r) {
  if (!r || r.status === 0) return r;
  const h = new Headers(r.headers);
  h.set("Cross-Origin-Opener-Policy", "same-origin");
  h.set("Cross-Origin-Embedder-Policy", "require-corp");
  h.set("Cross-Origin-Resource-Policy", "same-origin");
  return new Response([204, 304].includes(r.status) ? null : r.body, { status: r.status, statusText: r.statusText, headers: h });
}

async function lourd(e) {
  const cache = await caches.open(CACHE), url = e.request.url;
  await ecritures.get(url);
  const garde = await cache.match(url);
  if (garde) return garde;
  const r = await fetch(url, { cache: "no-cache" });    // revalidé : jamais un fichier de la publication précédente
  if (r.ok) {
    const fin = cache.put(url, r.clone()).catch(() => {}).finally(() => ecritures.delete(url));   // stockage plein : tant pis
    ecritures.set(url, fin);
    e.waitUntil(fin);
  }
  return r;
}

self.addEventListener("fetch", e => {
  const u = new URL(e.request.url);
  if (e.request.method !== "GET" || u.origin !== location.origin) return;
  e.respondWith((LOURD.test(u.pathname) ? lourd(e) : fetch(e.request)).then(isoler));
});
