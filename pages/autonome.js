// Panoplie+ sur GitHub Pages : la page du site, sans serveur. Les appels /api/... de la page sont envoyés au stuffeur
// qui tourne dans le navigateur (worker.mjs : Python + base de données en WebAssembly).
// Pendant un calcul, le Python est occupé : l'état des tâches (avancement, stuff provisoire) est poussé ici par le
// worker et la page le lit sans l'attendre. « Arrêter » passe par une mémoire partagée quand le navigateur l'autorise ;
// sinon le worker est relancé et le dernier stuff provisoire devient le résultat.
// La mémoire partagée demande deux en-têtes (COOP/COEP) que GitHub Pages n'envoie pas : sw.js les ajoute, d'où un
// rechargement automatique de la page à la toute première visite, avant de télécharger quoi que ce soit de lourd.
(() => {
  const vraiFetch = window.fetch.bind(window);
  window.MODE_AUTONOME = true;
  let worker, pret, n = 0;
  const debut = performance.now();
  const attentes = new Map(), taches = new Map();
  const sab = self.crossOriginIsolated ? new SharedArrayBuffer(4) : null, drapeau = sab ? new Int32Array(sab) : null;
  const json = (o, statut = 200) => new Response(JSON.stringify(o), { status: statut, headers: { "content-type": "application/json" } });

  function chargement(texte) {                          // bandeau de démarrage (quelques secondes)
    let b = document.getElementById("chargementAutonome");
    if (!b) {
      b = document.createElement("div"); b.id = "chargementAutonome";
      b.style.cssText = "position:fixed;left:50%;top:12px;transform:translateX(-50%);z-index:99;background:#1b1f27;border:1px solid #e0a84b;color:#e8e6e3;padding:8px 14px;border-radius:8px;font:13px system-ui;box-shadow:0 6px 24px #0008";
      document.addEventListener("DOMContentLoaded", () => document.body.appendChild(b));
      if (document.body) document.body.appendChild(b);
    }
    b.textContent = texte || ""; b.style.display = texte ? "block" : "none";
  }

  // enregistre sw.js ; vrai si la page va être rechargée pour passer sous son contrôle (une seule tentative)
  async function preparer() {
    if (!("serviceWorker" in navigator)) return false;
    try {
      await navigator.serviceWorker.register("sw.js");
      if (self.crossOriginIsolated) { sessionStorage.removeItem("isolation"); return false; }
      if (sessionStorage.getItem("isolation")) return false;
      sessionStorage.setItem("isolation", "1");
      const actif = await Promise.race([navigator.serviceWorker.ready, new Promise(ok => setTimeout(ok, 5000))]);
      if (!actif) return false;                          // bloqué par le navigateur : on continue sans lui
      location.reload();
      return true;
    } catch (e) { console.warn("sw.js indisponible (navigation privée ?) :", e); return false; }
  }

  function demarrer() {
    worker = new Worker("worker.mjs", { type: "module" });
    pret = new Promise((ok, ko) => {
      worker.onmessage = e => {
        const m = e.data;
        if ("chargement" in m) chargement(m.chargement);
        if (m.pret) { chargement(null); ok(); }
        if (m.erreur) { chargement("Erreur au démarrage : " + m.erreur); ko(new Error(m.erreur)); }
        if (m.tache) taches.set(m.tache.id, m.tache);
        if (m.reponse) { attentes.get(m.reponse.id)?.(m.reponse); attentes.delete(m.reponse.id); }
      };
    });
    pret.catch(() => {});                                // erreur déjà affichée dans le bandeau
    if (sab) worker.postMessage({ sab });
    return pret;
  }
  chargement("Chargement…");
  pret = preparer().then(recharge => recharge ? new Promise(() => {}) : demarrer());
  pret.then(() => { window.DUREE_DEMARRAGE = (performance.now() - debut) / 1000; }, () => {});

  window.fetch = async (url, opts = {}) => {
    const u = new URL(url, location.href);
    if (!u.pathname.startsWith("/api/")) return vraiFetch(url, opts);
    const methode = (opts.method || "GET").toUpperCase();
    // réponses écrites d'avance (outils/construire.py) : la page est utilisable pendant que Python démarre
    if (methode === "GET" && /^\/api\/(meta|stats|minimums|classes)$/.test(u.pathname)) return vraiFetch(u.pathname.slice(1) + ".json");
    let m = u.pathname.match(/^\/api\/taches\/([^/]+)$/);
    if (m && methode === "GET" && taches.has(m[1])) {     // état poussé par le worker
      const t = { ...taches.get(m[1]) }, vu = +(u.searchParams.get("vu") ?? -1);
      if (!(t.provisoire && (t.n_provisoire || 0) > vu && t.etat === "en_cours")) delete t.provisoire;
      return json(t);
    }
    m = u.pathname.match(/^\/api\/taches\/([^/]+)\/arreter$/);
    if (m) {
      const t = taches.get(m[1]);
      if (drapeau) Atomics.store(drapeau, 0, 1);       // lu par le calcul en cours
      else if (t && t.etat !== "termine" && t.etat !== "erreur") {
        worker.terminate();                            // sans mémoire partagée : on relance le worker
        for (const [, r] of attentes) r({ statut: 503, type: "application/json", corps: '{"detail":"Calcul arrêté"}' });
        attentes.clear();
        taches.set(m[1], t.provisoire ? { ...t, etat: "termine", progression: 1, resultat: { ...t.provisoire, arrete: true } }
                                      : { ...t, etat: "erreur", erreur: "Calcul arrêté" });
        demarrer();
      }
      return json({ ok: true });
    }
    if (methode === "POST" && /^\/api\/(optimiser|alternatives)$/.test(u.pathname) && drapeau) Atomics.store(drapeau, 0, 0);
    if (/^\/api\/(mise_a_jour|import|regles-projet|rapport)/.test(u.pathname) && methode !== "GET")
      return json({ detail: "Indisponible sur cette version du site" }, 403);
    // pendant un calcul, le Python ne répond qu'à la fin (jusqu'à 2 ou 3 minutes) : fiches et recherches d'objets
    // ou de panoplies et sauvegardes répondent tout de suite par un message, au lieu d'un « Chargement… » qui ne finit pas
    if (methode === "GET" && /^\/api\/(items|panoplies|sauvegardes)/.test(u.pathname) &&
        [...taches.values()].some(t => t.etat === "en_cours" || t.etat === "en_attente"))
      return json({ detail: "Calcul en cours : réessaie à la fin du calcul (le navigateur ne fait qu'une chose à la fois)." }, 503);
    await pret;
    const id = ++n;
    const rep = await new Promise(ok => {
      attentes.set(id, ok);
      worker.postMessage({ requete: { id, methode, chemin: u.pathname, requete: u.search.slice(1), corps: typeof opts.body === "string" ? opts.body : "" } });
    });
    return new Response(rep.corps, { status: rep.statut, headers: { "content-type": rep.type || "text/plain" } });
  };
})();
