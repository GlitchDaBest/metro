# Voie Libre

Le « Waze » des transports en commun franciliens : métro, RER, trains, trams, bus et cars. Application web mobile installable sur iPhone et Android.

## Démarrer

Node.js 20.12 ou plus récent, aucune dépendance à installer.

```sh
cp .env.example .env    # puis renseigner PRIM_API_KEY
node server.js          # http://localhost:3000
```

Sans clé, l'application démarre en **mode démo** : réseau réduit, horaires et trafic simulés, bandeau « Démo » affiché.
Clé gratuite : créer un compte sur <https://prim.iledefrance-mobilites.fr> et générer un jeton. Elle reste sur le serveur et n'est jamais envoyée au téléphone.

## Sur le téléphone

La géolocalisation et l'installation exigent une adresse **HTTPS** : il faut héberger le serveur (un `Dockerfile` est fourni).
Variables à définir chez l'hébergeur : `PRIM_API_KEY`, `TRUST_PROXY=1`, et `DATA_DIR` vers un disque persistant pour garder les signalements.
Ensuite, ouvrir l'adresse puis : iPhone, Safari > Partager > Sur l'écran d'accueil ; Android, Chrome > menu > Installer l'application.

### Render, le plus simple

`render.yaml` contient toute la configuration : sur Render, **New > Blueprint**, choisir ce dépôt, coller la clé PRIM.
L'offre gratuite s'endort après 15 minutes sans visite (réveil d'environ une minute) et efface alors les signalements.

Une seule instance du serveur : les positions partagées sont en mémoire et les signalements dans un fichier.

## Ce qui est réel, ce qui est estimé

| Donnée | Source |
| --- | --- |
| Prochains passages, retards | PRIM `stop-monitoring`, repli sur le calculateur Navitia |
| Position des véhicules | **Estimée** depuis les heures de passage (PRIM `estimated-timetable`) : aucun GPS de véhicule n'est utilisé. Pour le métro, une rame est placée sur un tronçon quand elle est attendue à l'arrêt suivant avant l'arrêt précédent |
| Véhicules à halo jaune | GPS de voyageurs ayant touché « Je suis à bord » |
| Trafic, travaux | PRIM `disruptions_bulk` |
| Itinéraires, recherche | PRIM Navitia v2 |
| Couleurs et types de ligne | Open data IDFM, référentiel des lignes. « Car » = lignes de bus express |
| Fond de carte | IGN Géoplateforme |

## Quotas

Le serveur partage les réponses entre utilisateurs (passages 25 s, véhicules 60 s, trafic 2 min) et compte ses appels du jour dans `/api/status`. Les quotas dépendent de la date du jeton : à vérifier dans son compte PRIM, avec une demande d'augmentation avant une ouverture au public.

## Vie privée et cadre légal

- Pas de compte. Le partage de position est volontaire, gardé 90 s en mémoire, regroupé par véhicule.
- Pas de texte libre dans les signalements, donc rien à modérer.
- Pas de signalement des contrôleurs : diffuser leur présence est puni par la loi (code des transports, art. L2242-10).

## Tests

`npm test`. Les réponses PRIM des tests sont écrites d'après la documentation, pas capturées.
