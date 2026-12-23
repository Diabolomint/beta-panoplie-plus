// Panoplie+ sur GitHub Pages : le stuffeur entier dans un « worker » du navigateur.
// PGlite (PostgreSQL compilé en WebAssembly) porte la base, Pyodide (Python compilé en WebAssembly) fait tourner
// l'application et l'optimiseur (compilés, dossier python/). Les requêtes /api/... de la page arrivent ici par messages (autonome.js) et
// sont passées à l'application FastAPI comme le ferait un serveur web (ASGI), sans réseau.
import { loadPyodide } from "./pyodide/pyodide.mjs";

const annoncer = m => postMessage({ chargement: m });
const t0 = performance.now(), duree = () => ((performance.now() - t0) / 1000).toFixed(1);
let py, appeler, sab = null;
const file = [];                                        // requêtes en attente, traitées une à une
let occupe = false;
// local/ (sauvegardes de stuffs, réglages locaux) : gardé dans le stockage du navigateur (IndexedDB), sinon il serait
// perdu à chaque fermeture de la page (le système de fichiers de Pyodide est en mémoire)
const LOCAL = "/stuffeur/local";
let localPersistant = false;
const synchroniser = depuisStockage => new Promise(ok => py.FS.syncfs(depuisStockage, e => {
  if (e) console.warn("stockage de local/ indisponible :", e);
  ok(!e);
}));

// tout ce qui est lourd d'abord, en parallèle et avec un avancement ; les lectures suivantes viennent du cache de sw.js
async function telecharger() {
  const liste = await (await fetch("fichiers_lourds.json", { cache: "no-cache" })).json();
  const total = liste.reduce((s, f) => s + f.taille, 0);
  let recu = 0, vu = -1;
  await Promise.all(liste.map(async f => {
    const lecteur = (await fetch(f.chemin)).body.getReader();
    for (let m; !(m = await lecteur.read()).done;) {
      recu += m.value.length;
      const pct = Math.min(100, Math.floor(100 * recu / total));
      if (pct !== vu) annoncer(`Chargement… ${vu = pct} %`);
    }
  }));
}

async function demarrer() {
  // Python attend les réponses de la base sans rendre la main (JSPI) : Chrome et Edge 137, Firefox 153, Safari 27 ou plus récents
  if (typeof WebAssembly.Suspending !== "function")
    throw new Error("ton navigateur est trop ancien. Il faut Chrome ou Edge 137, Firefox 153 ou Safari 27, au minimum");
  await telecharger();
  annoncer("Démarrage de Panoplie+…");
  // requête SQL depuis Python (self.requete) : paramètres $1, $2… ; lignes renvoyées en JSON
  // la base s'ouvre dans son propre worker, en même temps que Python (base.mjs)
  const ouvrirBase = () => new Promise((ok, ko) => {
    const w = new Worker("base.mjs", { type: "module" }), attentes = new Map();
    let n = 0;
    w.onerror = e => ko(new Error("base de données : " + (e.message || "worker indisponible")));
    w.onmessage = ({ data: m }) => {
      if (m.prete) ok((sql, params) => new Promise((o, k) => { attentes.set(++n, [o, k]); w.postMessage({ id: n, sql, params }); }));
      else if (m.id) { const [o, k] = attentes.get(m.id); attentes.delete(m.id); m.erreur ? k(new Error(m.erreur)) : o(m.lignes); }
      else ko(new Error(m.erreur));
    };
  });
  const ouvrirPython = async () => {
    const p = await loadPyodide({ indexURL: "./pyodide/" });
    await p.loadPackage(["numpy", "highspy", "fastapi", "pydantic", "starlette", "anyio"]);
    return p;
  };
  [self.requete, py] = await Promise.all([ouvrirBase(), ouvrirPython()]);
  self.relayer = (tid, etat) => postMessage({ tache: JSON.parse(etat) });
  self.arretDemande = () => (sab ? Atomics.load(new Int32Array(sab), 0) === 1 : false);
  const fichiers = await (await fetch("python/fichiers.json")).json();
  py.FS.mkdirTree("/stuffeur/static");
  try {
    py.FS.mkdirTree(LOCAL);
    py.FS.mount(py.FS.filesystems.IDBFS, {}, LOCAL);
    localPersistant = await synchroniser(true);         // relit les sauvegardes enregistrées
  } catch (e) { console.warn("local/ non persistant :", e); }
  for (const f of fichiers) py.FS.writeFile("/stuffeur/" + f, new Uint8Array(await (await fetch("python/" + f)).arrayBuffer()));
  await py.runPythonAsync("import sys; sys.path.insert(0, '/stuffeur'); from autonome import appeler");
  appeler = py.globals.get("appeler");
  annoncer(null);
  postMessage({ pret: true, duree: duree() });
}

async function traiter() {
  if (occupe) return;
  occupe = true;
  while (file.length) {
    const r = file.shift();
    try {
      let rep = await appeler(r.methode, r.chemin, r.requete || "", r.corps || "");
      if (rep && rep.toJs) rep = rep.toJs({ dict_converter: Object.fromEntries });
      // écriture dans local/ (sauvegarde enregistrée ou effacée) : copiée dans le stockage avant de répondre
      if (localPersistant && r.methode !== "GET" && r.chemin.startsWith("/api/sauvegardes")) await synchroniser(false);
      postMessage({ reponse: { id: r.id, statut: rep.statut, type: rep.type, corps: rep.corps } });
    } catch (e) {
      postMessage({ reponse: { id: r.id, statut: 500, type: "application/json", corps: JSON.stringify({ detail: String(e).slice(-800) }) } });
    }
  }
  occupe = false;
}

const pret = demarrer().catch(e => postMessage({ erreur: String(e) }));
onmessage = async ev => {
  const m = ev.data;
  if (m.sab) sab = m.sab;
  if (m.requete) { file.push(m.requete); await pret; traiter(); }
};
