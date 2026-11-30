# Borne — commander un film absent et l'administration (livraison 2) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Depuis la recherche de la borne, commander un film absent (recherche TMDB), suivre ses commandes dans
« Mon compte », et donner aux administrateurs une page « Administration » dans « Mon compte » (tableau de bord,
demandes à accepter ou refuser avec une raison, films, ajout d'un film) ; prévenir les demandeurs par un avis dans la
borne quand le film est disponible ou refusé.

**Architecture:** Côté serveur, `film_requests` garde une ligne par film et une nouvelle table `film_request_users`
porte les demandeurs (migration `user_version` 1 → 2). `lib/requests.ts` gagne les fonctions métier (commander, mes
commandes, accepter, refuser, prévenir) ; les avis passent par `notify()` (`lib/notices.ts`, livraison 1). Côté borne,
trois composants neufs (`KioskOrder`, `KioskAdmin` et ses onglets) et une logique pure de textes, branchés dans
`KioskView`/`KioskAccount` par quelques lignes.

**Tech Stack:** Next.js 16 App Router, React 19, better-sqlite3, TMDB (client existant `src/services/tmdb.ts`),
`node --test`, e2e dans un vrai Chrome (`tests/e2e/outils.cjs`).

**Spec:** `docs/superpowers/specs/2026-11-30-borne-commandes-reservations-design.md` — §§ 5 et 7 (et § 4 révisé : les
avis dans la borne, pas de notification sur téléphone).

## Global Constraints

- Worktree `../video-club-webgpu-commandes`, branche `feat/borne-commandes-reservations`. Jamais `git add -A`. Jamais
  le port 3000 ; ce worktree : 3004 (production) et 3005 (dev). Commits terminés par
  `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>` et
  `Claude-Session: https://claude.ai/code/session_01MRKuaMk34gPbPXnFZmX91f`.
- **Aucun service extérieur nouveau** (décision de Rusmir du 30/11) : seuls TMDB (déjà utilisé) et Radarr (déjà utilisé).
- Avis : par `notify(userId, { kind, filmId, title, body })` de `lib/notices.ts` ou, dans une transaction, par
  `createNotice` (même ligne) ; sortes
  `commande-dispo` et `commande-refusee`.
- Limite : **5 commandes en attente par compte, sauf pour les administrateurs** (`users.is_admin`). « En attente » =
  état *En attente* ou *Acceptée, en préparation*.
- **Pas de nouvelle valeur de `film_requests.status`** (`pending | approved | rejected | added`, lus par le Minitel, la
  télé et `/admin`). L'état montré se déduit : `pending` → *En attente* ; `approved`/`added` et film pas disponible →
  *Acceptée, en préparation* ; film disponible (`films.is_available = 1` par `tmdb_id`) → *Disponible* ; `rejected` →
  *Refusée*.
- « Accepter » = ajouter le film au catalogue **et** lancer son téléchargement ; un échec du téléchargement laisse le
  film ajouté et se dit à l'écran. Accepter / refuser vaut pour **tous** les demandeurs du film.
- « Refuser » exige une raison dans la borne ; la route serveur l'accepte absente (la télé et `/admin` n'en envoient
  pas) et met alors `Le vidéoclub ne peut pas proposer ce film.`
- Prévenir « disponible » partout où un film devient visible : fin de `processFilm` (`lib/media/process-film.ts`, au
  passage `is_available = 1`) et route admin de disponibilité (`available: true`). Seulement les demandeurs dont
  « prévenu le » est vide ; un retraitement ne renvoie rien.
- Page d'administration : **onglet « Administration » dans « Mon compte », page dédiée, visible des seuls comptes
  administrateurs** ; les routes `/api/admin/*` vérifient déjà `is_admin`.
- Style de la borne (classes de `KioskPanels.module.css`), boutons d'au moins `KIOSK_MIN_PX.btn` (48 px), **jamais
  d'attribut `disabled`** (un bouton désactivé avale l'appui sans retour sur mobile) : ignorer l'appui pendant une
  action et le dire.
- `KioskView.tsx` (> 1 000 lignes) et `src/store/index.ts` : branchement seulement. Suite `node --test
  "tests/**/*.test.mjs"` : 9 échecs connus, aucun nouveau. Textes en français, copiés de ce plan.

## Review Focus

1. **Deux visiteurs commandent le même film** : le second rejoint la commande (« me prévenir aussi »), les deux sont
   prévenus une fois (Task 1).
2. **Film déjà au catalogue mais pas encore disponible** (en préparation, ou rendu invisible) : la commande rejoint ce
   film au lieu d'échouer ; disponible → la recherche propose « Voir la fiche » (Task 1, Task 4).
3. **Radarr injoignable à « Accepter »** : le film est ajouté, l'écran dit que le téléchargement n'est pas parti et
   propose « Relancer le téléchargement » (Task 2, Task 6).
4. **Retraitement d'un film déjà disponible** : aucun avis renvoyé (Task 1).
5. **Un compte non administrateur** appelle une route `/api/admin/*` ou cherche l'onglet : 403 et aucun onglet
   (Task 2, Task 6).

---

### Task 1: Les commandes côté serveur

**Files:**
- Modify: `lib/db.ts` (migration `user_version` 2, après le bloc `user_version` 1)
- Modify: `lib/requests.ts`
- Test: `tests/domain/requests.test.mjs` (base en mémoire, modèle `tests/domain/notices.test.mjs`)

**Interfaces:**
- Consumes: `notify` (`lib/notices.ts`), `addFilmFromTmdb`, `triggerDownload` (`lib/films.ts`).
- Produces (`lib/requests.ts`) :
  - table `film_request_users (id PK, request_id → film_requests ON DELETE CASCADE, user_id → users ON DELETE CASCADE,
    created_at DEFAULT CURRENT_TIMESTAMP, notified_at NULL, UNIQUE(request_id, user_id))`. Migration en une
    transaction : chaque `film_requests` existante inscrit son `user_id` ; `notified_at` rempli (= `created_at`) pour les
    demandes `rejected` et celles dont le film est disponible ; puis `user_version = 2`.
  - `export type RequestState = 'en-attente' | 'en-preparation' | 'disponible' | 'refusee'`
  - `export class RequestError extends Error { code: 'in-catalogue' | 'limit' | 'already-mine'; filmId?: number }`
  - `requestFilm(user: { id: number; is_admin: boolean }, f: { tmdbId: number; title: string; posterUrl: string | null }): { requestId: number; joined: boolean }`
    — film au catalogue **et disponible** → `RequestError('in-catalogue', filmId)` ; déjà demandeur → `'already-mine'` ;
    non admin avec 5 commandes *en attente* ou *en préparation* → `'limit'` ; demande existante du film (ou film au
    catalogue mais indisponible : crée la demande en `added`) → `joined: true` ; sinon nouvelle demande `pending`.
  - `export interface MyRequest { id: number; tmdbId: number; title: string; posterUrl: string | null; state: RequestState; filmId: number | null; reason: string | null; requestedAt: string }`
  - `getMyRequests(userId: number): MyRequest[]` — plus récentes d'abord ; *disponible* et *refusée* disparaissent
    30 jours après `notified_at`.
  - `export interface AdminRequest { id: number; tmdbId: number; title: string; posterUrl: string | null; status: string; requesters: number; firstAt: string }`
  - `getAdminRequests(): AdminRequest[]` — `pending` et `approved` d'abord, puis les autres ; plus anciennes d'abord.
  - `acceptRequest(requestId: number): Promise<{ filmId: number; downloadError: string | null }>` — ajoute le film
    s'il n'existe pas, lance `triggerDownload` (son erreur est rendue, pas levée), statut `added`.
  - `rejectRequest(requestId: number, reason: string | null): number` — statut `rejected`, `admin_note` = raison (ou
    `Le vidéoclub ne peut pas proposer ce film.`), avis `commande-refusee` à chaque demandeur non prévenu :
    titre `« <titre> » ne viendra pas`, texte = la raison ; rend le nombre de demandeurs prévenus.
  - `notifyRequestersOfFilm(filmId: number): number` — par `tmdb_id`, demandeurs non prévenus d'une demande non
    refusée ; avis `commande-dispo` : titre `« <titre> » est arrivé au vidéoclub`, texte
    `Votre commande vous attend dans les rayons.` ; remplit `notified_at` ; rend le nombre prévenu.
  - Les fonctions existantes (`createFilmRequest`, `getFilmRequests`, `getUserRequests`, `updateRequestStatus`,
    `isFilmRequested`, `getRequestByTmdbId`) restent pour le Minitel, la télé et `/admin` ; `createFilmRequest`
    délègue à `requestFilm` (sans limite d'admin inconnue : traiter comme non admin).

- [ ] **Step 1: Tests** (`tests/domain/requests.test.mjs`) :
  - `COMMANDES: une demande, puis un second demandeur la rejoint` (`joined: true`, deux lignes de demandeurs).
  - `COMMANDES: déjà demandeur → already-mine ; film disponible → in-catalogue avec filmId`.
  - `COMMANDES: film au catalogue mais indisponible → la commande le rejoint (statut added)`.
  - `COMMANDES: 5 en attente → limit pour un visiteur, pas pour un administrateur ; une commande disponible ne compte pas`.
  - `COMMANDES: états déduits (en-attente, en-preparation, disponible, refusee) et disparition après 30 jours`.
  - `COMMANDES: refuser prévient tous les demandeurs une fois, raison par défaut si absente`.
  - `COMMANDES: le film devient disponible → un avis par demandeur, rien au second appel`.
  - `COMMANDES: accepter avec un téléchargement en échec rend downloadError et garde le film` (le crochet de test
    remplace `./radarr` par un module qui lève, comme `rentals-unplayable.test.mjs`).
  - `COMMANDES: migration — demandes existantes inscrites, refusées et disponibles déjà prévenues, user_version 2`.
- [ ] **Step 2:** Échec. **Step 3:** Implémenter. **Step 4:** Vert ; `npx tsc --noEmit -p .`.
- [ ] **Step 5:** Commit `feat(commandes): plusieurs demandeurs, états, accepter, refuser, prévenir`.

### Task 2: Les routes

**Files:**
- Modify: `app/api/requests/route.ts` (GET = `getMyRequests`, POST = `requestFilm`)
- Create: `app/api/requests/lookup/route.ts` (GET)
- Modify: `app/api/admin/requests/route.ts` (GET = `getAdminRequests`), `app/api/admin/requests/[id]/route.ts`
  (`added` → `acceptRequest`, `rejected` → `rejectRequest`)
- Modify: `app/api/admin/films/[filmId]/availability/route.ts` (après `available: true` → `notifyRequestersOfFilm`)
- Modify: `src/api/index.ts`
- Test: `tests/domain/requests-routes.test.mjs` (statique, comme `notices-routes.test.mjs`)

**Interfaces:**
- Consumes: Task 1.
- Produces (client `src/api/index.ts`) :
  - `filmRequests.mine(): Promise<MyRequest[]>` (type `ApiMyRequest`, mêmes champs)
  - `filmRequests.order(data: FilmRequestData): Promise<{ requestId: number; joined: boolean }>` ; erreurs : 409 avec
    `{ code: 'in-catalogue', filmId }` ou `{ code: 'already-mine' }`, 429 avec `{ code: 'limit' }`.
  - `filmRequests.lookup(tmdbIds: number[]): Promise<Record<number, { filmId: number | null; available: boolean; requested: boolean; mine: boolean }>>`
    (`GET /api/requests/lookup?ids=1,2,3`, 20 ids au plus, session requise).
  - `admin.getRequests(): Promise<ApiAdminRequest[]>` (forme `AdminRequest`) — ⚠️ la télé et `/admin` lisent cette
    route : leur garder les champs qu'ils affichent (vérifier `TVTerminal.tsx` et `app/admin/`) ou leur faire lire
    les nouveaux noms.
  - `admin.acceptRequest(id): Promise<{ filmId: number; downloadError: string | null }>` ;
    `admin.rejectRequest(id, reason: string): Promise<{ notified: number }>`.
- Règles : session requise (401) ; routes admin 403 sans `is_admin` ; la raison de refus est coupée à 300 caractères.
- [ ] **Step 1: Tests statiques** : session et `is_admin` vérifiés partout ; POST traduit chaque `RequestError` en
  409/429 avec son `code` ; `lookup` refuse plus de 20 ids ; la route de disponibilité appelle
  `notifyRequestersOfFilm` seulement pour `available === true`.
- [ ] **Step 2–4:** Échec, implémenter, vert, `tsc`.
- [ ] **Step 5:** Commit `feat(commandes): routes de commande, de suivi et d'administration`.

### Task 3: Prévenir à la fin de la préparation

**Files:**
- Modify: `lib/media/process-film.ts` (juste après `UPDATE films SET is_available = 1`)
- Test: `tests/domain/requests-routes.test.mjs` (ajout statique)

- [ ] **Step 1:** Test statique : `notifyRequestersOfFilm(filmId)` est appelé après la mise à disponibilité, dans un
  `try` qui journalise sans faire échouer le traitement (`console.warn('[commandes] avis non créés', …)`).
- [ ] **Step 2–4:** Échec, implémenter, vert.
- [ ] **Step 5:** Commit `feat(commandes): avis aux demandeurs quand le film est prêt`.

### Task 4: Commander depuis la recherche de la borne

**Files:**
- Create: `src/components/kiosk/KioskOrder.tsx`, `src/components/kiosk/kiosk-orders-logic.ts`
- Modify: `src/components/kiosk/KioskSearch.tsx` (lien), `src/components/kiosk/KioskView.tsx` (mode `'order'`,
  branchement), `src/components/kiosk/kiosk-logic.ts` (`kioskBackAction` : `orderOpen` → `'close-order'`, ramène à la
  recherche)
- Test: `tests/domain/kiosk-orders-logic.test.mjs`, ajouts dans `tests/domain/kiosk-logic.test.mjs` et
  `kiosk-wiring.test.mjs`

**Interfaces:**
- Consumes: Task 2 (`filmRequests.order`, `filmRequests.lookup`), `tmdb.search(query)` de `src/services/tmdb.ts`
  (comme `MinitelOverlay.tsx`).
- Produces : `orderRowAction(r: { available: boolean; filmId: number | null; requested: boolean; mine: boolean }): 'voir' | 'commande' | 'rejoindre' | 'commander'`
  et les textes `ORDER_TEXTS` ci-dessous.

Parcours : sous les résultats de la recherche du catalogue (et, quand aucun ne correspond, sous la phrase
`Aucun film ne correspond à « … ».`, gardée — décision du 30/11), un bouton `Il n'y est pas ? Le commander`. Il ouvre `KioskOrder` avec le texte déjà tapé : recherche TMDB (attente de
400 ms après la frappe), 6 résultats au plus (affiche, titre, année), état de chaque résultat par `lookup`. Non connecté
→ la demande de connexion habituelle de la borne (`requestAuth`).

Textes (`ORDER_TEXTS`, mot pour mot) :
| Clé | Texte |
|---|---|
| titre | `Commander un film` |
| aide | `Tapez le titre du film que vous voulez voir arriver au vidéoclub.` |
| recherche | `Recherche…` |
| aucun | `Aucun film trouvé pour « {q} ».` |
| erreur | `La recherche ne répond pas. Réessayez dans un instant.` |
| voir | `Voir la fiche` |
| commande | `Déjà commandé par vous` |
| rejoindre | `Déjà commandé — me prévenir aussi` |
| commander | `Commander` |
| confirmerTitre | `Commander « {titre} » ?` |
| confirmerTexte | `Le vidéoclub va le chercher. Vous serez prévenu ici, dans la borne, quand il sera arrivé. La commande ne coûte aucun crédit.` |
| okTitre | `C'est noté` |
| okTexte | `Vous serez prévenu ici, dans la borne, quand « {titre} » sera arrivé.` |
| limite | `Vous avez déjà 5 commandes en attente. Attendez qu'une arrive avant d'en passer une autre.` |
| echec | `La commande n'est pas partie. Réessayez dans un instant.` |

- [ ] **Step 1: Tests** : `orderRowAction` (4 cas), `ORDER_TEXTS` mot pour mot, `kioskBackAction` avec `orderOpen`,
  câblage (lien dans `KioskSearch`, `KioskOrder` monté en mode `'order'`).
- [ ] **Step 2–4:** Échec, implémenter, vert, `tsc`.
- [ ] **Step 5:** Commit `feat(borne): commander un film absent depuis la recherche`.

### Task 5: « Mes commandes » dans « Mon compte »

**Files:**
- Modify: `src/components/kiosk/KioskAccount.tsx` (section après « Historique »), `kiosk-orders-logic.ts`
- Test: `tests/domain/kiosk-orders-logic.test.mjs`

- Produces : `myOrderLine(r: ApiMyRequest): { state: string; detail: string | null; voir: boolean }` — états
  `En attente`, `Acceptée, en préparation`, `Disponible` (`voir: true`, bouton `Voir la fiche` qui ferme « Mon compte »
  et ouvre la fiche), `Refusée` (`detail` = la raison). Titre de section `Mes commandes` ; aucune commande →
  `Aucune commande en cours. Un film manque ? Cherchez-le, puis « Le commander ».`
- [ ] **Step 1: Tests** : les quatre lignes et le texte vide, mot pour mot.
- [ ] **Step 2–4:** Échec, implémenter (lecture à l'ouverture de « Mon compte »), vert.
- [ ] **Step 5:** Commit `feat(borne): mes commandes dans Mon compte`.

### Task 6: La page « Administration » — accès, tableau de bord, demandes

**Files:**
- Create: `src/components/kiosk/KioskAdmin.tsx` (page et onglets), `src/components/kiosk/KioskAdminRequests.tsx`,
  `src/components/kiosk/kiosk-admin-logic.ts`
- Modify: `src/components/kiosk/KioskAccount.tsx` (ligne `Administration ›`, comme `Version préférée ›`, seulement si
  `authUser.is_admin`), `KioskView.tsx` (état `adminOpen`, branchement), `kiosk-logic.ts` (`adminOpen` →
  `'close-admin'`, ramène à « Mon compte »)
- Test: `tests/domain/kiosk-admin-logic.test.mjs`, `kiosk-logic.test.mjs`, `kiosk-wiring.test.mjs`

- Onglets : `Tableau de bord`, `Demandes`, `Films`, `Ajouter`. Tableau de bord : `Membres`, `Films disponibles`
  (`x / y`), `Locations en cours`, `Demandes en attente` (route `/api/admin/stats`).
- Demandes : une carte par film (affiche, titre, `{n} demandeur(s)`, date de la première demande, statut lisible) ;
  `Accepter` → `admin.acceptRequest` → succès `Ajouté au catalogue, téléchargement lancé.` ou, si `downloadError`,
  `Ajouté au catalogue, mais le téléchargement n'est pas parti : {erreur}` avec `Relancer le téléchargement`
  (`admin.downloadFilm`) ; `Refuser` ouvre un champ `Raison du refus` (obligatoire, 300 caractères au plus) puis
  `Confirmer le refus` → `Refusé. {n} demandeur(s) prévenu(s) dans la borne.` ; raison vide → `Écrivez la raison : elle
  est envoyée aux demandeurs.`
- [ ] **Step 1: Tests** : textes mot pour mot ; la ligne `Administration` n'existe que pour un administrateur
  (statique) ; `kioskBackAction` ; validation de la raison (pure).
- [ ] **Step 2–4:** Échec, implémenter, vert, `tsc`.
- [ ] **Step 5:** Commit `feat(borne): page Administration, tableau de bord et demandes`.

### Task 7: L'administration des films

**Files:**
- Create: `src/components/kiosk/KioskAdminFilms.tsx`
- Modify: `kiosk-admin-logic.ts`, `KioskAdmin.tsx`
- Test: `tests/domain/kiosk-admin-logic.test.mjs`

- Liste : recherche par titre, filtre par rayon (liste des rayons, `Tous les rayons` par défaut) et filtres `Tous` /
  `Visibles` / `Invisibles` / `En préparation` / `En erreur` ; un appui
  ouvre la fiche d'administration : rayon (liste des 12 rayons de `AISLES_ORDER` sans `nouveautes`), `Nouveauté`
  (bascule), `Visible` (bascule), `Télécharger` / `Relancer le téléchargement`, état de préparation lu par
  `admin.getTranscodeStatus()` toutes les 5 s pendant que l'onglet est ouvert.
- Produces : `preparationLabel(s: TranscodeStatus | undefined): string` — `Prêt`, `En attente du téléchargement`,
  `Conversion : {p} %`, `Erreur : {message}`, `Version refusée : {message}`, `Pas encore demandé`.
- [ ] **Step 1: Tests** : `preparationLabel` pour chaque statut (`done`, `pending` sans/avec progression, `error`,
  `qc_failed`, `rejected_release`, absent) ; filtres (pure).
- [ ] **Step 2–4:** Échec, implémenter, vert, `tsc`.
- [ ] **Step 5:** Commit `feat(borne): administration des films`.

### Task 8: Ajouter un film

**Files:**
- Modify: `KioskAdmin.tsx` (onglet `Ajouter`), `KioskOrder.tsx` (recherche TMDB réutilisée : prop `mode: 'order' | 'admin'`)
- Test: `tests/domain/kiosk-wiring.test.mjs`

- Onglet `Ajouter` : la recherche TMDB de la Task 4 ; pour un film absent, bouton `Ajouter et télécharger`
  (`admin.addFilm` puis `admin.downloadFilm`, mêmes messages que « Accepter ») ; un film présent → `Déjà au catalogue`.
- [ ] **Step 1–4:** Test statique (le mode admin appelle `addFilm` puis `downloadFilm`), échec, implémenter, vert.
- [ ] **Step 5:** Commit `feat(borne): ajouter un film depuis l'administration`.

### Task 9: Bout en bout et vérification

**Files:**
- Create: `tests/e2e/borne-commandes.e2e.cjs`

- [ ] **Step 1:** e2e (build de production, serveur 3004, `E2E_URL=http://localhost:3004/`) : visiteur → recherche
  d'un titre absent → `Il n'y est pas ? Le commander` → résultats TMDB → `Commander` → confirmation → `C'est noté` ;
  « Mon compte » → `Mes commandes` → `En attente`. Compte administrateur (passé `is_admin = 1` par `sql`) → onglet
  `Administration` → `Demandes` → `Refuser` sans raison (message) puis avec raison → visiteur : avis `ne viendra pas`
  avec la raison à la connexion suivante. Second film : `notifyRequestersOfFilm` déclenché par la route de
  disponibilité (`available: true`) → avis `est arrivé au vidéoclub` → `Voir la fiche`. **TMDB réel** : si le réseau
  manque, le test le dit et s'arrête (pas de faux succès).
- [ ] **Step 2:** Suite complète (9 échecs connus), `tsc`, build, e2e vert.
- [ ] **Step 3:** Captures de chaque écran neuf (téléphone 412 × 915) à montrer à Rusmir avant de pousser.
