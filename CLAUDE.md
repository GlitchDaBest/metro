# Consignes pour Claude

- GlitchDaBest est l'auteur des commits de ce dépôt, Claude le co-auteur. Avant le premier commit d'une session :

  ```sh
  git config author.name GlitchDaBest
  git config author.email 74796848+GlitchDaBest@users.noreply.github.com
  ```

  Utiliser uniquement cette adresse anonyme de GitHub, jamais une adresse personnelle.

## Publier une version

Augmenter `versionCode` et `versionName` dans `app/build.gradle`, décrire la version dans `NOUVEAUTES.md` (section `## X.Y`), pousser sur `main`. Le robot `.github/workflows/version.yml` teste, signe et prépare la Release en brouillon ; il reste à toucher « Publish release ». Sans robot : `tools/release.sh "Ce qui change"`.

Le robot a besoin du secret `CLE_SIGNATURE` (Settings → Secrets and variables → Actions) : `tar -cz keystore.properties voie-libre.jks | base64 -w0`.

`cloudflare/worker.js` est l'API de mise à jour. Cloudflare la redéploie à chaque envoi sur `main` ; elle lit le `version.json` que le robot joint à chaque Release.
