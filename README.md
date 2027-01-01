# logposemap-front

Frontend mobile-first de **LogPoseMap** (version `0.4.1`) — Vue 3 + TypeScript + Ionic Vue + Capacitor + MapLibre.

## Fonctionnalités 0.4.0

- **0.4.1 — Correctifs d'interface mobile du lecteur de musique** : aucun scroll horizontal sur mobile (document, onglets, mini-lecteur, modale et `.music-scroll`) aux largeurs 320, 360 et 390 px, y compris avec des textes très longs et plusieurs morceaux ; titres, artistes, albums, notices et noms de fichiers passent à la ligne au lieu d'être tronqués ; recherche + tri empilés et actions/contrôles adaptés sans chevauchement ; erreurs d'import regroupées dans un dépliant accessible `<details>`/`<summary>` fermé par défaut avec compteur (« N erreur(s) d’import ») et chevron, détail affiché au clic ou au clavier ; liste des morceaux complète après import et rechargement (tri, piste courante, durée, suppression).

- **Lecteur de musique local** : import multi-fichiers (MP3, M4A/AAC, OGG/Opus, WAV, FLAC selon l'appareil) avec messages d'erreur français par fichier (non pris en charge, vide/corrompu, doublon, stockage), stockage unique des fichiers sur l'appareil (`IndexedDbMusicRepository` sur le web, `CapacitorFilesystemMusicRepository` via `@capacitor/filesystem` sur mobile, repli mémoire silencieux) et aucun envoi réseau du contenu audio.
- **Métadonnées et bibliothèque** : lecture des tags ID3v2.2/2.3/2.4 (`TIT2`, `TPE1`, `TALB`, `TLEN`, `APIC` JPEG/PNG ≤ 1 Mo) et WAV RIFF (`fmt `, `data`, `LIST/INFO`, `id3 `), repli sur le nom de fichier ; liste des morceaux, recherche insensible à la casse/aux accents, tri titre/artiste/durée, suppression unitaire et effacement complet confirmé en deux temps, fichiers introuvables signalés.
- **File de lecture et contrôles** : lecture/pause, piste suivante/précédente, aléatoire (Fisher-Yates, courant en tête), répétition (aucune / tout / piste), sélection directe, seek, volume/muet, temps écoulé et restant (`formatTrackTime`), reprise de la dernière piste et de sa position en pause après rechargement (`localStorage` `logposemap.music.session.v1`, écriture limitée à 1/s), Media Session (`play`/`pause`/`previous`/`next`/`seekto`/`seekbackward`/`seekforward`) avec dégradation silencieuse.
- **Interface discrète** : mini-lecteur `.mini-player` dans le slot `bottom` d'`IonTabs` avant la barre d'onglets (toujours 5 onglets, carte et `ResizeObserver` ajustés, aucun masquage de la carte, du HUD, des cadrans ronds, des notices, de l'échelle ni de l'attribution), lecteur complet `.music-player-sheet` en modale accessible (`role="dialog" aria-modal="true"`, téléportée dans `body`, fermeture par Échap/fond/bouton sans couper la lecture) et bouton `.music-hud-btn` dans le HUD de la carte.
- **Coexistence avec le guidage vocal** : décorateur `createDuckingVoiceGuidance` autour de `VoiceGuidance` (`onDone` optionnel + minuteur de secours `estimateSpeechDurationMs`), atténuation à 25 % du volume pendant une annonce puis rétablissement automatique, sans mise en pause ni action quand la voix est muette ; levée à l'arrêt, à l'arrivée et au démontage de `MapView`.
- **Patterns d'architecture musique** : Strategy/Adapter (`AudioEngine`, `MusicRepository`, `MediaSessionAdapter`), Factory (`createMusicPlayer`, `createMusicRepository`, `createAudioEngine`), Decorator/Proxy (`createDuckingVoiceGuidance`), Repository (IndexedDB/Filesystem/mémoire), Facade (`useMusicPlayer`), Observer (événements moteur), State (règles de file de lecture pures).
- **Captures E2E inspectées** : `music-library.png`, `music-mini-player.png`, `music-persisted.png`, `music-ducking.png`, `music-import-errors.png`, `mobile-music-long-text.png` (desktop et mobile) ; `npx cap sync` exécuté sans erreur (aucun projet natif `android/`/`ios/` dans le dépôt).
- Barre de navigation inférieure à 5 onglets (`Carte`, `Explorer`, `Communauté`, `Trajets`, `Profil`).
- Carte interactive MapLibre / OpenStreetMap plein écran (déplacement, zoom, orientation, boussole, échelle).
- Localisation utilisateur sur action explicite avec gestion du refus de permission et d'indisponibilité GPS.
- Recherche d'adresses par autocomplétion (anti-rebond, annulation des requêtes obsolètes) avec sélection, marqueur de destination et fiche synthétique du lieu.
- Calcul d'itinéraires depuis la fiche lieu : origine « Ma position » ou « Partir d'ici » (centre de la carte), profils Voiture/Moto/Vélo/Piéton, jusqu'à 3 itinéraires (principal + alternatives), distance, durée et heure d'arrivée prévue.
- Options d'évitement dans le panneau d'itinéraire : « Éviter » Autoroutes / Péages / Bacs selon le profil (Voiture et Moto : les trois ; Vélo et Piéton : Bacs), recalcul automatique à chaque changement et préférences conservées lorsqu'on change de profil.
- Bascule « Trafic en direct » pour les profils motorisés (recalcul avec `traffic=true`, `traffic=false` imposé pour Vélo/Piéton), bouton « Démarrer la navigation » depuis l'itinéraire sélectionné et bouton « Simuler la navigation » pour rejouer l'itinéraire du départ à l'arrivée sans GPS réel.
- Navigation GPS temps réel : suivi `watchPosition` (web et Capacitor) démarré uniquement sur action explicite, carte orientée selon le cap avec inclinaison et marqueur utilisateur placé sous le centre (~68 % de la hauteur via `computeNavigationCameraPadding` / `NAVIGATION_MARKER_SCREEN_RATIO`) pour montrer davantage de route à venir, déplacement/cap/zoom lissés par interpolation `requestAnimationFrame` (sans saccade ni saut de cap, y compris à 1000 km/h, zoom adaptatif à la vitesse), instructions pas-à-pas (`NavigationInstructionCard` : manœuvre, distance, voies, bouton muet) et HUD compact de navigation (`NavigationPanel` : deux cadrans ronds modernes en bas à gauche `.nav-speed-cluster` pour la vitesse instantanée `.nav-speed` et la limitation `.nav-speed-limit` ; barre `.nav-summary` à droite avec temps restant et bouton speed-dial `.nav-dial-toggle` ouvrant `.nav-dial-panel` avec distance restante, ETA, destination et bouton « Arrêter la navigation » ; notices GPS/réseau/survitesse/simulation et écran d'arrivée toujours visibles hors du dial ; échelle et attribution MapLibre repositionnées sans chevauchement). Lorsque l'utilisateur déplace, zoome ou fait pivoter la carte pendant la navigation, le suivi automatique est suspendu et un bouton flottant « Recentrer » apparaît au-dessus du HUD ; un clic réactive le suivi avec le zoom, l'inclinaison et le cadrage d'anticipation.
- **0.3.1 — Orientation du cap** : la direction affichée suit toujours la direction de déplacement réel (cap GPS prioritaire, sinon cap dérivé du mouvement si le déplacement est ≥ 2 m, sinon dernier cap conservé, jamais de reset à 0°) ; la flèche est orientée relativement au bearing de la carte (`normalizeBearing(heading − mapBearing)` : ~0° en cap en haut, inclinée après rotation manuelle) ; le cadrage d'anticipation reste stable pendant et après un tournant ; l'orientation se réoriente par le plus court écart angulaire (359° → 1° = +2°, pas de saut brutal de -358°) avec une durée de transition bornée [120, 800] ms.
- **0.3.1 — HUD compact, cadrans ronds et speed-dial** : la vitesse instantanée et la limitation de vitesse sont affichées dans deux cadrans ronds modernes en bas à gauche (`.nav-speed-cluster` : `.nav-speed` sombre en dégradé avec anneau de progression `conic-gradient`, valeur + unité `km/h` et état `.nav-speed--overspeed` ; `.nav-speed-limit` rond blanc à anneau rouge, état `.nav-speed-limit--exceeded` avec pulsation, texte « Limite N km/h » accessible) ; la barre `.nav-summary` (≤ 76 px) à droite garde le temps restant et le bouton `.nav-dial-toggle` (`aria-expanded`, `aria-controls="nav-dial-details"`, libellés français centralisés) qui ouvre `.nav-dial-panel` (distance restante, ETA, destination, « Arrêter la navigation ») sans chevauchement avec la carte d'instruction, les cadrans ronds, l'échelle/l'attribution MapLibre ni la barre d'onglets, et sans déplacer le cadrage. Les notices (survitesse, GPS obsolète, refus/attente GPS avec « Réessayer », recalcul, hors ligne, simulation) restent visibles au-dessus et l'écran d'arrivée remplace les cadrans ronds, le HUD et le dial.
- **0.3.1 — Simulation réaliste de navigation** : générateur pur `src/utils/navigationSimulation.ts` (position/cap le long de l'itinéraire, vitesses par profil 50/50/18/5 km/h avec plafonds 130/130/30/6 km/h, limitations d'étapes, accélération/décélération 2,5/3/1,2/1 m/s², ralentissement à l'arrivée, précision GPS 8 m, tick 200 ms, accélération temporelle 10× bornée sous le filtre anti-saut GPS, géométrie invalide refusée) ; `useNavigation.startSimulation` injecte les relevés dans le même pipeline que le GPS réel (instructions, voix, panneau, arrivée) sans `watchPosition` ni persistance ; notice « Simulation de navigation en cours » dans `NavigationPanel` jusqu'à l'arrivée.
- **0.3.2 — Moteur géométrique Rust/WASM** : crate sans dépendance `wasm/geo-engine` (ABI C `alloc`/`dealloc`, `haversine_meters`, `bearing_degrees`, `normalize_bearing`, registre d'index `route_index_create/free/length/project/locate`), compilé en `wasm32-unknown-unknown` par `npm run wasm:build` et encodé en base64 dans `src/wasm/geoEngine.generated.ts` (versionné). `GeoEngine` (`src/services/geo/geoEngine.ts`) sélectionne de façon synchrone le moteur `RustGeoEngine` (WASM) ou le repli `JsGeoEngine` à parité vérifiée ; si WebAssembly est absent ou si le module est invalide, le repli JS est utilisé sans erreur visible.
- **0.3.2 — Itinéraire préparé et rendu mémoïsé** : `PreparedNavigationRoute` (`src/services/geo/preparedRoute.ts`) mémoïse par référence (`WeakMap`) l'index WASM, les distances cumulées et les portions normalisées ; `computeNavigationState` et `createNavigationSimulation` le réutilisent (la simulation localise le long du tracé via `route_index_locate`), et `useNavigation` libère l'index au changement d'itinéraire, à l'arrêt et à l'arrivée. `MapCanvas` mémoïse la `FeatureCollection` GeoJSON des itinéraires par couple `(routes, sélection)`.
- **0.3.2 — Résilience de connectivité front** : `src/services/http/` fournit `resilientFetch` (timeout combiné au signal externe, `TimeoutError` distincte d'`AbortError`), `runWithRetry` (backoff exponentiel + jitter), `TtlCache`, `CircuitBreaker` (`closed`/`open`/`half-open`) et les décorateurs `withRoutingCache`/`withGeocodingCache` (clé exacte, single-flight respectant les `AbortSignal`, cache TTL 60 s routage / 5 min géocodage, repli sur résultat périmé avec source `'stale-cache'`). `MapView` configure des timeouts de 12 s (routage) et 7 s (géocodage) et ne réessaie que les erreurs réseau/timeouts client (jamais 422/502/504) ; un itinéraire servi depuis le cache périmé affiche `.route-source-notice` (« Itinéraire affiché depuis le dernier calcul connu… ») dans `RoutePlannerPanel`.
- **0.3.2 — Limitation de vitesse par portion** : `normalizeRouteSpeedLimits` et `resolveCurrentSpeedLimitKmh` résolvent la limite du segment courant (portion `speedLimits` → dernière portion de l'étape → limite d'étape → `null`) ; le HUD et la simulation (zones de vitesse par portion prioritaires) reflètent la limitation réelle de la portion empruntée.
- **Patterns d'architecture** : Strategy/Adapter (`GeoEngine` Rust/JS, `AudioEngine`, `MusicRepository`, `MediaSessionAdapter`, fournisseurs backend), Facade (`PreparedNavigationRoute`, `useMusicPlayer`), Factory (`createRoutingClient`, `createGeocodingClient`, `createGeoEngine`, `createMusicPlayer`, `createMusicRepository`), Decorator/Proxy (`withRoutingCache`, `withGeocodingCache`, `createDuckingVoiceGuidance`, `TtlCache`), Chain/Policy (`runWithRetry`, `resilientFetch`), Single-flight (cache des décorateurs), State (`CircuitBreaker`, règles de file de lecture), Repository/Cache (`TtlCache`, `IndexedDbMusicRepository`, `CapacitorFilesystemMusicRepository`), Observer/réactivité (événements `AudioEngine`, composables Vue).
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
npm run wasm:build
```

`npm run wasm:build` n'est nécessaire qu'après modification du crate `wasm/geo-engine` (nécessite la chaîne Rust et la cible `wasm32-unknown-unknown` ; le module généré `src/wasm/geoEngine.generated.ts` est versionné et le repli JS permet de builder sans Rust).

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
