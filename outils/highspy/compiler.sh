#!/usr/bin/env bash
# Recompile highspy (solveur HiGHS, licence MIT) pour Pyodide 314.0.8, depuis les sources officielles, sans correctif.
#
# Pourquoi : la roue livrée avec Pyodide est compilée pour la taille (-Oz) et exporte toutes ses fonctions C++. Emscripten
# fait alors passer ses 2 071 appels internes par JavaScript, et le solveur est 10 fois plus lent qu'il ne pourrait l'être.
# Ici : -O3, symboles cachés, et seul PyInit__core exporté. Le code du solveur est le même, donc les solutions aussi.
#
# Il faut : bash, git, curl, cmake, uv (ou un Python 3.14 et pip), environ 3 Go de disque ; ~3 min sur 4 cœurs.
# Usage : ./compiler.sh DOSSIER_DE_TRAVAIL DOSSIER_DE_LA_ROUE
set -euo pipefail
PYODIDE=314.0.8 EMSCRIPTEN=5.0.3 HIGHSPY=1.13.1 PYODIDE_BUILD=0.39.4
SOURCES=https://files.pythonhosted.org/packages/f3/17/74553587944f514142618c6d1b76551acf09fb0dd48abe9f4c37fb7d2bb8/highspy-$HIGHSPY.tar.gz
EMPREINTE=7888873501c6ca3e0fa19fee960c8b3cb1c64132c5a9b514903cc7e259b5b0c7
mkdir -p "$1" "$2"; TRAVAIL=$(cd "$1" && pwd); SORTIE=$(cd "$2" && pwd); cd "$TRAVAIL"

# 1. Python 3.14 et pyodide-build
[ -x py/bin/python ] || uv venv -q --python 3.14 py
uv pip install -q --python py/bin/python "pyodide-build==$PYODIDE_BUILD"
export PATH="$TRAVAIL/py/bin:$PATH" XDG_CACHE_HOME="$TRAVAIL/cache"

# 2. Emscripten, à la version de l'ABI de Pyodide
[ -d emsdk ] || git clone -q --depth 1 https://github.com/emscripten-core/emsdk.git
./emsdk/emsdk install $EMSCRIPTEN && ./emsdk/emsdk activate $EMSCRIPTEN
source emsdk/emsdk_env.sh

# 3. environnement de compilation croisée de Pyodide
pyodide xbuildenv install --url "https://github.com/pyodide/pyodide/releases/download/$PYODIDE/xbuildenv-$PYODIDE.tar.bz2"

# 4. sources de highspy (PyPI), contrôlées, puis compilation
curl -sfL -o highspy.tar.gz "$SOURCES"
echo "$EMPREINTE  highspy.tar.gz" | sha256sum -c -
rm -rf "highspy-$HIGHSPY" && tar xzf highspy.tar.gz && cd "highspy-$HIGHSPY"
export CMAKE_BUILD_PARALLEL_LEVEL=$(nproc)
export CFLAGS="-O3 -fvisibility=hidden" CXXFLAGS="-O3 -fvisibility=hidden -fvisibility-inlines-hidden" LDFLAGS="-O3"
pyodide build . --exports pyinit -o "$SORTIE"
ls -l "$SORTIE"/highspy-*.whl
