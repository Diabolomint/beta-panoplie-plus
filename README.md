# Panoplie+ : le site GitHub

Le site Panoplie+ sans serveur : <https://diabolomint.github.io/beta-panoplie-plus/>

Tout tourne dans le navigateur : le calcul (Python et le solveur HiGHS, avec Pyodide) et la base de données (PostgreSQL, avec PGlite). Rien de ce qui est saisi n'est envoyé.

- **Navigateur :** Chrome ou Edge 137, Firefox 153, Safari 27, ou plus récents.
- **Première visite :** environ 20 Mo à télécharger, gardés ensuite dans le navigateur.
- **Réglages et stuffs sauvegardés :** gardés dans le navigateur de chacun, perdus si on efface les données du site.

Application non officielle, sans lien avec Ankama. DOFUS est une marque d'Ankama.

## Organisation

| Où | Quoi |
|---|---|
| branche `gh-pages` | le site publié, généré : ne pas le modifier à la main |
| `pages/` | ce qui est propre à cette version : démarrage dans le navigateur (Python et la base de données chacun de leur côté), cache |
| `outils/` | l'assemblage du site à partir du dépôt de Panoplie+, avec une base de données allégée (`alleger_base.mjs` : 9 → 3 Mo, contenu vérifié) |
| `outils/highspy/` | le solveur HiGHS (licence MIT) recompilé pour la vitesse, environ 3 fois plus rapide que celui de Pyodide, et le script pour le refaire |

## Publier une nouvelle version

**À chaque mise à jour demandée par le porteur du projet**, une fois la version fusionnée dans le dépôt de Panoplie+. Rien n'est automatique : la fusion seule ne met pas ce site à jour. L'application Android, elle, attend sa validation.

1. Dans le dépôt de Panoplie+ : import des données avec les icônes, puis `pg_dump` et `mobile/base_pglite.mjs`, comme pour l'application (`docs/android.md`).
2. Ici : `python outils/construire.py --source DÉPÔT --pyodide DOSSIER --pglite DOSSIER --base base.tar.gz --images DOSSIER --dsn ADRESSE` (`--dsn` : la base PostgreSQL de l'import, pour écrire d'avance les réponses demandées dès l'ouverture).
3. Vérifier `site/` avec un serveur de fichiers local (`python -m http.server`), puis l'envoyer sur `gh-pages`.

Le code Python est publié compilé, sans les sources. Ne jamais ajouter ici de source Python de Panoplie+, de clé, de mot de passe ni de donnée personnelle : ce dépôt est public.
