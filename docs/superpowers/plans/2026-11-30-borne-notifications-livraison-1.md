# Borne — notifications (livraison 1) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Donner à la borne le socle des notifications : s'abonner sur l'appareil, des avis stockés côté serveur
(envoyés en Web Push et montrés une fois dans la borne), un clic de notification qui ouvre la fiche du film, et la
ligne « Notifications » de « Mon compte » avec un essai.

**Architecture:** Côté serveur, une table `notices` et un module `lib/notices.ts` dont la fonction `notify()` crée
l'avis puis l'envoie par `lib/push.ts` (déjà là). Côté client, un module `src/utils/push-client.ts` qui parle au
navigateur (permission, abonnement), un lien profond `/?film=<id>` lu au chargement comme `?castEnded=`, et un hook
`useArrivalNotices` qui montre les avis non vus après la proposition de retour. Les livraisons 2 et 4 n'auront plus
qu'à appeler `notify()`.

**Tech Stack:** Next.js 16 App Router, React 19, better-sqlite3, `web-push` (déjà en dépendance), service worker
`public/sw.js`, tests `node --test` (base en mémoire, comme `tests/domain/rentals-unplayable.test.mjs`), e2e dans un
vrai Chrome (`tests/e2e/outils.cjs`).

**Spec:** `docs/superpowers/specs/2026-11-30-borne-commandes-reservations-design.md` — §§ 4 et 10.1.

## Global Constraints

- Worktree `../video-club-webgpu-commandes`, branche `feat/borne-commandes-reservations`. Jamais `git add -A` :
  chemins explicites. Jamais le port 3000 ; serveurs de ce worktree : **3004** (production) et **3005** (dev) — 3001,
  3002 et 3003 sont pris.
- Commits terminés par :
  `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>` et
  `Claude-Session: https://claude.ai/code/session_01MRKuaMk34gPbPXnFZmX91f`.
- La borne ne demande **jamais** la permission de notifier à l'arrivée : seulement sur un geste (bouton « Activer »).
- Un avis est stocké côté serveur et marqué vu **dès qu'il s'affiche** ; il ne revient sur aucun appareil.
- Le clic d'une notification à `kind` ≠ `cast-fin` et `filmId` présent ouvre `/?film=<filmId>` ; l'existant
  (`data.action === 'castEnded'`, `/?castEnded=<id>`) ne change pas.
- Icône des notifications : `/icons/icon-192.png` (le fichier `/icon-192.png` n'existe pas).
- Clés : `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` (serveur), `NEXT_PUBLIC_VAPID_PUBLIC_KEY` (inscrite dans le code
  client **au build**). Sans elles : aucun envoi, aucune erreur, la ligne de « Mon compte » le dit. Jamais de valeur
  de clé dans un message, un journal ou un commit.
- Base de la suite `node --test "tests/**/*.test.mjs"` : 9 échecs connus (dont le budget de taille) ; aucun nouvel
  échec. `src/components/kiosk/KioskView.tsx` (1 127 lignes) et `src/store/index.ts` (1 238) ne reçoivent que le
  branchement (quelques lignes) : la logique va dans des fichiers neufs.
- Textes de la borne en français, phrases complètes, copiés tels quels depuis ce plan.

## Review Focus

1. **Visiteur non connecté ou déconnecté** : aucune requête d'avis, aucune erreur ; la déconnexion sans service
   worker ni abonnement se termine normalement (Task 4, Task 7).
2. **Lien `/?film=` vers un film absent du catalogue, ou un numéro invalide** : l'adresse est nettoyée, la borne
   s'ouvre sur le catalogue, rien ne casse (Task 5).
3. **Même compte sur deux appareils** : un avis vu sur l'un n'apparaît plus sur l'autre (Task 1, test de domaine).
4. **Clé publique absente du build** : la ligne affiche l'état « indisponible », le bouton « Activer » n'existe pas,
   aucun appel à `pushManager.subscribe` (Task 4, Task 6).
5. **Essai répété** : au plus un essai par minute et par compte, réponse 429 au-delà (Task 2).

---

### Task 0: Préparer le worktree

**Files:** aucun fichier suivi.

- [ ] **Step 1:** `cd ../video-club-webgpu-commandes && npm ci`.
- [ ] **Step 2:** Copier `.env` et `zone.db` depuis `../video-club-webgpu-borne/` (fichiers ignorés par git ; ne pas
  afficher `.env`).
- [ ] **Step 3:** Générer des clés VAPID **de développement** et les ajouter au `.env` du worktree sans les afficher :
  `npx web-push generate-vapid-keys --json` lu par un petit script node qui écrit `VAPID_PUBLIC_KEY`,
  `VAPID_PRIVATE_KEY`, `NEXT_PUBLIC_VAPID_PUBLIC_KEY` (même valeur que la publique) et
  `VAPID_SUBJECT=mailto:admin@lazone.at`. Vérifier seulement la présence (« rempli / vide ») des trois noms.
- [ ] **Step 4:** Mesurer la base : `node --test "tests/**/*.test.mjs" 2>&1 | tail -5` → noter le nombre d'échecs
  (attendu : 9).

### Task 1: Les avis côté serveur

**Files:**
- Modify: `lib/db.ts` (après le bloc `push_subscriptions`)
- Create: `lib/notices.ts`
- Modify: `lib/push.ts`
- Test: `tests/domain/notices.test.mjs`

**Interfaces:**
- Produces:
  - table `notices (id INTEGER PK, user_id INTEGER NOT NULL → users ON DELETE CASCADE, kind TEXT NOT NULL,
    film_id INTEGER NULL → films ON DELETE SET NULL, title TEXT NOT NULL, body TEXT NOT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP, seen_at DATETIME NULL)`, index `(user_id, seen_at)` ;
    création `CREATE TABLE IF NOT EXISTS` dans un `try` comme les tables voisines.
  - `export type NoticeKind = 'essai' | 'commande-dispo' | 'commande-refusee' | 'reservation-prete'`
  - `export interface Notice { id: number; kind: NoticeKind; filmId: number | null; title: string; body: string; createdAt: string }`
  - `createNotice(userId: number, n: { kind: NoticeKind; filmId: number | null; title: string; body: string }): Notice`
  - `listUnseenNotices(userId: number): Notice[]` — non vus, créés depuis moins de 30 jours, plus anciens d'abord.
  - `markNoticeSeen(userId: number, noticeId: number): boolean` — `false` si l'avis n'est pas à ce compte ou déjà vu.
  - `notify(userId: number, n: { kind: NoticeKind; filmId: number | null; title: string; body: string }): Promise<Notice>`
    — crée l'avis, puis `sendPushNotification(userId, { title: n.title, body: n.body, data: { kind, filmId, noticeId } })` ;
    un échec d'envoi ne fait pas échouer `notify`.
  - `lib/push.ts` : `removePushSubscription(userId: number, endpoint: string): boolean`.

- [ ] **Step 1: Écrire les tests** (`tests/domain/notices.test.mjs`, base `:memory:` et crochet de résolution copiés de
  `tests/domain/rentals-unplayable.test.mjs`, sans clés VAPID) :
  - `AVIS: créé, listé une fois, vu partout` — `createNotice(u, …)` puis `listUnseenNotices(u)` a 1 élément ;
    `markNoticeSeen(u, id) === true` ; `listUnseenNotices(u)` vide ; second `markNoticeSeen` → `false`.
  - `AVIS: un compte ne voit ni ne marque ceux d'un autre` — avis de A ; `listUnseenNotices(B)` vide ;
    `markNoticeSeen(B, idDeA) === false` ; toujours non vu pour A.
  - `AVIS: plus de 30 jours ne se montrent plus` — `created_at` forcé à `datetime('now','-31 days')` → absent.
  - `AVIS: notify sans clés VAPID crée l'avis et ne lève rien` — `await notify(u, { kind: 'essai', filmId: null, … })`
    → avis présent.
  - `PUSH: désabonnement limité au compte` — `savePushSubscription(A, s)` ; `removePushSubscription(B, s.endpoint)`
    → `false` ; `removePushSubscription(A, s.endpoint)` → `true` ; `getUserPushSubscriptions(A)` vide.
- [ ] **Step 2:** `node --test tests/domain/notices.test.mjs` → échec (module introuvable).
- [ ] **Step 3:** Écrire la table, `lib/notices.ts`, `removePushSubscription`.
- [ ] **Step 4:** Le test passe ; `npx tsc --noEmit -p .` sans nouvelle erreur.
- [ ] **Step 5:** Commit `feat(notifications): avis côté serveur (table notices, notify)` — `lib/db.ts lib/notices.ts lib/push.ts tests/domain/notices.test.mjs`.

### Task 2: Les routes

**Files:**
- Create: `app/api/me/notices/route.ts` (GET), `app/api/me/notices/[id]/seen/route.ts` (POST),
  `app/api/me/notices/test/route.ts` (POST)
- Modify: `app/api/push-subscribe/route.ts` (ajout DELETE)
- Modify: `src/api/index.ts` (client)
- Test: `tests/domain/notices-routes.test.mjs`

**Interfaces:**
- Consumes: Task 1.
- Produces (client, `src/api/index.ts`) :
  - `export interface ApiNotice { id: number; kind: string; filmId: number | null; title: string; body: string; createdAt: string }`
  - `me.getNotices(): Promise<{ notices: ApiNotice[] }>` · `me.markNoticeSeen(id: number): Promise<{ ok: boolean }>`
    · `me.sendTestNotice(): Promise<{ ok: boolean }>`
  - `pushSubscribe.unsubscribe(endpoint: string): Promise<{ ok: boolean }>`
- Règles : toutes exigent la session (401 sinon, motif de `app/api/push-subscribe/route.ts`) ; `seen` renvoie 404 si
  `markNoticeSeen` rend `false` ; `test` passe par `checkRateLimit(\`notice-test:${user.id}\`, 1, 60_000)` → 429 avec
  `{ error: 'Un essai par minute.' }`, puis `notify(user.id, { kind: 'essai', filmId: null, title: 'Zone Club',
  body: "Notification d'essai : tout fonctionne sur cet appareil." })` ; `DELETE /api/push-subscribe` lit
  `{ endpoint }` et appelle `removePushSubscription`.

- [ ] **Step 1: Tests statiques** (lecture des sources, style « audit as test ») :
  `ROUTES AVIS: chaque route vérifie la session`, `ROUTES AVIS: l'essai est limité à un par minute`
  (`checkRateLimit(` et `60_000` dans la route), `ROUTES AVIS: le désabonnement passe par removePushSubscription`,
  `ROUTES AVIS: le client expose getNotices, markNoticeSeen, sendTestNotice, unsubscribe`.
- [ ] **Step 2:** Échec ; **Step 3:** écrire les routes et le client ; **Step 4:** tests verts, `tsc` propre.
- [ ] **Step 5:** Commit `feat(notifications): routes des avis, essai, désabonnement`.

### Task 3: Le service worker

**Files:**
- Modify: `public/sw.js`
- Test: `tests/domain/sw-notifications.test.mjs`

**Interfaces:**
- Produces: dans `sw.js`, une fonction de premier niveau `function notificationTarget(data)` (texte autonome, sans
  dépendance) appelée par `notificationclick`.

- [ ] **Step 1: Tests** — le test lit `public/sw.js`, extrait le texte de `function notificationTarget(data) {…}`
  et l'évalue avec `new Function` :
  - `{ kind: 'essai', filmId: null }` → `'/'` ; `{ kind: 'commande-dispo', filmId: 42 }` → `'/?film=42'` ;
  - `{ filmId: 7, action: 'castEnded' }` → `'/?castEnded=7'` ; `{ kind: 'cast-fin', filmId: 7 }` → `'/?castEnded=7'` ;
  - `{}` et `undefined` → `'/'` ;
  - l'icône et le badge valent `'/icons/icon-192.png'`.
- [ ] **Step 2:** Échec ; **Step 3:** écrire `notificationTarget`, corriger icône et badge ; ne pas toucher à
  `VERSION` (aucun asset 3D ne change). **Step 4:** vert.
- [ ] **Step 5:** Commit `fix(sw): cible du clic par sorte de notification, icône existante`.

### Task 4: L'abonnement dans le navigateur

**Files:**
- Create: `src/utils/push-client.ts`
- Modify: `src/App.tsx` (un effet), `src/store/index.ts` (`logout`)
- Test: `tests/domain/push-client.test.mjs`

**Interfaces:**
- Consumes: Task 2 (`pushSubscribe.subscribe`, `pushSubscribe.unsubscribe`).
- Produces:
  - `export type PushState = 'indisponible' | 'non-pris-en-charge' | 'ecran-accueil' | 'refusees' | 'desactivees' | 'activees'`
  - `pushState(i: { hasKey: boolean; hasServiceWorker: boolean; hasPushManager: boolean; isIos: boolean; standalone: boolean; permission: 'default' | 'granted' | 'denied'; subscribed: boolean }): PushState`
    (fonction pure, ordre : pas de clé → `indisponible` ; iOS hors écran d'accueil → `ecran-accueil` ; ni service
    worker ni PushManager → `non-pris-en-charge` ; `denied` → `refusees` ; `granted` et abonné → `activees` ; sinon
    `desactivees`).
  - `readPushState(): Promise<PushState>` (lit le navigateur, appelle `pushState`).
  - `enablePush(): Promise<PushState>` — sur un geste : `Notification.requestPermission()`, `pushManager.subscribe({
    userVisibleOnly: true, applicationServerKey })`, `pushSubscribe.subscribe(...)`.
  - `disablePush(): Promise<PushState>` — `unsubscribe` serveur puis navigateur.
  - `resyncPush(): Promise<void>` — si permission `granted` et abonnement présent : le renvoie au serveur ; sinon rien.
  - `detachPushForLogout(): Promise<void>` — envoie `unsubscribe(endpoint)` au serveur s'il y a un abonnement ; ne lève
    jamais.
- Branchements : `App.tsx`, effet sur `authUser?.id` défini → `void resyncPush()` ; `store.logout` appelle
  `await detachPushForLogout()` **avant** `api.auth.logout()` (après `castLoggedOut()`).

- [ ] **Step 1: Tests** — `PUSH: états` (table de cas couvrant les six états et l'ordre ci-dessus, dont : clé absente
  sur iPhone hors écran d'accueil → `indisponible`) ; tests statiques : `PUSH: aucune demande de permission hors
  enablePush` (`requestPermission` n'apparaît que dans `enablePush` sur tout `src/`), `PUSH: la déconnexion désabonne
  avant la requête de déconnexion` (dans `store/index.ts`, `detachPushForLogout` précède `api.auth.logout`),
  `PUSH: réabonnement à chaque compte connecté` (effet de `App.tsx`).
- [ ] **Step 2:** Échec ; **Step 3:** écrire le module et les branchements ; retirer de `VHSPlayer.tsx` le
  `handleEnablePushNotifications` sans appelant (et son état `pushSubscribed` s'il n'a plus d'usage).
  **Step 4:** vert, `tsc` propre.
- [ ] **Step 5:** Commit `feat(notifications): abonnement du navigateur, réabonnement et désabonnement`.

### Task 5: Le lien profond `/?film=<id>`

**Files:**
- Modify: `src/utils/scene-at-load.ts`, `src/App.tsx`, `src/store/index.ts` (un champ), `src/components/kiosk/KioskView.tsx` (branchement)
- Test: `tests/domain/deep-link-film.test.mjs`

**Interfaces:**
- Produces:
  - `sceneAtLoad(i: { persisted; castEnded; film: boolean; wasDiscarded })` → `'kiosk'` quand `film` est vrai.
  - store : `kioskOpenFilmId: number | null`, `setKioskOpenFilmId(id: number | null)` (hors `partialize`).
  - `App.tsx` : effet calqué sur `?castEnded=` — lit `film`, nettoie l'adresse, `parseInt` ; valide → `setScene('kiosk')`
    puis `setKioskOpenFilmId(id)` ; invalide → rien de plus.
  - `KioskView` : quand `kioskOpenFilmId` est posé, le catalogue chargé et l'accueil passé : si le film est au
    catalogue (`film.id`), `setSelectedId(id)` puis `openDetail()` ; dans tous les cas `setKioskOpenFilmId(null)`.

- [ ] **Step 1: Tests** — `LIEN FILM: sceneAtLoad mène à la borne` ; tests statiques : l'adresse est nettoyée
  (`searchParams.delete('film')`), un numéro invalide ne pose rien, `KioskView` remet `kioskOpenFilmId` à `null`.
- [ ] **Step 2:** Échec ; **Step 3:** écrire ; **Step 4:** vert.
- [ ] **Step 5:** Commit `feat(borne): lien /?film=<id> qui ouvre la fiche`.

### Task 6: La ligne « Notifications » de « Mon compte »

**Files:**
- Modify: `src/components/kiosk/kiosk-account-logic.ts`, `src/components/kiosk/KioskAccount.tsx`
- Test: `tests/domain/kiosk-account-logic.test.mjs` (ajouts)

**Interfaces:**
- Consumes: Task 4 (`PushState`, `readPushState`, `enablePush`, `disablePush`), Task 2 (`me.sendTestNotice`).
- Produces: `notificationsLine(state: PushState): { text: string; action: 'activer' | 'desactiver' | null; test: boolean }`.

Textes exacts :

| État | `text` | `action` | `test` |
|---|---|---|---|
| `activees` | `Notifications : activées sur cet appareil.` | `desactiver` | oui |
| `desactivees` | `Notifications : désactivées. Activez-les pour être prévenu sur cet appareil quand un film commandé arrive ou quand un film réservé revient.` | `activer` | non |
| `refusees` | `Notifications : refusées par le navigateur. Pour les recevoir, autorisez-les pour ce site dans les réglages du navigateur.` | `null` | non |
| `ecran-accueil` | `Notifications : sur iPhone et iPad, il faut d'abord ajouter Zone Club à l'écran d'accueil (bouton Partager, puis « Sur l'écran d'accueil »).` | `null` | non |
| `non-pris-en-charge` | `Notifications : ce navigateur ne les reçoit pas.` | `null` | non |
| `indisponible` | `Notifications : pas encore disponibles sur Zone Club.` | `null` | non |

Boutons : `Activer`, `Désactiver`, `Envoyer un essai` ; après un essai réussi, la ligne dit en plus
`Essai envoyé : la notification arrive dans quelques secondes.` ; sur 429 : `Un essai par minute.`

- [ ] **Step 1: Tests** — `NOTIFICATIONS: une ligne par état` (les six lignes du tableau, mot pour mot).
- [ ] **Step 2:** Échec ; **Step 3:** écrire la fonction et la section (sous « Historique », titre
  `Notifications`, mêmes classes que les sections voisines, boutons aux tailles `KIOSK_MIN_PX`) ; l'état est relu à
  l'ouverture de « Mon compte » et après chaque bouton. **Step 4:** vert.
- [ ] **Step 5:** Commit `feat(borne): ligne Notifications de Mon compte, avec essai`.

### Task 7: L'avis à l'arrivée

**Files:**
- Create: `src/components/kiosk/useArrivalNotices.ts`
- Modify: `src/components/kiosk/useKioskReturn.ts` (`useReturnPrompt` rend `{ settled: boolean }`),
  `src/components/kiosk/KioskView.tsx` (branchement), `src/components/kiosk/kiosk-account-logic.ts`
- Test: `tests/domain/kiosk-account-logic.test.mjs` (ajouts), `tests/e2e/borne-avis.e2e.cjs`

**Interfaces:**
- Consumes: Task 2 (`me.getNotices`, `me.markNoticeSeen`), Task 5 (ouverture de fiche par `setSelectedId` + `openDetail`).
- Produces:
  - `noticeView(n: ApiNotice, filmInCatalogue: boolean): { title: string; body: string; primary: 'voir' | 'fermer'; secondary: boolean }`
    — `kind === 'essai'` → titre `Notification d'essai`, corps `Elle est bien arrivée. Cet avis ne s'affiche qu'une fois.`,
    `primary: 'fermer'`, pas de second bouton ; autres sortes → `n.title` / `n.body`, `primary: 'voir'` si `filmId`
    et film au catalogue (bouton `Voir la fiche`, second bouton `Plus tard`), sinon `fermer`.
  - `useArrivalNotices({ active, onNotice, onOpenFilm, films })` — `active` = repos de la borne **et**
    `settled` de `useReturnPrompt` **et** aucun avis ouvert ; lit `me.getNotices()` une fois par ouverture de la
    borne ; montre le premier, appelle `me.markNoticeSeen(id)` **à l'affichage**, montre le suivant quand le
    visiteur ferme celui-ci ; non connecté → aucune requête.

- [ ] **Step 1: Tests de domaine** — `AVIS BORNE: essai`, `AVIS BORNE: film au catalogue → Voir la fiche / Plus tard`,
  `AVIS BORNE: film absent → Fermer`.
- [ ] **Step 2: Test e2e** `tests/e2e/borne-avis.e2e.cjs` (serveur de production du worktree sur 3004,
  `E2E_URL=http://localhost:3004/`) : visiteur connecté ; `fetch('/api/me/notices/test', { method: 'POST' })` → 200 ;
  `entre(page)` → l'avis `Notification d'essai` est visible ; `Fermer` ; `entre(page)` à nouveau → aucun avis ;
  `page.goto('/?film=<id d'un film du catalogue>')` → la fiche de ce film est ouverte et l'adresse ne contient plus
  `film=` ; `page.erreurs` vide.
- [ ] **Step 3:** Échecs ; **Step 4:** écrire ; **Step 5:** tests de domaine verts, build de production
  (`RADARR_API_KEY=factice npm run build`), serveur sur 3004, e2e vert.
- [ ] **Step 6:** Commit `feat(borne): avis à l'arrivée, une fois par événement`.

### Task 8: Vérification d'ensemble

- [ ] **Step 1:** Suite complète : même nombre d'échecs que la base de la Task 0, aucun nouveau.
- [ ] **Step 2:** `npx tsc --noEmit -p .` propre ; `npm run lint` sans nouvelle erreur sur les fichiers touchés.
- [ ] **Step 3:** Sur le Pixel 9a (adb reverse vers le port 3004, captures par CDP, **pas** `adb screencap`) :
  « Mon compte » → « Activer » → permission accordée → « Envoyer un essai » → la notification arrive, son appui
  ouvre la borne ; à la visite suivante l'avis s'affiche une fois. Captures des écrans à montrer à Rusmir.
- [ ] **Step 4:** Ne pas pousser avant que Rusmir ait vu les captures ; rappeler que les clés VAPID de production
  (dont `NEXT_PUBLIC_VAPID_PUBLIC_KEY` au **build**) sont à vérifier avec la personne qui déploie.
