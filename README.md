# logposemap-front

Frontend mobile-first de **LogPoseMap** (version `0.3.0`) — Vue 3 + TypeScript + Ionic Vue + Capacitor + MapLibre.

## Fonctionnalités 0.3.0

- Barre de navigation inférieure à 5 onglets (`Carte`, `Explorer`, `Communauté`, `Trajets`, `Profil`).
- Carte interactive MapLibre / OpenStreetMap plein écran (déplacement, zoom, orientation, boussole, échelle).
- Localisation utilisateur sur action explicite avec gestion du refus de permission et d'indisponibilité GPS.
- Recherche d'adresses par autocomplétion (anti-rebond, annulation des requêtes obsolètes) avec sélection, marqueur de destination et fiche synthétique du lieu.
- Calcul d'itinéraires depuis la fiche lieu : origine « Ma position » ou « Partir d'ici » (centre de la carte), profils Voiture/Moto/Vélo/Piéton, jusqu'à 3 itinéraires (principal + alternatives), distance, durée et heure d'arrivée prévue.
- Options d'évitement dans le panneau d'itinéraire : « Éviter » Autoroutes / Péages / Bacs selon le profil (Voiture et Moto : les trois ; Vélo et Piéton : Bacs), recalcul automatique à chaque changement et préférences conservées lorsqu'on change de profil.
- Bascule « Trafic en direct » pour les profils motorisés (recalcul avec `traffic=true`, `traffic=false` imposé pour Vélo/Piéton) et bouton « Démarrer la navigation » depuis l'itinéraire sélectionné.
- Navigation GPS temps réel : suivi `watchPosition` (web et Capacitor) démarré uniquement sur action explicite, carte recentrée et orientée selon le cap avec inclinaison, marqueur utilisateur directionnel, déplacement/cap/zoom lissés par interpolation `requestAnimationFrame` (sans saccade ni saut de cap, y compris à 1000 km/h, zoom adaptatif à la vitesse), instructions pas-à-pas (`NavigationInstructionCard` : manœuvre, distance, voies, bouton muet) et tableau de bord (`NavigationPanel` : vitesse, distance/durée restantes, ETA, état GPS/réseau, arrêt, arrivée). Lorsque l'utilisateur déplace, zoome ou fait pivoter la carte pendant la navigation, le suivi automatique est suspendu et un bouton flottant « Recentrer » apparaît au-dessus du panneau ; un clic réactive le suivi avec le zoom et l'inclinaison de navigation.
- Fiabilité et confort de guidage : filtrage des relevés GPS invalides/imprécis (> 150 m)/obsolètes (> 15 s)/hors ordre/physiquement impossibles (saut > 500 m/s sur une fenêtre minimale de 2 s), vitesse sanitisée ou dérivée du déplacement, notice « Signal GPS obsolète » après 12 s sans relevé, badge de limitation de vitesse et alerte de survitesse (tolérance 5 km/h), détection de l'arrivée par dépassement du corridor de destination (jusqu'à 1 km après l'arrivée, même à haute vitesse).
- Reprise de navigation : l'état actif (route, destination, contexte de routage, voix) est sauvegardé dans `localStorage` (clé versionnée `logposemap.navigation.v1`, TTL 12 h, écriture limitée à 1/s) et restauré automatiquement au rafraîchissement de la page ; l'arrêt, l'arrivée ou l'expiration l'effacent.
- Maintien de l'écran allumé pendant la navigation via `ScreenWakeLock` : Screen Wake Lock API sur le web (réacquise au retour au premier plan) et plugin natif `@capacitor-community/keep-awake` sur Capacitor ; libéré à l'arrivée ou à l'arrêt, sans erreur si indisponible.
- Navigation vocale via Web Speech API isolée derrière un contrat (voix française, seuils 500/200/50 m sans répétition, coupure/réactivation, dégradation silencieuse si indisponible).
- Recalcul automatique hors itinéraire (deux relevés consécutifs au-delà de 45 m) depuis la position courante avec profil, évitements et trafic courants, temporisation des tentatives, gestion des échecs et du mode hors ligne.
- Tracés MapLibre superposés avec mise en avant de l'itinéraire sélectionné ou de navigation (contour + ligne teal, alternatives en pointillés gris), marqueur de départ et cadrage automatique au-dessus du panneau sur mobile ou à gauche du panneau latéral sur desktop.
- États dégradés : attente du signal GPS avec « Réessayer », autorisation refusée, réseau coupé, échec de recalcul, chargement, aucun itinéraire, erreur de routage avec bouton « Réessayer », fermeture du panneau restaurant la fiche lieu.
- États réseau/tuiles, GPS, recherche et routage suivis séparément.

## Variables d'environnement

Copier `.env.example` vers `.env` :

- `VITE_API_BASE_URL` (défaut `/api`)
- `VITE_MAP_STYLE_URL` (style MapLibre compatible OpenStreetMap)
- `VITE_DEFAULT_CENTER_LAT` / `VITE_DEFAULT_CENTER_LON` / `VITE_DEFAULT_ZOOM`
- `VITE_BASE_PATH` (défaut `/`, défini par le workflow Pages)
- `VITE_ROUTER_MODE` (défaut `history`, `hash` pour GitHub Pages)
- `API_PROXY_TARGET` (cible du proxy `/api` en développement, défaut `http://localhost:3000`)

## Commandes

```bash
npm install
npm run dev
npm run build
npm test
npm run test:e2e
npm run cap:sync
```

Les tests E2E Playwright nécessitent la stack Docker locale (`docker compose up -d --build` depuis la racine) et s'exécutent contre l'application buildée servie par le conteneur `frontend` sur `http://localhost:8080`.

## Déployer sur GitHub Pages

Le workflow [.github/workflows/deploy-pages.yml](.github/workflows/deploy-pages.yml) se lance à chaque push sur `main` (ou manuellement) :

1. **Settings > Pages > Source : GitHub Actions**.
2. **Settings > Secrets and variables > Actions > Variables** : définir `VITE_API_BASE_URL` avec l'URL HTTPS publique du backend se terminant par `/api` (ex. `https://api.logposemap.example/api`). Sans cette variable, le build utilise `/api` et la recherche reste en état d'erreur tant qu'aucun backend n'est servi sur le domaine.
3. Le build utilise le routage par hash (`/#/tabs/carte`) : aucun `404.html` n'est nécessaire et les liens profonds fonctionnent.

### Domaine personnalisé

Le domaine de ce projet est `logposemap.skippylab.com`, déclaré dans `public/CNAME`.
Dans **Settings > Pages > Custom domain**, renseigner ce domaine et activer **Enforce HTTPS**. Côté DNS, créer un enregistrement `CNAME` pour `logposemap` vers `gtiazara.github.io`.

Le workflow utilise alors `VITE_BASE_PATH=/` : les fichiers sont publiés sous `/assets/`. Sans `CNAME`, il utilise la variable Actions `VITE_BASE_PATH` si elle existe, sinon le chemin fourni par GitHub Pages.

Après un changement de domaine ou de chemin, relancer le workflow **Deploy frontend to GitHub Pages**.
