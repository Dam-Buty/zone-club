# Borne — « À voir plus tard » (livraison 3) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Sur la vignette d'un film de la borne (parcours et fiche), la ligne « MA LISTE ☆ » de l'ardoise range le film dans une liste personnelle « À voir plus tard »,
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
| titre | `À voir plus tard` |
| vide | `Votre liste est vide. Touchez « MA LISTE » sur un film pour l'y ranger.` |
| plusDispo | `Plus disponible` |
| retirer | `Retirer` |
| erreurListe | `Votre liste ne se charge pas. Réessayez plus tard.` |
| erreurBascule | `La liste n'a pas pu être mise à jour. Réessayez dans un instant.` |

## Review Focus

1. **Double appui rapide sur « MA LISTE »** : un seul appel à la fois, l'état final correspond au serveur (Task 2).
2. **Visiteur non connecté** : l'appui sur « MA LISTE » demande la connexion, puis range le film (Task 2).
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

### Task 2: « MA LISTE ☆ » dans l'ardoise de la vignette (parcours et fiche)

**Décision de Rusmir du 30/11, après quatre maquettes :** une ligne dans le style des étiquettes de l'ardoise
(« ANNÉE », « DURÉE », « RAYON », « VERSION »), placée **entre la valeur de « VERSION » (« VF · VO ») et l'étiquette
« TITRE »**, le texte **puis** l'étoile : `MA LISTE ☆`. L'étoile est **10 % plus grande** que la hauteur du texte de
l'étiquette. Film pas dans la liste : texte gris des étiquettes, étoile en contour ; film dans la liste : **seule l'étoile**
est orange (couleur des valeurs de l'ardoise) et pleine, le texte reste gris (Rusmir, 01/12). La vignette (`KioskSlate`, `src/components/kiosk/KioskBrowse.tsx`)
est commune au parcours et à la fiche : la ligne apparaît dans les deux. Rendus validés :
`scratchpad/commandes/rendu-A1-entre-version-titre-{vide,plein}.png` et `rendu-A1-zone-de-toucher.png`.

**Zone de toucher :** au moins 48 px de haut, centrée sur la ligne, débordant sur le vide autour sans rien recouvrir de
cliquable, et **s'arrêtant à 8 px au moins avant la jaquette** (dont l'appui ouvre la fiche) — *révisé le 01/12 par
Rusmir : l'étoile s'éloigne de 10 px du texte et, sur téléphone, l'étoile et sa zone de toucher (2,5cqw au-delà de
l'étoile) débordent sur la jaquette* ; l'appui arrête la
propagation : il n'ouvre jamais la fiche. Si l'espace entre « VF · VO » et « TITRE » est trop étroit sur une taille
d'écran (petit téléphone, tablette, PC), la mise en page de l'ardoise lui fait la place nécessaire (pas de chevauchement).

**Files:** Create `src/components/kiosk/useWatchlist.ts`, `src/components/kiosk/kiosk-watchlist-logic.ts`,
`src/components/kiosk/KioskWatchStar.tsx`, `src/components/kiosk/KioskWatchlist.module.css` ; Modify
`KioskBrowse.tsx` (`KioskSlate` reçoit une prop optionnelle `watch?: ReactNode` rendue entre la `dl` et la zone du
titre), le parcours et `KioskDetail.tsx` (passer l'élément), `KioskView.tsx` (branchement) ; Test
`tests/domain/kiosk-watchlist-logic.test.mjs`, `kiosk-wiring.test.mjs`.

**Interfaces — Produces:** `WATCH_TEXTS` ; `useWatchlist({ isAuthenticated, userId })` →
`{ ids: Set<number>; loaded: boolean; failed: boolean; busyId: number | null; toggle(filmId: number): Promise<'added' | 'removed' | 'error'>; refresh(): Promise<void> }`
(lecture au premier besoin et à chaque changement de compte ; vidée à la déconnexion ; un seul appel à la fois par film) ;
`watchLabel(inList: boolean): string` → `Ajouter à ma liste « À voir plus tard »` / `Retirer de ma liste « À voir plus tard »`
(nom accessible ; le texte visible reste `MA LISTE`).
- Pendant l'appel, l'étoile pulse doucement (`aria-busy`), l'appui suivant est ignoré. Non connecté →
  `requestAuth(() => toggle(film.id))`. Échec → message de la borne avec `erreurBascule`.
- [ ] Tests : `watchLabel` (2 cas), câblage (élément passé à `KioskSlate` sur le parcours ET la fiche, texte avant
  l'étoile, `requestAuth` si non connecté, propagation arrêtée, pas de `disabled`).
- [ ] Échec → implémenter → vert → **captures sur téléphone 412 × 915, petit téléphone 360 × 640 et PC, montrées à
  Rusmir** → commit `feat(borne): « MA LISTE » dans l'ardoise de la vignette`.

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
- [ ] Visiteur : parcours → « MA LISTE » (la fiche ne s'ouvre pas) → étoile pleine → « Mon compte » → la ligne est là → appui
  ouvre la bonne fiche → « MA LISTE » de la fiche en orange → un appui la vide → le film sort de la liste. Film rendu invisible par `sql` → ligne grisée
  `Plus disponible`, sans ouverture. Ménage dans un `finally`.
- [ ] Suite complète (9 connus), `tsc`, build propre, serveur 3004 relancé, e2e vert (et `borne-commandes`,
  `borne-avis` toujours verts).
- [ ] Commit `test(borne): bout en bout de « À voir plus tard »`. Captures par le contrôleur, montrées à Rusmir avant de
  pousser.
