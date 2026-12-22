<img src="public/favicon.svg" alt="" width="96">

# FM27 Manager

[![Release](https://img.shields.io/github/v/release/Nattends/fm-manager?style=flat-square&sort=semver)](https://github.com/Nattends/fm-manager/releases/latest)
[![Platform](https://img.shields.io/badge/platform-Windows%2010%2F11-0078D6?style=flat-square)](https://github.com/Nattends/fm-manager/releases/latest)
[![Tauri](https://img.shields.io/badge/Tauri-2.x-FFC131?style=flat-square&logo=tauri)](https://tauri.app)
[![React](https://img.shields.io/badge/React-19-61DAFB?style=flat-square&logo=react)](https://react.dev)

Application Windows de gestion d'équipe pour **Football Manager 27** : effectif et attributs, notes de chaque joueur par rôle, composition automatique du meilleur XI et tactiques par glisser-déposer.

L'effectif s'importe **directement depuis une sauvegarde FM27** (fichier `.fm`), par captures d'écran du jeu, ou se saisit à la main (l'export Ctrl+P n'existe plus dans FM27).

![Composition de l'équipe, phases avec et sans ballon](docs/screenshots/tactic.png)

## Sommaire

- [Fonctionnalités](#fonctionnalités)
  - [Clubs](#clubs)
  - [Effectif](#effectif)
  - [Scouting](#scouting)
  - [Notes par rôle](#notes-par-rôle)
  - [Tactique](#tactique)
  - [Divers](#divers)
- [Stack](#stack)
- [Prérequis](#prérequis)
- [Démarrage](#démarrage)
- [Commandes](#commandes)
- [Données](#données)
- [Structure](#structure)
- [Versions](#versions)

## Fonctionnalités

### Clubs

- **Plusieurs clubs**, un par partie de FM : chacun a son effectif et ses tactiques (les rôles sont communs). Choix du club dans la barre du haut ; création, renommage, suppression.
- **Logos Transfermarkt automatiques** d'après le nom du club (club géré comme clubs de prêt), mis en cache. Rendu au choix dans les réglages (halo, contour, pastille blanche ou aucun) pour que les écussons sombres restent lisibles.

### Effectif

![Effectif — tableau triable et filtrable](docs/screenshots/squad.png)

- **Import depuis une sauvegarde** (`.fm`, jeu fermé ou non, fichier jamais modifié) : choix du club (club géré présélectionné), puis équipe première et joueurs prêtés avec les 47 attributs, la familiarité aux postes, le pied, l'âge à la date du jeu, la nationalité, la fin de contrat et le salaire. Les joueurs connus sont mis à jour (étoiles, valeur, statut, notes et photo conservés), les autres créés.
- Tableau triable et filtrable (recherche, poste, statut, âge max), colonnes au choix (dont les 47 attributs), mémorisées. Colonne **Club** avec logo.
- Vue **Tous / Au club / Prêtés**. Les joueurs prêtés sont hors effectif et jamais alignés ; leur club d'accueil est affiché avec son logo.
- **Nationalité avec drapeau**, choisie dans une liste alphabétique avec recherche (pays, nations britanniques, Kosovo).
- **Photos Transfermarkt automatiques** : recherche par nom, filtrée par âge et nationalité, mise en cache locale. Les joueurs générés par le jeu ou introuvables ont un avatar « inconnu ». Actions « Rechercher à nouveau » et « Mauvaise photo ».

#### Fiche joueur

![Fiche joueur — attributs, meilleurs rôles, mini-terrain des postes](docs/screenshots/player-sheet.png)

Photo, club, étoiles niveau actuel / potentiel, mini-terrain des postes coloré par familiarité, meilleur rôle, onglets **Attributs / Rôles / Contrat & notes**. Formulaire avec infos de base obligatoires, attributs détaillés facultatifs et choix des postes sur un mini-terrain.

#### Historique entre sauvegardes

![Progress — progression de tout l'effectif depuis une date](docs/screenshots/progress.png)

À chaque lecture de la sauvegarde, un instantané de chaque joueur (attributs, CA / PA, valeur, salaire, note moyenne) est gardé à la date du jeu, pour l'effectif, les jeunes et la shortlist ; **tous les joueurs du jeu** sont en plus archivés à chaque lecture (compressés par rapport à la sauvegarde la plus proche, quelques Mo par sauvegarde), si bien que n'importe quel joueur a un historique. Onglet **Historique** de la fiche joueur (courbe CA / PA / note, attributs gagnés et perdus), onglet **Progress** (progression de tout l'effectif depuis une date). Réglages › Données permet d'ajouter d'anciennes sauvegardes de la même carrière, et affiche ou supprime les archives.

#### Jeunes et réserves

![Jeunes et réserves](docs/screenshots/youth.png)

Joueurs des équipes de jeunes et des équipes affiliées du club, lus dans la sauvegarde. La sauvegarde ne nomme pas les équipes de jeunes : la catégorie (U17, U18, U19, U21, U23) est déduite des années de naissance.

#### Planning

![Planning — couverture de chaque poste sur les saisons à venir](docs/screenshots/planning.png)

Couverture de chaque poste d'une tactique sur les saisons à venir (fins de contrat, joueurs âgés, marge de note), avec un tableau des contrats.

### Scouting

![Scouting — tous les joueurs du jeu, recherche et filtres](docs/screenshots/scouting.png)

- **Tous les joueurs du jeu** (environ 83 000), lus dans la sauvegarde : recherche par nom, **plusieurs postes**, rôle, âge, nationalité, club (« Libre » pour les joueurs sans club) et pays du club ; option pour masquer les joueurs prêtés. **Meilleure note** affichée par défaut (rôles avec ballon), ou note du rôle choisi. Classement par note, salaire, âge ou nom ; club actuel et club propriétaire des joueurs prêtés, fin de contrat, **salaire hebdomadaire**.
- Fiche du joueur sélectionné : attributs, mini-terrain des postes, meilleurs rôles.
- **Shortlist** enregistrée par club (base SQLite) ; un joueur qui arrive dans l'effectif en est retiré automatiquement à la lecture suivante.
- **Réglages › Rafraîchir les données** : relit la sauvegarde liée au club actif (retenue lors de l'import), met à jour l'effectif (nouvelles recrues créées) et la base de scouting. « Changer de sauvegarde… » pour en lier une autre.
- **Rafraîchissement automatique** (activé par défaut, Réglages › Données) : quand le jeu réécrit la sauvegarde liée, l'appli la relit dès que l'écriture est terminée.
- **Championnats** : chaque club est relié à son championnat, avec le nom complet affiché par le jeu (« Sky Bet Championship », « Serie A Enilive »), lu dans les matchs à venir ; à défaut (championnat pas encore commencé), un nom tiré de la règle du jeu.

#### Moneyball

![Moneyball — classement de tous les joueurs du jeu](docs/screenshots/moneyball.png)

Calculé en Rust sur tous les cœurs (environ 100 ms pour toute la base) : l'interface reste fluide.

### Notes par rôle

![Rôles — les 79 rôles FM27 et leurs attributs clés](docs/screenshots/roles.png)

- Les 79 rôles FM27 (40 avec ballon, 39 sans ballon ; attributs repris de [FM27 Database](https://fm27database.wiki/roles/)), avec leurs attributs clés (poids 3) et préférés (poids 1), plus les attributs physiques de la ligne (poids 5). Chaque poste a un rôle avec ballon et un rôle sans ballon par défaut ; dans la tactique, le choix du rôle propose d'abord ceux du poste et de la phase affichée.
- Note sur 100 = moyenne pondérée des attributs (1-20 ; poids du rôle, et au moins ×0,5 pour tous les autres attributs, ceux de gardien seulement pour les gardiens), passée dans une courbe qui écarte bien les bons joueurs (≈ 77) des excellents (≈ 92), puis multipliée par la **familiarité au poste** (Naturel ×1 … jamais joué ×0,5).
- Note partielle (`~`) si peu d'attributs sont saisis, pas de note (`—`) s'il n'y en a aucun.
- Écran **Roles** : liste groupée et filtrable, poids réglables au clic (×5 → ×3 → ×1 → ×0), postes du rôle.

### Tactique

![Tactique — un poste et un rôle par phase](docs/screenshots/tactic-with-ball.png)

- **Avec ballon / sans ballon** : chaque poste a sa case et son rôle dans les deux phases (bouton pour recopier la phase avec ballon), et une vue **Les deux** (par défaut) affiche les deux terrains côte à côte. Le meilleur XI maximise la moyenne des deux notes.
- 8 formations prédéfinies, ou formation libre en **déplaçant les cartes de poste** sur la grille du terrain (6 lignes × 5 couloirs, comme dans FM).
- **Tactique optimale** et **bilan d'équilibre** : largeur, couverture, création, présence dans la surface, meilleur buteur et meilleur créateur bien employés, volume de course. La note part de 100 et chaque défaut en retire, d'après les rôles, les attributs et les stats de la saison. Les corrections de rôles proposées s'appliquent en un clic.
- Terrain **vide par défaut** : on place les joueurs à la main, ou avec **Combler les postes vides** (meilleurs joueurs disponibles sur les postes libres, sans toucher aux autres) et **Meilleur XI** (tout l'effectif remplacé par la meilleure composition). Affectation optimale par algorithme hongrois sur la moyenne des notes avec / sans ballon ; joueurs écartés et indisponibles respectés.
- Choix du rôle d'un poste avec la **note du joueur placé pour chaque rôle**, triés de la meilleure à la moins bonne.
- Glisser-déposer des joueurs : un remplaçant déposé sur un titulaire le **remplace** (le titulaire sort du XI sans chambouler les autres postes), deux titulaires s'échangent, mise à l'écart ; doublures par poste.
- **Comparaison au survol** : en glissant un joueur sur un poste occupé, une fiche compare le titulaire et l'arrivant (notes avec / sans ballon, note globale, attributs clés du poste, écart).
- Cartes colorées par ligne (sans photo) : note, nom, âge, nationalité, familiarité au poste, rôle avec recherche, verrou, première doublure.
- Résumé de l'équipe : note du XI, notes par ligne, âge moyen, joueurs hors poste, postes vides.
- **Export vers FM27** : la tactique affichée devient un fichier `.fmf` à charger dans le jeu, avec les postes et les rôles des deux phases, la mentalité, les consignes d'équipe et individuelles. Ce que le jeu ne peut pas reprendre est signalé.
- **Grande vue** plein écran et visualiseur du bloc équipe dans chaque phase.

### Divers

- Interface **anglais** (le français a été retiré en v0.25.0).
- Fenêtre **librement redimensionnable** (à partir de 760×560), y compris sur un écran vertical ; position et taille retenues.
- Sauvegarde / restauration en JSON, **équipe de démo** (vrais et faux joueurs) chargeable et retirable d'un clic.
- **Équipes de test aléatoires** : un nouveau club réel (avec logo) et 27 joueurs tirés au sort, dont environ un tiers de vrais joueurs, pour comparer d'une équipe à l'autre.

## Stack

| Couche | Outils |
|---|---|
| Application de bureau | [Tauri 2](https://tauri.app) (Rust) : SQLite (`tauri-plugin-sql`), dialogues, fichiers, commande HTTP pour Transfermarkt |
| Interface | React 19, TypeScript, Vite 8, Tailwind CSS v4, shadcn/ui (Radix), lucide-react, flag-icons |
| Tableaux / glisser-déposer | TanStack Table v8, dnd-kit |
| Qualité | Vitest, oxlint, `tsc` |

## Prérequis

- Windows 10/11 avec WebView2 (inclus dans Windows 11)
- [Node.js](https://nodejs.org) 24+
- [Rust](https://rustup.rs) (stable) et les **MSVC Build Tools** (C++)

## Démarrage

```powershell
npm install
npm run tauri dev      # appli en mode développement, rechargement à chaud
```

## Commandes

| Commande | Rôle |
|---|---|
| `npm run tauri dev` | Appli de développement (modifs de l'interface appliquées en direct) |
| `npx vitest run` | Tests du domaine (notes, composition, rôles, photos, démo) |
| `npx tsc -b` | Vérification des types |
| `npx oxlint` | Lint |
| `npm run test:ui` | Tests d'interface : ouvre chaque page dans Chrome sans fenêtre (données inventées) |
| `npx tauri build` | Installateurs `.msi` et `.exe` (NSIS) dans `src-tauri/target/release/bundle/` |
| `cargo test --lib` (dans `src-tauri`) | Tests Rust, dont la parité avec le calcul TypeScript |
| `npm run parity:update` | Régénère les résultats attendus des tests de parité, après un changement voulu d'un calcul |
| `bash scripts/benchmark.sh` | Mesure des performances (build, tests, lint, bundle) |
| `bash scripts/check-parity.sh` | Tests de parité TS/Rust sur une base réelle (nécessite `FM_SCOUT` et `FM_RATING_DIR`) |

## Données

- Base SQLite locale : `%APPDATA%\com.fm27.manager\fm27.db` (migrations dans `src-tauri/migrations/`).
- Copies automatiques de la base dans `db-backups/` (au démarrage et à chaque nouvelle version, les 5 dernières), à restaurer depuis Settings › Data.
- Rien n'est envoyé ailleurs, sauf les recherches de photos et de logos sur transfermarkt.com (nom du joueur ou du club).

## Structure

```
src/
  domain/      Logique pure et testée : types, attributs, postes, notes (rating), rôles,
               formations, grille du terrain, composition (lineup + hungarian), démo, photos
  data/        Accès aux données : DataSource, ManualSource (SQLite), transfermarkt
  i18n/        Textes EN (en.ts définit le type Messages)
  components/  Composants métier (cartes, badges, mini-terrain, RolePicker) ; ui/ = shadcn
  pages/       Écrans : Squad, PlayerSheet, PlayerForm, Roles, Settings…
               TacticPage/ et MoneyballPage/ = dossiers avec sous-composants
  lib/         Utilitaires : confirmations, modes de fenêtre, cn
               store/ = hooks extraits du store (usePhotoQueue, useClubData, migrateLegacy)
  store.tsx    État global (clubs, joueurs, tactiques, shortlist, historique)
src-tauri/     Application Rust : plugins, migrations SQL, commande transfermarkt_get,
               lecture des sauvegardes FM27 (fm_save.rs), captures et OCR (fm_screen.rs),
               rating/scouting/moneyball multi-cœur (scout_rating.rs, scout_search.rs…)
scripts/       benchmark.sh (mesure des performances), check-parity.sh (parité TS/Rust)
docs/          Architecture détaillée, format des sauvegardes, captures du README
```

## Versions

Les versions sont marquées par des tags git annotés (`v0.1.0`, `v0.2.0`, …). Chaque push sur `main` est vérifié par `ci.yml` (types, lint, tests, build, tests Rust). Pousser un tag `vX.Y.Z` lance **GitHub Actions** (`.github/workflows/release.yml`) : vérifications, compilation des installateurs Windows et publication de la [release GitHub](https://github.com/Nattends/fm-manager/releases), avec pour titre et notes le message du tag.

L'appli installée **se met à jour toute seule** : au démarrage, elle télécharge et installe la dernière release (désactivable) (Settings › Mises à jour pour vérifier à la main). Les mises à jour sont signées : la clé privée (`~/.tauri/fm27-manager.key`) est aussi enregistrée dans le secret `TAURI_SIGNING_PRIVATE_KEY` du dépôt.
