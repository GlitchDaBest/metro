# Voie Libre

Le « Waze » des transports en commun, en application Android : métro, RER, trains, trams, bus et cars. Environ 480 réseaux de métropole et d'outre-mer : villes, cars et TER régionaux, bateaux, cars longue distance.
Aucun serveur, aucune clé, aucun compte : l'application interroge directement des API publiques.

## Installer

Copier l'APK sur le téléphone, l'ouvrir, puis accepter l'installation depuis cette source. Android 8 ou plus récent.

## D'où viennent les données

| Donnée | Source publique |
| --- | --- |
| Passages, retards, suppressions, voies, info trafic, itinéraires, recherche | [Transitous](https://transitous.org/sources), qui intègre le temps réel d'Île-de-France Mobilités |
| Position des véhicules à point vert | **GPS réel** pour les réseaux de `www/gps.json`, référencés par [transport.data.gouv.fr](https://transport.data.gouv.fr) |
| Position des autres véhicules, dont toute l'Île-de-France | **Estimée** le long du tracé d'après les heures en temps réel, ce n'est pas un GPS. Atténuée quand l'horaire est théorique |
| Signalements entre voyageurs | Canal public [ntfy.sh](https://ntfy.sh), conservés 12 h au plus |
| Lignes (couleurs, types) | Open data Île-de-France Mobilités, embarqué dans `www/lines.json` |
| Fond de carte | IGN Géoplateforme |

Transitous est tenu par des bénévoles, sans garantie de service. Ses conditions réservent l'usage aux projets libres et non commerciaux, avec un lien visible vers les sources : à relire avant toute publication sur un store.

Le canal des signalements est public : n'importe qui peut y écrire. L'application ignore tout ce qui n'est pas un signalement valide, n'affiche aucun texte libre et retire un signalement contesté par deux personnes. Aucune identité n'est envoyée ; la position est celle de l'arrêt, ou arrondie à 100 m environ. ntfy.sh voit l'adresse IP, comme tout site web.

Les contrôleurs ne peuvent pas être signalés : diffuser leur présence est puni par la loi (code des transports, art. L2242-10).

## Organisation

- `www/` : l'interface (HTML, CSS, JavaScript sans dépendance à compiler). `data.js` parle à Transitous, `reports.js` gère les signalements, `guide.js` le guidage, `stats.js` la ponctualité vécue, gardée sur le téléphone.
- `app/` : l'application Android. `MainActivity` affiche l'interface embarquée, `RideService` prévient avant l'arrêt de descente même écran éteint. `Leave` dit quand partir pour les trajets réguliers et rappelle le dernier départ, `Morning` surveille les lignes favorites, `DeparturesWidget` et `TripWidget` sont les widgets.
- `tools/lines.mjs` : met à jour `www/lines.json`. `tools/gps.mjs` : met à jour la liste des réseaux avec GPS. `python3 tools/networks.py` : met à jour l'annuaire des réseaux et de leurs lignes (`www/networks.json`), à relancer à chaque rentrée, puis `python3 tools/logos.py` (demande Pillow) : remet les logos des réseaux (`www/logos/`).

Les logos viennent du catalogue transport.data.gouv.fr. Leur couleur dominante habille les lignes dont le réseau ne publie pas la couleur. Ils restent la propriété des réseaux et ne servent qu'à les identifier ; ils ne sont pas couverts par la licence du code.

## Mises à jour

L'application interroge l'API GitHub des « Releases » de ce dépôt, qui doit donc être public, au démarrage et depuis Favoris → Mises à jour. Une Release avec un tag `vX.Y` et un fichier `.apk` suffit. L'empreinte du fichier est vérifiée, et Android refuse tout APK signé avec une autre clé.

Pour publier : augmenter `versionCode` et `versionName` dans `app/build.gradle`, décrire la version dans `NOUVEAUTES.md`, pousser sur `main`. Le robot `.github/workflows/version.yml` lance les tests, signe l'APK et prépare la Release **en brouillon** ; il reste à toucher « Publish release ».

Le robot a besoin du secret `CLE_SIGNATURE` (Settings → Secrets and variables → Actions) : `tar -cz keystore.properties voie-libre.jks | base64 -w0`. Sans lui, `tools/release.sh "Ce qui change"` publie depuis un ordinateur.

## Compiler

JDK 17 ou plus récent et SDK Android 35 (ou simplement Android Studio) :

```sh
./gradlew assembleRelease        # app/build/outputs/apk/release/
npm test                         # tests de l'interface
./gradlew testReleaseUnitTest    # tests Android
```

Pour signer, placer `voie-libre.jks` et `keystore.properties` à la racine (jamais dans Git). Une mise à jour doit être signée avec la même clé que la version installée, sinon Android la refuse. Penser à augmenter `versionCode`.

## Données à jour sans nouvelle version

`www/sync.js` interroge directement les API publiques depuis le téléphone, une fois par semaine ou avec « Actualiser les lignes » (Favoris → Mises à jour) : lignes d'Île-de-France (IDFM), réseaux avec GPS (transport.data.gouv.fr) et annuaire national (`www/networks.json` de ce dépôt, s'il est public). Les lignes nouvelles d'une ville sont demandées à Transitous à l'ouverture de son réseau. Horaires et perturbations sont toujours lus en direct.

## Carte

MapLibre GL (`www/vendor`) affiche les données vectorielles « Plan IGN » et les photos aériennes de l'IGN, sans clé. `www/mapstyle.js` contient le style (jour, nuit, satellite, bâtiments 3D) et `www/map.js` la caméra, les tracés et les véhicules.
