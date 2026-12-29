"""Assemble le site de Panoplie+ pour GitHub Pages : page, calcul (compilé), base et icônes, sans serveur.

Usage : python outils/construire.py --source DÉPÔT --pyodide DOSSIER --pglite DOSSIER --base base.tar.gz --images DOSSIER --dsn ADRESSE
        [--sortie site]
  --dsn     : base PostgreSQL de l'import, celle dont vient --base (réponses écrites d'avance dans api/)
  --source  : clone du dépôt panoplie-plus (jamais modifié)
  les autres options sont celles de son mobile/construire_web.py, qui prépare le même contenu pour l'application
Rien d'autre que le contenu du site n'est copié : le code Python est publié compilé, jamais en texte.
"""
import argparse, hashlib, json, os, re, shutil, subprocess, sys
from pathlib import Path

ICI = Path(__file__).resolve().parent
PAGES = ICI.parent / "pages"

CONFIDENTIALITE = """`<p>Panoplie+ fonctionne entièrement dans ton navigateur : les calculs se font sur ton appareil et rien de ce que tu saisis n'est envoyé.</p>
     <p>Le site ne contient ni publicité, ni outil de mesure d'audience. Il est hébergé par GitHub Pages, seul service contacté, pour télécharger la page. Tes réglages et tes stuffs sauvegardés restent dans ce navigateur et disparaissent si tu effaces les données du site.</p>`"""


def remplacer(texte, avant, apres, fois=1):
    if texte.count(avant) < 1 or (fois and texte.count(avant) != fois):
        raise SystemExit(f"Texte attendu {fois} fois, trouvé {texte.count(avant)} fois : {avant[:80]}")
    return texte.replace(avant, apres)


def adapter_page(page):
    page = remplacer(page, 'src="/images/', 'src="images/', 0)       # le site n'est pas à la racine du domaine
    page = remplacer(page, 'href="/static/', 'href="static/', 0)
    page = remplacer(page, "<title>Panoplie+</title>", '<title>Panoplie+</title>\n<meta name="robots" content="noindex">')
    page, n = re.subn(r"(const CONFIDENTIALITE = window\.MODE_AUTONOME\n  \? )`.*?`(\n  : `)",
                      lambda m: m[1] + CONFIDENTIALITE + m[2], page, flags=re.S)
    if n != 1 or re.search(r"""(src|href)=["']/(?!/)""", page):
        raise SystemExit("La page du site a changé : adapter outils/construire.py")
    return page


# réponses de l'API demandées dès l'ouverture de la page : écrites d'avance, la page s'en sert sans attendre Python
DIRECTES = ["meta", "stats", "minimums", "classes"]


def ecrire_reponses(src, dsn, out):
    """api/<nom>.json : les réponses de app.py, calculées ici avec la base dont vient --base."""
    code = ("import json, sys, app\nfrom fastapi.encoders import jsonable_encoder\n"
            "print(json.dumps({n: jsonable_encoder(getattr(app, n)()) for n in sys.argv[1:]}, ensure_ascii=False))")
    r = subprocess.run([sys.executable, "-B", "-c", code, *DIRECTES], cwd=src, check=True, capture_output=True, text=True,
                       env={**os.environ, "DATABASE_URL": dsn, "PARALLELE": "1"})
    (out / "api").mkdir()
    for nom, rep in json.loads(r.stdout).items():
        (out / "api" / f"{nom}.json").write_text(json.dumps(rep, ensure_ascii=False), encoding="utf-8")


def sans_paquet(out, nom):
    """Retire un paquet de Pyodide dont le calcul n'a pas besoin ici (scipy : 14 Mo, remplacé par highspy)."""
    lock = json.loads((out / "pyodide" / "pyodide-lock.json").read_text())
    (out / "pyodide" / lock["packages"][nom]["file_name"]).unlink(missing_ok=True)      # absent si la source ne le prend plus


def installer_solveur(pyodide):
    """Remplace le highspy de Pyodide par celui de outils/highspy : même code, compilé pour la vitesse (~3 fois plus rapide)."""
    roue = next((ICI / "highspy").glob("highspy-*.whl"))
    verrou = json.loads((pyodide / "pyodide-lock.json").read_text())
    p = verrou["packages"]["highspy"]
    if p["file_name"] != roue.name:                    # autre version de Pyodide ou de highspy : la roue est à recompiler
        raise SystemExit(f"Pyodide attend {p['file_name']} : recompiler avec outils/highspy/compiler.sh")
    shutil.copy(roue, pyodide / roue.name)
    p["sha256"] = hashlib.sha256(roue.read_bytes()).hexdigest()
    (pyodide / "pyodide-lock.json").write_text(json.dumps(verrou))


def main():
    a = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    for o in ("source", "pyodide", "pglite", "base", "images"):
        a.add_argument(f"--{o}", required=True)
    a.add_argument("--dsn", required=True)
    a.add_argument("--sortie", default=str(ICI.parent / "site"))
    a = a.parse_args()
    src, out = Path(a.source).resolve(), Path(a.sortie).resolve()
    subprocess.run([sys.executable, str(src / "mobile" / "construire_web.py"), "--pyodide", a.pyodide, "--pglite", a.pglite,
                    "--base", a.base, "--images", a.images, "--sortie", str(out)], check=True)
    installer_solveur(out / "pyodide")
    subprocess.run(["node", str(ICI / "alleger_base.mjs"), a.pglite, a.base, str(out / "base.pglite")], check=True)
    # page, icônes et description d'installation
    (out / "index.html").write_text(adapter_page((out / "index.html").read_text(encoding="utf-8")), encoding="utf-8")
    (out / "static").mkdir()
    for f in (src / "static").glob("icone*"):
        shutil.copy(f, out / "static" / f.name)
    m = json.loads((src / "static" / "manifest.webmanifest").read_text(encoding="utf-8"))
    m.update(start_url="../", scope="../", icons=[{**i, "src": Path(i["src"]).name} for i in m["icons"]])
    (out / "static" / "manifest.webmanifest").write_text(json.dumps(m, ensure_ascii=False, indent=2), encoding="utf-8")
    ecrire_reponses(src, a.dsn, out)
    sans_paquet(out, "scipy")
    # code Python : compilé, les sources retirées
    if (out / "autonome.py").exists():                 # à la racine jusqu'à la 3.11.5, dans python/ ensuite
        (out / "autonome.py").replace(out / "python" / "autonome.py")
    modules = sorted((out / "python").glob("*.py"))
    subprocess.run(["node", str(ICI / "compiler.mjs"), a.pyodide, str(out / "python"), *map(str, modules)], check=True)
    for f in modules:
        f.unlink()
    noms = json.loads((out / "python" / "fichiers.json").read_text())
    noms = [n + "c" if n.endswith(".py") else n for n in dict.fromkeys([*noms, "autonome.py"])]
    (out / "python" / "fichiers.json").write_text(json.dumps(noms))
    # parties inutiles de PGlite
    for d in ("contrib", "live", "node-postgres", "worker"):
        shutil.rmtree(out / "pglite" / d, ignore_errors=True)
    for f in out.rglob("*.d.cts"):
        f.unlink()
    for f in ("autonome.js", "worker.mjs", "base.mjs"):
        shutil.copy(PAGES / f, out / f)
    # fichiers téléchargés d'avance, avec leur taille (avancement du chargement)
    lourds = [f for f in sorted(out.rglob("*")) if f.stat().st_size > 50_000 and
              (f.parent.name in ("pyodide", "pglite") or f.name == "base.pglite")]
    (out / "fichiers_lourds.json").write_text(json.dumps(
        [{"chemin": f.relative_to(out).as_posix(), "taille": f.stat().st_size} for f in lourds]))
    empreinte = hashlib.sha256()
    for f in sorted(out.rglob("*")):
        if f.is_file():
            empreinte.update(f.relative_to(out).as_posix().encode() + f.read_bytes())
    sw = remplacer((PAGES / "sw.js").read_text(encoding="utf-8"), "panoplie-VERSION", f"panoplie-{empreinte.hexdigest()[:12]}")
    (out / "sw.js").write_text(sw, encoding="utf-8")
    (out / ".nojekyll").touch()                        # GitHub Pages : fichiers servis tels quels
    if list(out.rglob("*.py")) or any(b"postgresql://" in f.read_bytes() for f in out.rglob("*.pyc")):
        raise SystemExit("Des sources Python ou l'adresse de la base du serveur restent dans le site")
    total = sum(f.stat().st_size for f in out.rglob("*") if f.is_file())
    print(f"Site : {out} ({total / 1e6:.1f} Mo, dont {sum(f.stat().st_size for f in lourds) / 1e6:.1f} Mo au premier chargement)")


if __name__ == "__main__":
    main()
