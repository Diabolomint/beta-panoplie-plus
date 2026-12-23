// Base de données (PGlite, PostgreSQL en WebAssembly) dans son propre « worker » : elle s'ouvre pendant que Python démarre
// dans le sien (worker.mjs), au lieu de se partager le même cœur. Une requête reçue, une réponse en JSON.
import { PGlite } from "./pglite/index.js";

const base = (async () => {
  // sauvegarde PGlite compressée (gzip), type précisé pour que PGlite la décompresse
  const donnees = await (await fetch("base.pglite")).arrayBuffer();
  return PGlite.create({ loadDataDir: new Blob([donnees], { type: "application/x-gzip" }) });
})();
base.then(() => postMessage({ prete: true }), e => postMessage({ erreur: String(e) }));
onmessage = async ({ data: { id, sql, params } }) => {
  try {
    const r = await (await base).query(sql, params, { rowMode: "object" });
    postMessage({ id, lignes: JSON.stringify(r.rows) });
  } catch (e) { postMessage({ id, erreur: String(e?.message || e) }); }
};
