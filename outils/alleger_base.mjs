// Allège la base du site : même contenu, fichier plus petit à télécharger et plus rapide à ouvrir.
// Usage : node alleger_base.mjs DOSSIER_PGLITE entrée.tar.gz sortie.tar.gz
// La sauvegarde de PGlite garde tout le journal de PostgreSQL (les données de l'import y sont une deuxième fois) et ses deux
// bases modèles, inutiles ici. Le journal est remis à neuf : seul le dernier point de contrôle est gardé, le reste est à zéro.
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { pathToFileURL } from "node:url";

const [pglite, entree, sortie] = process.argv.slice(2);
const { PGlite } = await import(pathToFileURL(path.resolve(pglite, "index.js")).href);
const SEGMENT = 16 * 1024 * 1024;
const ouvrir = octets => PGlite.create({ loadDataDir: new Blob([octets], { type: "application/x-gzip" }) });

// empreinte de chaque table : nombre de lignes et somme des empreintes des lignes (l'ordre ne compte pas)
async function empreintes(db) {
  const tables = (await db.query("SELECT tablename t FROM pg_tables WHERE schemaname = 'public' ORDER BY 1")).rows;
  const r = {};
  for (const { t } of tables)
    r[t] = Object.values((await db.query(`SELECT count(*)::text n, coalesce(sum(hashtextextended(x::text, 0)::numeric), 0)::text h FROM "${t}" x`)).rows[0]).join(" ");
  return JSON.stringify(r);
}

const lire = (en, d, l) => parseInt(en.subarray(d, d + l).toString("latin1").replace(/\0.*$/, "").trim() || "0", 8);
const position = lsn => { const [h, b] = lsn.split("/").map(x => parseInt(x, 16)); return h * 2 ** 32 + b; };

const origine = fs.readFileSync(entree);
let db = await ouvrir(origine);
const avant = await empreintes(db);
await db.exec("UPDATE pg_database SET datistemplate = false, datallowconn = true WHERE datname LIKE 'template_'");
for (const { datname } of (await db.query("SELECT datname FROM pg_database WHERE datname LIKE 'template_' AND datname <> current_database()")).rows)
  await db.exec(`DROP DATABASE ${datname}`);
await db.exec("VACUUM FULL"); await db.exec("ANALYZE");
await db.exec("CHECKPOINT"); await db.query("SELECT pg_switch_wal()"); await db.exec("CHECKPOINT");
const reprise = position((await db.query("SELECT redo_lsn::text l FROM pg_control_checkpoint()")).rows[0].l);
const fin = position((await db.query("SELECT pg_current_wal_insert_lsn()::text l")).rows[0].l);
const tar = zlib.gunzipSync(Buffer.from(await (await db.dumpDataDir("gzip")).arrayBuffer()));
await db.close();

const morceaux = [];
for (let p = 0; p + 512 <= tar.length && tar[p] !== 0;) {
  const nom = tar.subarray(p, p + 100).toString("latin1").replace(/\0.*$/, ""), taille = lire(tar, p + 124, 12);
  const bloc = tar.subarray(p, p += 512 + Math.ceil(taille / 512) * 512);
  const seg = nom.match(/pg_wal\/([0-9A-F]{24})$/);
  if (seg) {
    const debut = (parseInt(seg[1].slice(8, 16), 16) * 2 ** 32) + parseInt(seg[1].slice(16), 16) * SEGMENT;
    if (debut + SEGMENT <= reprise || debut > fin) continue;            // avant le point de reprise, ou recyclé pour plus tard
    const ecrit = Math.ceil((fin - debut) / 8192) * 8192;               // pages écrites ; la suite est un reste d'ancien journal
    if (ecrit < SEGMENT) bloc.fill(0, 512 + ecrit, 512 + SEGMENT);
  }
  morceaux.push(bloc);
}
morceaux.push(Buffer.alloc(1024));
const allege = zlib.gzipSync(Buffer.concat(morceaux), { level: 9 });
db = await ouvrir(allege);                                               // relue en entier : même contenu, sinon rien n'est écrit
if (await empreintes(db) !== avant) throw new Error("la base allégée n'a pas le même contenu");
await db.close();
fs.writeFileSync(sortie, allege);
console.log(`Base allégée : ${(origine.length / 1e6).toFixed(1)} → ${(allege.length / 1e6).toFixed(1)} Mo (${(tar.length / 1e6).toFixed(0)} → ${(morceaux.reduce((s, b) => s + b.length, 0) / 1e6).toFixed(0)} Mo décompressée)`);
process.exit(0);
