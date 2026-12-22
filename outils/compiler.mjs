// Compile les modules Python avec le Python de Pyodide (même version qu'à l'exécution), sans commentaires ni docstrings.
// Usage : node compiler.mjs PYODIDE SORTIE module.py…
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
const [pyodide, sortie, ...modules] = process.argv.slice(2);
const { loadPyodide } = await import(pathToFileURL(path.resolve(pyodide, "pyodide.mjs")));
const py = await loadPyodide({ indexURL: path.resolve(pyodide) + "/" });
py.runPython(`
import ast, importlib.util, marshal
def compiler(source, nom):
    arbre = ast.parse(source)
    for n in ast.walk(arbre):
        if isinstance(n, (ast.Module, ast.ClassDef, ast.FunctionDef, ast.AsyncFunctionDef)) and ast.get_docstring(n, False) is not None:
            n.body = n.body[1:] or [ast.Pass()]
    for n in ast.walk(arbre):                          # adresse de la base du serveur, identifiants compris : inutile ici
        if isinstance(n, ast.Constant) and isinstance(n.value, str) and "://" in n.value and "@" in n.value:
            n.value = ""
    # format .pyc : signature de version, drapeaux et date à zéro, puis le code
    return importlib.util.MAGIC_NUMBER + bytes(12) + marshal.dumps(compile(arbre, nom, "exec", dont_inherit=True))
`);
for (const m of modules) {
  const nom = path.basename(m);
  const r = py.globals.get("compiler")(fs.readFileSync(m, "utf8"), nom);
  fs.writeFileSync(path.join(sortie, nom + "c"), r.toJs());
}
