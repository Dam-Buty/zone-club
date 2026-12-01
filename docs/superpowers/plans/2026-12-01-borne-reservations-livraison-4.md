# Borne — Réserver un film loué (livraison 4) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Quand aucun exemplaire n'est libre pour lui, le visiteur réserve le film dans la borne ; au retour d'un
exemplaire, le premier de la file le tient 6 h, est prévenu par un avis de la borne, et le loue lui-même.

**Architecture:** Une table `reservations` et un module `lib/reservations.ts` dont le cœur est `advanceQueue(filmId)`,
seule fonction qui donne un exemplaire, dans une transaction. `lib/rentals.ts` compte les exemplaires tenus (statut,
location) et appelle `advanceQueue` après un retour, au nettoyage, et avant une location. Côté borne : l'action de la
fiche devient « Réserver » / « Annuler ma réservation », les lignes d'exemplaires disent qui tient quoi, et « Mon
compte » gagne « Mes réservations ».

**Tech Stack:** Next.js 16 App Router, React 19, better-sqlite3, `node --test`, e2e dans un vrai Chrome.

**Spec:** `docs/superpowers/specs/2026-11-30-borne-commandes-reservations-design.md` — § 8 (et § 4 pour l'avis).

## Global Constraints

- Worktree `../video-club-webgpu-commandes`, branche `feat/borne-commandes-reservations`. Jamais `git add -A`. Ports :
  3004 (serveur de production pour les essais de Rusmir) et 3005 ; jamais 3000–3003. Commits terminés par
  `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>` et
  `Claude-Session: https://claude.ai/code/session_01MRKuaMk34gPbPXnFZmX91f`.
- Spec § 8.1 [R] : réserver ne loue rien et ne coûte rien ; prévenu au retour, le visiteur a **6 h** pour louer ; passé
  ce délai sans location, la réservation tombe et le film est libre pour tout visiteur.
- Spec § 8.2 : réserver seulement quand **aucun exemplaire n'est libre pour soi** ; pas un film qu'on loue soi-même, ni
  deux fois le même ; file servie dans l'ordre ; exemplaires libres = stock − locations actives − réservations tenues non
  échues ; **3 réservations en cours** (`en-file` + `tenue`) par compte, **sauf administrateurs** (`users.is_admin`) ;
  annulation à tout moment (fiche ou « Mon compte ») ; un exemplaire ajouté par l'admin sert la file.
- Spec § 8.3 : les 6 h partent du moment où l'exemplaire est donné ; une `tenue` échue est traitée comme tombée partout,
  même avant le nettoyage ; jamais un exemplaire donné à deux personnes (transaction).
- Prévenir = un avis de la borne (`createNotice`, sorte `reservation-prete`, `lib/notices.ts`), aucun service extérieur.
- Dates en base au format des locations (`AAAA-MM-JJ HH:MM:SS`, UTC, `datetime('now')`). Heures affichées au format de
  la borne : `formatUntil` (« 27 novembre à 21:40 », Europe/Paris) — **choix du plan** : la spec écrit « 21 h 40 », la
  borne écrit déjà toutes ses échéances avec `formatUntil` ; on garde un seul format.
- Boutons ≥ 48 px, jamais d'attribut `disabled`, textes copiés de ce plan, `KioskView.tsx` : branchement seulement.
  Suite `node --test "tests/**/*.test.mjs"` : 9 échecs connus.
- Hors périmètre : le Minitel, le vidéoclub 3D (`VHSCaseOverlay`) et le gérant ne proposent pas de réserver ; ils
  voient seulement un exemplaire tenu comme indisponible (le statut le compte) et le titulaire peut y louer.

## Textes (mot pour mot)

| Clé | Texte |
|---|---|
| reserver | `Réserver` |
| annuler | `Annuler ma réservation` |
| rang | `Vous êtes ${ordinal} dans la file` — ordinal : `1er`, puis `2e`, `3e`… |
| pourMoi | `Réservé pour vous jusqu'au ${formatUntil}` |
| ligneAutre | `réservé · jusqu'au ${formatUntil}` (ligne d'exemplaire) |
| ligneMoi | `réservé pour vous` (ligne d'exemplaire ; sans date : la ligne `pourMoi`, au-dessus, la donne — revue finale, R3) |
| okTitre | `Réservation enregistrée` |
| okTexte | `Vous êtes ${ordinal} dans la file. Quand un exemplaire reviendra, il vous sera gardé 6 heures : la borne vous le dira à votre prochaine visite.` |
| annulerTitre | `Annuler la réservation ?` |
| annulerTexte | `Vous perdrez votre place dans la file.` |
| annulerOui / annulerNon | `Annuler la réservation` / `Garder` |
| avisTexte (avis `reservation-prete`, titre = titre du film) | `Votre réservation est prête : louez-le avant le ${heure}. Passé ce délai, il passera au suivant.` |
| erreurLimite | `Vous avez déjà 3 réservations en cours. Annulez-en une pour réserver ce film.` |
| erreurDeja | `Vous avez déjà réservé ce film.` |
| erreurLoue | `Vous louez déjà ce film.` |
| erreurLibre | `Un exemplaire est libre : vous pouvez le louer tout de suite.` |
| refusLocation (erreur de `rentFilm`) | `Réservé pour un autre membre jusqu'au ${heure}.` |
| compteTitre | `Mes réservations` |
| compteVide | `Aucune réservation. Quand toutes les cassettes d'un film sont louées, « Réserver » vous place dans la file.` |
| compteTenue | `À louer avant le ${formatUntil}` |
| compteAnnuler | `Annuler` |
| erreurAction | `La réservation n'a pas pu être enregistrée. Réessayez dans un instant.` |

## Review Focus

1. **Deux retours ou deux réservations simultanés, stock 1** : l'exemplaire n'est donné qu'à une personne (Task 1).
2. **Location expirée, nettoyage pas encore passé, file non vide** : un passant ne loue pas l'exemplaire avant le premier
   de la file (`rentFilm` avance la file d'abord) (Task 2).
3. **Tenue échue avant le nettoyage** : comptée comme tombée (exemplaire libre pour le suivant, plus « pour vous ») ; le
   suivant reçoit 6 h pleines à partir du moment où on la lui donne (Task 1).
4. **Stock baissé sous le nombre d'exemplaires tenus** : aucune tenue retirée, personne de plus servi ; stock monté :
   la file est servie (Task 2).
5. **Titulaire qui annule, ou compte supprimé** : l'exemplaire passe au suivant ; cascade sur utilisateur et film
   (Task 1).

---

### Task 1: La file d'attente côté serveur

**Files:** Modify `lib/db.ts` (table, comme `watchlist`) ; Create `lib/reservations.ts` ; Test
`tests/domain/reservations.test.mjs` (base en mémoire, crochet de résolution et fabriques de
`tests/domain/rentals-unplayable.test.mjs`).

**Interfaces — Produces:**
- table `reservations (id PK, user_id → users ON DELETE CASCADE, film_id → films ON DELETE CASCADE, created_at DATETIME
  DEFAULT CURRENT_TIMESTAMP, state TEXT NOT NULL DEFAULT 'en-file' CHECK (state IN ('en-file','tenue','utilisee','tombee','annulee')),
  held_until DATETIME, notified_at DATETIME)` + index `(film_id, state)`. Une seule réservation `en-file`/`tenue` par
  couple (contrôlé dans `reserve`, sous transaction).
- `export type ReservationState = 'en-file' | 'tenue' | 'utilisee' | 'tombee' | 'annulee'`
- `export class ReservationError extends Error { code: 'not-found' | 'unavailable' | 'own-rental' | 'already' | 'not-needed' | 'limit' }`
  (messages : table Textes ; `not-found` → `Film inconnu.`, `unavailable` → `Ce film n'est pas disponible`).
- `heldUntilText(utc: string): string` — même rendu que `formatUntil` de la borne (Europe/Paris, `27 novembre à 21:40`).
- `freeCopiesFor(filmId: number, userId: number | null): number` — stock − locations actives non expirées − tenues non
  échues d'autres comptes (la tenue de `userId` ne le prive pas), minimum 0.
- `advanceQueue(filmId: number): number[]` — dans `db.transaction` : passe les `tenue` échues à `tombee` ; tant
  qu'il reste un exemplaire libre pour personne (stock − locations − tenues > 0) et une `en-file`, donne-le à la plus
  ancienne (`created_at`, `id`) : `state='tenue'`, `held_until = now + 6 h`, `notified_at = now`, et
  `createNotice(user, { kind: 'reservation-prete', filmId, title: <titre>, body: avisTexte })` dans la même
  transaction. Rend les ids d'utilisateurs servis.
- `reserve(userId: number, filmId: number, isAdmin: boolean): { rank: number }` — appelle `advanceQueue` d'abord ;
  refus dans cet ordre : `not-found`, `unavailable` (film invisible), `own-rental`, `already`, `not-needed`
  (`freeCopiesFor(filmId, userId) > 0`), `limit` (≥ 3 en cours et pas admin) ; insère `en-file` ; `rank` = 1 + nombre
  d'`en-file` avant elle.
- `cancelReservation(userId: number, filmId: number): boolean` — `en-file`/`tenue` → `annulee`, puis `advanceQueue` ;
  `false` s'il n'y avait rien (idempotent).
- `markUsed(userId: number, filmId: number): void` — `tenue` (ou `en-file`) du couple → `utilisee`.
- `myReservationFor(filmId: number, userId: number | null): { state: 'en-file'; rank: number } | { state: 'tenue'; heldUntil: string } | null`
  (une `tenue` échue → `null`).
- `filmHolds(filmId: number, userId: number | null): { held_until: string; mine: boolean }[]` — tenues non échues.
- `export interface ReservationItem { filmId: number; tmdbId: number; title: string; posterUrl: string | null; state: 'en-file' | 'tenue'; rank: number | null; heldUntil: string | null }`
  et `listReservations(userId: number): ReservationItem[]` (tenues d'abord, puis par date) — `posterUrl` tel quel.
- [ ] Tests (noms) : `RÉSA: réserver un film dont tous les exemplaires sont loués → 1er` ; `RÉSA: refus dans l'ordre
  (inconnu, invisible, loué par soi, déjà, exemplaire libre, limite 3)` ; `RÉSA: un admin dépasse la limite` ;
  `RÉSA: retour → le 1er tient 6 h, avis reservation-prete créé avec avisTexte` ; `RÉSA: stock 1, deux en file, un
  seul servi` ; `RÉSA: tenue échue (held_until passé) → comptée tombée, le suivant servi avec 6 h pleines` ;
  `RÉSA: annulation du titulaire → le suivant servi` ; `RÉSA: compte supprimé → sa réservation disparaît, file
  avancée au prochain appel` ; `RÉSA: heldUntilText = formatUntil de la borne` (importer
  `src/components/kiosk/kiosk-logic.ts`) ; `RÉSA: freeCopiesFor ne retire pas sa propre tenue`.
- [ ] Échec → implémenter → vert, `tsc` → commit `feat(réservation): la file d'attente côté serveur`.

### Task 2: Location, retour, nettoyage, stock, routes

**Files:** Modify `lib/rentals.ts`, `lib/cleanup.ts`, `app/api/admin/films/[filmId]/aisle/route.ts` (après
`setFilmStock`), `src/api/index.ts` ; Create `app/api/reservations/[filmId]/route.ts` (POST réserver, DELETE annuler),
`app/api/me/reservations/route.ts` (GET) ; Test `tests/domain/reservations-rentals.test.mjs`.

**Interfaces — Consumes:** Task 1. **Produces:**
- `RentalStatus` (serveur et client `src/api/index.ts`) gagne `holds: { held_until: string; mine: boolean }[]` et
  `my_reservation: { state: 'en-file'; rank: number } | { state: 'tenue'; held_until: string } | null` ;
  `available_copies` = `freeCopiesFor(filmId, userId)` ; `is_rented` = `available_copies <= 0`.
- `rentFilm` : `advanceQueue(filmId)` avant le contrôle du stock ; le stock libre est `freeCopiesFor(filmId, userId)` ;
  s'il est nul alors qu'un exemplaire est tenu par un autre, `Error(refusLocation)` avec l'échéance la plus proche ;
  après l'insertion, `markUsed(userId, filmId)` dans la même transaction.
- `returnFilm` puis `cleanupExpiredRentals` : `advanceQueue` pour chaque film touché ; le nettoyage avance aussi les
  films ayant une `tenue` échue ou une `en-file` (requête distincte).
- Route du stock : `advanceQueue(filmId)` après tout changement de `stock`.
- Routes (session requise, 401 sinon) : `POST /api/reservations/[filmId]` → `{ rank }` ou `{ error, code }` (400 pour
  `ReservationError` sauf `not-found` 404) ; `DELETE` → `{ ok: true }` ; `GET /api/me/reservations` →
  `{ items: ReservationItem[] }`. `isAdmin` lu en base par la route, jamais dans le corps.
- Client : `reservations.reserve(filmId): Promise<{ rank: number }>`, `reservations.cancel(filmId)`,
  `reservations.list(): Promise<ReservationItem[]>` ; une erreur garde `code` et `message` du serveur.
- [ ] Tests : `RÉSA+LOC: un passant ne loue pas l'exemplaire d'une location expirée quand la file attend` ;
  `RÉSA+LOC: le titulaire loue → réservation utilisee, crédits débités` ; `RÉSA+LOC: un autre est refusé avec
  refusLocation` ; `RÉSA+LOC: returnFilm sert la file` ; `RÉSA+LOC: nettoyage → location expirée et tenue échue servent
  le suivant` ; `RÉSA+LOC: stock 1 → 2 sert la file ; 2 → 1 ne retire aucune tenue` ; `RÉSA+LOC: statut — holds,
  my_reservation, available_copies pour le titulaire et pour un autre` ; statiques : session sur les trois routes,
  `isAdmin` jamais lu dans le corps. Les tests existants de `rentals-unplayable` restent verts.
- [ ] Échec → implémenter → vert, `tsc` → commit `feat(réservation): location, retour et nettoyage servent la file`.

### Task 3: La fiche de la borne

**Files:** Modify `src/components/kiosk/kiosk-logic.ts` (`RentAction`, `rentAction`, `actionLabel`),
`src/components/kiosk/kiosk-copies.ts` (`copyLines`), `KioskAction.tsx`, `KioskDetail.tsx`, `KioskView.tsx`
(branchement : le détail porte `holds` et `myReservation`) ; Create `src/components/kiosk/kiosk-reservation-logic.ts`
(`RESERVATION_TEXTS`, `ordinal(n)`) ; Test `tests/domain/kiosk-reservation-logic.test.mjs`, `kiosk-copies.test.mjs`,
`kiosk-wiring.test.mjs`.

- `rentAction` gagne l'entrée `reservation: 'en-file' | 'tenue' | null` et deux issues : `'reserve'` (connecté,
  `copiesLeft <= 0`, pas de réservation) à la place de `'out-of-stock'`, et `'reserved'` (en file). Une `tenue` donne
  `'rent'` (ou `'insufficient'`) comme d'habitude. `actionLabel('reserve')` → `Réserver`, sans prix ;
  `actionLabel('reserved')` → `Annuler ma réservation`, sans prix. `'out-of-stock'` reste pour un visiteur non connecté
  impossible (il a `'login'`) : garder le cas, inutilisé par la borne.
- `copyLines` reçoit aussi `holds` : après les locations, une ligne par tenue (`ligneMoi` / `ligneAutre`), puis les
  disponibles ; `available` faux pour une tenue.
- Fiche : au-dessus des lignes d'exemplaires, une ligne d'état — `rang` (en file) ou `pourMoi` (tenue pour moi).
- Appui sur `Réserver` : `reservations.reserve` → message de la borne `okTitre` / `okTexte` (bouton « Fermer »), puis
  relecture du détail ; erreur → message avec le texte du serveur (`erreurLimite`…), ou `erreurAction` si la requête
  échoue. Appui sur `Annuler ma réservation` : confirmation `annulerTitre` / `annulerTexte` (`annulerOui` /
  `annulerNon`), puis `reservations.cancel` et relecture. Un seul appel à la fois (appui suivant ignoré, `aria-busy`).
  Non connecté : l'action reste `login` (connexion, puis l'état se relit).
- [ ] Tests : `rentAction` (reserve, reserved, tenue → rent, invité → login), `actionLabel` (2), `ordinal` (1er, 2e,
  11e), `copyLines` avec tenues (moi / autre / ordre), câblage (confirmation avant annulation, pas de `disabled`,
  relecture du détail après l'appel).
- [ ] Échec → implémenter → vert → **captures (412 × 915 et PC) de : « Réserver », rang après réservation, tenue pour
  moi avec LOUER, ligne « réservé · » vue par un autre, confirmation d'annulation — montrées à Rusmir** → commit
  `feat(borne): réserver un film loué depuis la fiche`.

### Task 4: « Mes réservations » dans Mon compte

**Files:** Create `src/components/kiosk/KioskReservations.tsx` (+ styles dans un nouveau
`KioskReservations.module.css`) ; Modify `KioskAccount.tsx` (section après « Mes commandes », avant « À voir plus
tard »), `KioskView.tsx` (branchement) ; Test `kiosk-reservation-logic.test.mjs`, `kiosk-wiring.test.mjs`.

- Lecture `reservations.list()` à l'ouverture de « Mon compte », section remontée par compte (`key` = id du compte).
  Ligne : affiche (`extractTmdbPath` + `KioskPoster`), titre, puis `rang` (en file) ou `compteTenue` (tenue, en orange) ;
  appui sur la ligne → fermer « Mon compte » et `openFilmById` ; bouton `compteAnnuler` (≥ 48 px) avec la même
  confirmation que la fiche, la ligne disparaît sur succès. Vide → `compteVide` ; panne → `erreurAction`.
- Produces : `reservationRow(item: ReservationItem): { text: string; held: boolean }`.
- [ ] Tests : `reservationRow` (en file 1er/3e, tenue), textes, câblage (ordre des sections, `key`, confirmation).
- [ ] Échec → implémenter → vert → commit `feat(borne): « Mes réservations » dans Mon compte`.

### Task 5: Bout en bout

**Files:** Create `tests/e2e/borne-reservations.e2e.cjs` (modèle `borne-liste.e2e.cjs`, comptes et `sql` de
`outils.cjs`).
- [ ] Film visible et lisible, stock mis à 1 par `sql` (restauré au ménage). Compte A loue (API). Compte B, dans la
  borne : fiche → `Réserver` → `okTitre` → la fiche dit `Vous êtes 1er dans la file` et `Annuler ma réservation`. Compte
  C : `Réserver` → `2e`. A rend le film (API). B arrive sur la borne → avis du film avec avisTexte → `Voir la fiche` →
  `Réservé pour vous jusqu'au …` + `Louer`. C : la ligne d'exemplaire dit `réservé · jusqu'au …`, son action reste
  `Annuler ma réservation` (2e → 1er en file). B annule depuis « Mon compte » (confirmation) → C est servi (état en base
  `tenue`). Ménage dans un `finally` (réservations, locations, avis, stock).
- [ ] Suite complète (9 connus), `tsc`, build propre, serveur 3004 relancé, e2e vert deux fois (et `borne-liste`,
  `borne-commandes`, `borne-avis` toujours verts).
- [ ] Commit `test(borne): bout en bout des réservations`. Captures par le contrôleur, montrées à Rusmir avant de
  pousser.
