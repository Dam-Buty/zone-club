# Borne — « À voir plus tard » (livraison 3) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Sur la fiche d'un film de la borne, un bouton range le film dans une liste personnelle « À voir plus tard »,
que le visiteur retrouve dans « Mon compte ».

**Architecture:** Une table `watchlist` (utilisateur, film, date) et un module `lib/watchlist.ts` ; trois routes sous
`/api/me/watchlist` ; côté borne, un hook `useWatchlist` tenu par `KioskView` (ensemble des films rangés, bascule) passé
à la fiche et à « Mon compte ».

**Tech Stack:** Next.js 16 App Router, React 19, better-sqlite3, `node --test`, e2e dans un vrai Chrome.

**Spec:** `docs/superpowers/specs/2026-11-30-borne-commandes-reservations-design.md` — § 6.

## Global Constraints

- Worktree `../video-club-webgpu-commandes`, branche `feat/borne-commandes-reservations`. Jamais `git add -A`. Ports :
  3004 (production, un serveur y tourne pour les essais de Rusmir) et 3005 ; jamais 3000–3003. Commits terminés par
  `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>` et
  `Claude-Session: https://claude.ai/code/session_01MRKuaMk34gPbPXnFZmX91f`.
- Spec § 6 : bouton sur la fiche, connexion requise ; section « À voir plus tard » de « Mon compte », la plus récente en
  haut ; un appui ouvre la fiche ; retrait depuis la fiche ou par un bouton de la liste ; un film loué puis rendu **reste**
  dans la liste ; un film retiré du catalogue (`is_available = 0`) y apparaît **grisé, « plus disponible »** ; unique
  par couple, **pas de limite de taille**.
- Aucun service extérieur ; affiches uniquement par notre proxy `/api/poster` (`extractTmdbPath` + `KioskPoster`).
- Ouvrir une fiche depuis la liste : `openFilmById` (`src/components/kiosk/useOpenFilmById.ts`) — jamais la fiche d'un
  autre film.
- Boutons ≥ 48 px, jamais d'attribut `disabled` (ignorer l'appui pendant l'action et l'afficher), textes copiés de ce
  plan, nouvelles classes dans un nouveau `src/components/kiosk/KioskWatchlist.module.css`.
- `KioskView.tsx` (> 1 000 lignes) : branchement seulement. Suite `node --test "tests/**/*.test.mjs"` : 9 échecs connus.

## Textes (mot pour mot)

| Clé | Texte |
|---|---|
| ranger | `À voir plus tard` |
| range | `Dans ma liste` |
| enCours | `…` (suffixe du libellé pendant l'appel : `À voir plus tard…` / `Dans ma liste…`) |
| titre | `À voir plus tard` |
| vide | `Votre liste est vide. Sur la fiche d'un film, « À voir plus tard » l'y range.` |
| plusDispo | `Plus disponible` |
| retirer | `Retirer` |
| erreurListe | `Votre liste ne se charge pas. Réessayez plus tard.` |
| erreurBascule | `La liste n'a pas pu être mise à jour. Réessayez dans un instant.` |

## Review Focus

1. **Double appui rapide sur le bouton de la fiche** : un seul appel à la fois, l'état final correspond au serveur (Task 2).
2. **Visiteur non connecté** : l'appui demande la connexion, puis range le film (Task 2).
3. **Film devenu invisible** : reste dans la liste, grisé, et son appui ne mène pas à une fiche fausse (Task 3).
4. **Deux appareils du même compte** : la liste vient du serveur, relue à chaque ouverture de « Mon compte » (Task 3).
5. **Ajouter un film inexistant ou celui d'un autre id** : 404, rien d'écrit (Task 1).

---

### Task 1: Le serveur

**Files:** Modify `lib/db.ts` ; Create `lib/watchlist.ts`, `app/api/me/watchlist/route.ts` (GET, POST),
`app/api/me/watchlist/[filmId]/route.ts` (DELETE) ; Modify `src/api/index.ts` ; Test
`tests/domain/watchlist.test.mjs` (base en mémoire, modèle `tests/domain/notices.test.mjs`).

**Interfaces — Produces:**
- table `watchlist (id PK, user_id → users ON DELETE CASCADE, film_id → films ON DELETE CASCADE, added_at DATETIME
  DEFAULT CURRENT_TIMESTAMP, UNIQUE(user_id, film_id))`, `CREATE TABLE IF NOT EXISTS` (pas de migration de données).
- `export interface WatchItem { filmId: number; tmdbId: number; title: string; posterUrl: string | null; releaseYear: number | null; available: boolean; addedAt: string }`
- `listWatch(userId): WatchItem[]` (plus récent d'abord, `posterUrl` = `films.poster_url` tel quel) ;
  `addWatch(userId, filmId): boolean` (faux si le film n'existe pas ; idempotent) ; `removeWatch(userId, filmId): boolean`.
- Routes (session requise, 401 sinon) : `GET /api/me/watchlist` → `{ items: WatchItem[] }` ; `POST { filmId }` → 200
  `{ ok: true }` ou 404 `{ error: 'Film inconnu.' }` (filmId entier > 0, sinon 400) ; `DELETE /api/me/watchlist/[filmId]`
  → `{ ok: true }` (idempotent).
- Client : `watchlist.list(): Promise<WatchItem[]>`, `watchlist.add(filmId)`, `watchlist.remove(filmId)`.
- [ ] Tests : `LISTE: ranger, relister (plus récent d'abord), retirer` ; `LISTE: un compte ne voit ni ne retire la liste
  d'un autre` ; `LISTE: ranger deux fois = une ligne` ; `LISTE: film inexistant → false` ; `LISTE: film rendu invisible
  → available false, toujours listé` ; `LISTE: film supprimé → disparaît` ; statiques : session sur les trois routes.
- [ ] Échec → implémenter → vert, `tsc` → commit `feat(liste): « à voir plus tard » côté serveur`.

### Task 2: Le bouton de la fiche

**Files:** Create `src/components/kiosk/useWatchlist.ts`, `src/components/kiosk/kiosk-watchlist-logic.ts`,
`src/components/kiosk/KioskWatchlist.module.css` ; Modify `KioskDetail.tsx` (une prop `watch` et le bouton),
`KioskView.tsx` (branchement) ; Test `tests/domain/kiosk-watchlist-logic.test.mjs`, `kiosk-wiring.test.mjs`.

**Interfaces — Produces:** `WATCH_TEXTS` (tableau ci-dessus) ; `useWatchlist({ isAuthenticated, userId })` →
`{ ids: Set<number>; loaded: boolean; failed: boolean; busyId: number | null; toggle(filmId: number): Promise<'added' | 'removed' | 'error'>; refresh(): Promise<void> }`
(lecture au premier besoin et à chaque changement de compte ; vidé à la déconnexion ; un seul appel à la fois par film) ;
`watchButtonLabel(inList: boolean, busy: boolean): string`.
- Le bouton est dans la fiche, dans le cadre du bas, **au-dessus du bloc « Exemplaires »**, sur toute la largeur, avec
  un petit marque-page dessiné (SVG, pas de glyphe de police). Non connecté → `requestAuth(() => toggle(film.id))`.
  Échec → message de la borne avec `erreurBascule`.
- [ ] Tests : libellés (4 cas), câblage (prop passée, `requestAuth` si non connecté, pas de `disabled`).
- [ ] Échec → implémenter → vert → commit `feat(borne): bouton « À voir plus tard » sur la fiche`.

### Task 3: La liste dans « Mon compte »

**Files:** Create `src/components/kiosk/KioskWatchlist.tsx` ; Modify `KioskAccount.tsx` (section après « Mes
commandes »), `KioskView.tsx` (branchement) ; Test `kiosk-watchlist-logic.test.mjs`, `kiosk-wiring.test.mjs`.

- Relecture du serveur à chaque ouverture de « Mon compte » (`refresh`). Une ligne : affiche, titre, année ; film
  disponible → appui = fermer « Mon compte » puis `openFilmById` ; film non disponible → ligne grisée avec `Plus disponible`,
  pas d'ouverture ; bouton `Retirer` à droite (≥ 48 px). Liste vide → `vide` ; panne → `erreurListe`.
- Produces : `watchRow(item: WatchItem): { opens: boolean; tag: string | null }`.
- [ ] Tests : `watchRow` (disponible / non) ; textes ; câblage.
- [ ] Échec → implémenter → vert → commit `feat(borne): « À voir plus tard » dans Mon compte`.

### Task 4: Bout en bout

**Files:** Create `tests/e2e/borne-liste.e2e.cjs`.
- [ ] Visiteur : fiche → `À voir plus tard` → le bouton dit `Dans ma liste` → « Mon compte » → la ligne est là → appui
  ouvre la bonne fiche → `Dans ma liste` → le film sort de la liste. Film rendu invisible par `sql` → ligne grisée
  `Plus disponible`, sans ouverture. Ménage dans un `finally`.
- [ ] Suite complète (9 connus), `tsc`, build propre, serveur 3004 relancé, e2e vert (et `borne-commandes`,
  `borne-avis` toujours verts).
- [ ] Commit `test(borne): bout en bout de « À voir plus tard »`. Captures par le contrôleur, montrées à Rusmir avant de
  pousser.
