# Télécommande rétro du Cast — plan d'implémentation

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Pendant un Cast, le téléphone devient une télécommande de magnétoscope des années 90 photoréaliste, plein écran, avec VF/VO, sous-titres, retour au début, défilement, son coupé, taille des sous-titres, relief selon l'inclinaison et mode nuit.

**Architecture:** La télécommande est rendue dans Blender (`tools/telecommande/`) : images « relevée » et « enfoncée » par couche de lumière (Light Groups de Cycles), paire de nuit, et un fichier de suivi qui place chaque touche. La page pose des zones d'appui sur l'image, dessine l'afficheur et les voyants en DOM, et mélange les couches dans un petit canevas WebGL selon l'inclinaison. Côté Cast, la machine pure (`castReduce`) gagne le changement de version, le défilement par sauts, le retour au début et le son coupé ; le service les exécute avec le récepteur standard.

**Tech Stack:** Next.js 16, React 19, Zustand 5, SDK Google Cast (émetteur web, récepteur standard), WebGL nu, Blender 5.3 (Cycles, Metal) piloté par le MCP officiel, skills `blender-*` (EL4CTEO 2.0.0), tests `node --test`.

**Spec:** `docs/superpowers/specs/2026-12-15-telecommande-retro-design.md` (approuvée le 15/12/2026, commit `6bc4ab7`) — à lire en entier, avec ses deux maquettes. Elle reprend sans les changer le § 4.3 c, le § 7.2, le § 7.3 et le § 10 de `docs/superpowers/specs/2026-11-19-versions-et-erreurs-de-lecture-design.md` (changement de version sur la télé, défilement par sauts et ses mesures du 21/11, taille des sous-titres).

## Global Constraints

- Worktree `~/projetsperso/video-club-webgpu-commandes`, branche `feat/telecommande-retro`. **Commits locaux seulement, jamais `git push`, jamais `git add -A`** (fichiers ajoutés un par un) ; jamais commités : `.env`, `zone.db`, `next-env.d.ts`, `*.blend1`, ni le bloc `nextjs-agent-rules` que `next dev` ajoute à la fin d'`AGENTS.md` (`git checkout -- AGENTS.md next-env.d.ts` avant chaque commit ; seule la tâche 14 commite `AGENTS.md`, avec nos lignes seulement). Message par `git commit -F <fichier>`, terminé par les deux lignes d'attribution de la session.
- Ports **3004 et 3005** seulement (jamais 3000 ni 3001 ; 3002 et 3003 sont au worktree de la borne).
- **Jamais de récepteur Chromecast maison.** Changer de piste audio = recharger l'autre fichier ; défiler = une suite de sauts. **Jamais l'adresse de diffusion d'une location dans une trace ou un journal.**
- **Aucun attribut `disabled`** ; une touche qui ne peut rien faire le dit sur l'afficheur. **Zones d'appui d'au moins 48 px CSS.**
- Textes de l'afficheur en majuscules, **espace insécable avant « ? », « ! », « : »**.
- Toute décision vit dans de la **logique pure testée par `node --test`** (modules sans import de valeur, ou imports relatifs avec l'extension `.ts`, chargés tels quels par Node).
- Fichiers de code ≤ 1 000 lignes. **`VHSPlayer.tsx` ne grossit pas** (1 640 lignes à `6bc4ab7`). `src/cast/cast-service.ts` passe sous 1 000 lignes à la tâche 1 et y reste.
- **3D : uniquement dans Blender ouvert, piloté par le MCP**, page du manuel lue avant toute opération inconnue, chaque pose vérifiée à l'image ; **images clés montrées à Rusmir avant tout rendu long**. Skills à charger : `blender-core`, puis `blender-hardsurface-modeling`, `blender-pbr-materials`, `blender-lighting-lookdev`, `blender-rendering`, `blender-compositing`, `blender-camera-framing`, `blender-asset-qa` selon l'étape.
- Toute capture qui diffère d'un visuel validé est **annoncée provisoire**. Le téléphone se juge sur le Pixel 9a : **jamais `adb screencap`** (captures de l'onglet par CDP), `svc power stayon false` en fin de séance. **Le réglage « Retour tactile » du Pixel reste à zéro : ne jamais demander à Rusmir de le changer** ; la vibration se vérifie par `dumpsys vibrator_manager`.
- Sur cette machine `grep`, `rg` et `sed` par motif sont refusés dans le shell : outil Read, ou Python.
- Base des tests à `6bc4ab7` : **1 248 tests, 1 239 OK, 9 échecs préexistants** (budget de taille des fichiers, 6 tests d'intégration de `http-headers`, `P-01`, île SF). Aucun nouvel échec ; ces 9 ne sont pas à corriger ici.
- Valeurs : course **40 ms** (`REMOTE_TRAVEL_MS`), clac `navigator.vibrate(10)` au fond de course ; confirmation **3 000 ms** ; défilement ×2 puis ×4, `CAST_SCAN_END_MARGIN_S = 10`, `CAST_SCAN_MIN_STEP_S = 0.1`, `CAST_SCAN_MIN_INTERVAL_MS = 100` (mesures du 21/11) ; lissage de l'inclinaison **300 ms**, pose fixe **40°** ; fondu jour ↔ nuit **900 ms** ; Paris **48,8566 N, 2,3522 E**, heure `Europe/Paris`.
- Textes exacts de l'afficheur : « DÉJÀ SUR LA TV » ; « TÉLÉPHONE ? RAPPUYER » (« ORDINATEUR ? RAPPUYER », « TABLETTE ? RAPPUYER ») ; « RETOUR À LA BORNE ? RAPPUYER », « RETOUR AU VIDÉOCLUB ? RAPPUYER » ; « PAS DE {VF|VO|ST FR|ST EN} POUR CE FILM » ; « ST NORMAL », « ST GRAND », « ST TRÈS GRAND » ; « CHARGEMENT DE LA {VF|VO}… » ; « ▶ PLAY », « ❚❚ PAUSE », « FF x2 », « FF x4 », « REW x2 », « REW x4 » ; « VOL 60 », « MUTE » ; versions « VF », « VOSTFR », « VO », « VO · ST EN », « VF · ST FR », « VF · ST EN ».

## Review Focus

1. **Double appui sur VF ou VO pendant que la télé recharge** → un seul chargement, jamais le sélecteur d'appareils → test « demande répétée pendant le changement » (tâche 2).
2. **Accusé tardif d'un défilement arrêté** (◀◀ ▶▶ ▶ en rafale) → une seule chaîne de sauts → test « accusé périmé ignoré » (tâche 3).
3. **Le doigt glisse hors de la touche avant 40 ms** (défilement de la page, geste) → rien n'est envoyé, aucune vibration → test « appui abandonné » (tâche 9).
4. **Confirmation entamée puis la télécommande disparaît** (liaison perdue, fin du film) ou le second appui arrive après 3 s → rien n'est envoyé, une nouvelle demande est posée → test « confirmation périmée » (tâche 9).
5. **Inclinaison absente, refusée ou illisible** (PC, autorisation refusée, `beta` nul ou `NaN`) → lumière fixe à 40°, jamais un poids `NaN` → test « angles illisibles » (tâche 12).

## Ordre et parcage

- **Partie A — le Cast, sans image ni appareil** (tâches 1 à 6). Écart assumé avec le § 11 de la spec : la logique du Cast est faite d'abord, parce qu'elle ne touche pas l'écran ; la télécommande branchée aura ainsi toutes ses touches. Ce que Rusmir voit suit l'ordre du § 11.
- **Partie B — les images, dans Blender** (tâches 7 et 8). **Exécutée par le contrôleur lui-même, jamais par un sous-agent** (règle de la 3D). La tâche 7 se termine par un **ARRÊT** : images clés montrées à Rusmir, rien ne se rend ni ne se branche avant son accord.
- **Partie C — la page** (tâches 9 à 13). Après l'accord de la tâche 7 pour les tâches 10 à 13 ; la tâche 9 (logique pure) peut passer avant.
- **Partie D — l'appareil** (tâche 14) : Pixel 9a et vidéoprojecteur « Téléviseur Pièce à vivre », avec Rusmir.

---

## Partie A — le Cast, sans image ni appareil

### Task 1: Découper le service du Cast

**Files:**
- Create: `src/cast/cast-tv.ts`
- Modify: `src/cast/cast-service.ts` (`buildLoadRequest` l. 692-719, `sendCommand` l. 821-849, le corps de `setCastSubtitle` l. 195-219 en partent)
- Test: `tests/domain/cast-service-wiring.test.mjs`

**Interfaces — Produces :**
- `interface TvTarget { media: CafMedia | null; session: CafCastSession | null; chromeCast: CafChromeCast | null }` ; `interface TvAck { done(): void; failed(): void }`.
- `buildLoadRequest(chromeCast: CafChromeCast, data: CastLoadData): CafLoadRequest` (déplacée telle quelle).
- `sendTvCommand(t: TvTarget, command: CastCommand, position: number, paused: boolean, duration: number, ack: TvAck): void` (le `switch` de `sendCommand`, sans état de module).
- `editTvTracks(t: TvTarget, request: { trackIds: number[] | null; fontScale: number | null }, ack: TvAck): void` (la tâche 5 s'en sert pour le style).
- `cast-tv.ts` n'a aucun état de module ; `commandAck`, `requestStatus` et l'état restent dans le service.

- [ ] **Step 1: Test statique (rouge)** dans `cast-service-wiring.test.mjs` : `cast-service.ts` fait moins de 900 lignes ; `cast-tv.ts` exporte `sendTvCommand`, `editTvTracks`, `buildLoadRequest` et ne déclare aucun `let` au niveau du module.
- [ ] **Step 2:** déplacer, sans changer aucun comportement. `node --test tests/domain/cast-service.test.mjs tests/domain/cast-service-wiring.test.mjs` : tout vert, **aucun cas existant modifié**.
- [ ] **Step 3:** `npx tsc --noEmit` ; `npm run test:phase` → 9 échecs préexistants.
- [ ] **Step 4: Commit** `refactor(cast): les ordres à la télé sortent du service (cast-tv.ts)`

### Task 2: La machine — changer de version sur la télé

**Files:**
- Modify: `src/cast/cast-machine.ts`, `src/cast/cast-labels.ts`
- Test: `tests/domain/cast-machine.test.mjs`, `tests/domain/cast-labels.test.mjs`

**Interfaces — Produces :**
- `CastNotice` gagne `'version_failed'` ; `CastState.notice` gagne `detail?: { failed: string; kept: string }`.
- `CastState.swap: { fallback: CastMediaRequest | null; labels: { asked: string; kept: string } } | null` (null hors d'un changement de version ; `initialCastState.swap = null`).
- Événement `{ type: 'REQUEST_VERSION'; filmId: number; media: CastMediaRequest; fallback: CastMediaRequest; labels: { asked: string; kept: string } }`.
- `castNoticeView(code, deviceName, detail?)` : pour `version_failed`, « La {failed} ne se lance pas sur {télé}. Le film continue en {kept}. », sans « Réessayer ».

Règles (spec du 19/11, § 4.3 c ; spec du 15/12, § 6.5) :
- `REQUEST_VERSION` en `remote`, même film, sans commande en vol → `loading`, `swap` posé, `LOAD_MEDIA` + délai de chargement ; ni `OPEN_PICKER`, ni `SERVER_CLOSE`. Ignoré ailleurs, pour un autre film, et pendant un changement en cours.
- Premier statut de lecture du film → `remote`, `swap` null ; l'effet serveur est `SERVER_REPORT` (la séance serveur reste la même).
- `LOAD_FAILED` ou délai dépassé avec un repli → reste en `loading`, `LOAD_MEDIA` du repli, `swap.fallback = null`, message `version_failed` avec ses noms ; au statut de lecture suivant, `remote` **garde** ce message (aujourd'hui `enterRemote` efface le message du film).
- Second échec → comme aujourd'hui `load_failed` en `loading` : repos, message, film oublié, et en plus `SERVER_CLOSE` (non fini, position connue) et reprise locale en pause. Un seul repli, jamais de boucle.
- `USER_STOP` et `USER_TO_PHONE` pendant un changement (`loading` avec `swap`) → comme en `remote` (`leaveTv`), délai de chargement levé.

- [ ] **Step 1: Tests (rouges)** : une règle par test ; « demande répétée pendant le changement » → un seul `LOAD_MEDIA` ; invariant sur tous les chemins existants : `swap` est null hors de `loading` ; `castNoticeView('version_failed', 'Salon', { failed: 'VO', kept: 'VF' })`.
- [ ] **Step 2:** rouge, écrire, vert ; `npx tsc --noEmit`.
- [ ] **Step 3: Commit** `feat(cast): changer de version sur la télé, un seul repli sur l'ancienne`

### Task 3: La machine — défilement, retour au début, son coupé

**Files:**
- Create: `src/cast/cast-scan.ts`
- Modify: `src/cast/cast-machine.ts`, `src/cast/cast-labels.ts`, `src/cast/cast-wire.ts` (`mediaStatusEvent(media, volume, muted = false)` ; la tâche 4 passe la vraie valeur), `src/store/slices/cast.ts` et `src/components/player/CastPanels.tsx` (retrait de `seekBy`)
- Test: `tests/domain/cast-scan.test.mjs` (nouveau), `tests/domain/cast-machine.test.mjs`, `tests/domain/cast-labels.test.mjs`, `tests/domain/cast-wire.test.mjs`

**Interfaces — Produces :**
- `cast-scan.ts` : `CAST_SCAN_END_MARGIN_S = 10`, `CAST_SCAN_MIN_STEP_S = 0.1`, `CAST_SCAN_MIN_INTERVAL_MS = 100` ; `nextScan(scan: CastScan | null, direction: 1 | -1): { direction: 1 | -1; speed: 2 | 4 } | null` (même sens : ×2 → ×4 → arrêt ; autre sens : ×2 dans ce sens) ; `scanStepSeconds(speed: 2 | 4, elapsedMs: number): number` (= vitesse × max(écoulé, 0,1 s)).
- `CastState.scan: CastScan | null`, `type CastScan = { id: number; direction: 1 | -1; speed: 2 | 4; lastAt: number }` ; `CastState.muted: boolean` (lu sur la télé).
- Événements `{ type: 'SCAN'; direction: 1 | -1; at: number }`, `{ type: 'SCAN_STEP_DONE'; id: number; at: number }`, `{ type: 'SCAN_STEP_FAILED'; id: number }` ; `MEDIA_STATUS` gagne `muted: boolean`.
- Effet `{ type: 'SCAN_SEEK'; id: number; position: number; resume: 'pause' | 'play' }`.
- `CastCommand = { kind: 'toggle' } | { kind: 'volume'; level: number } | { kind: 'restart' } | { kind: 'mute'; on: boolean }` — **`seekBy` disparaît**.
- `castScanLabel(scan): string | null` → « FF x2 », « FF x4 », « REW x2 », « REW x4 ».

Règles (spec du 19/11, § 7.2 et mesures du 21/11) : `SCAN` en `remote` suit `nextScan` ; chaque nouveau défilement prend un `id` neuf et part par un `SCAN_SEEK` en `pause`. `SCAN_STEP_DONE` du bon `id` → saut suivant de `scanStepSeconds` (la `position` de l'état avance). En arrière, arrivé à 0 → dernier saut à 0 en `pause`, `scan` null, `paused` vrai. En avant, arrivé à `duration − 10` (durée connue) → saut à cette position en `play`, `scan` null ; durée inconnue → pas de butée. Arrêt par le cycle, par `COMMAND toggle` pendant un défilement, ou par `PAGE_HIDDEN` → `SCAN_SEEK` à la position courante en `play`, `scan` null, puis `SERVER_REPORT`. `SCAN_STEP_FAILED` → `scan` null, `REQUEST_STATUS`. Pendant un défilement : `POSITION` ignoré, `TICK` sans `SERVER_REPORT`, `COMMAND volume` accepté, `busy` jamais posé par un saut ; `SCAN` et `COMMAND toggle` agissent même si `busy`. `COMMAND restart` et `mute` suivent la règle commune (une commande à la fois).

- [ ] **Step 1: Tests (rouges)** : cycle des deux touches ; saut pour 0,5 s à ×4 (2 s) et pour 0 s (0,4 s, plancher) ; butée au début ; butée à 10 s de la fin ; durée inconnue ; **« accusé périmé ignoré »** (un `SCAN_STEP_DONE` d'un ancien `id` ne produit aucun effet) ; toggle pendant le défilement ; `PAGE_HIDDEN` ; échec d'un saut ; aucun `SERVER_REPORT` pendant, un à la fin ; invariant : `scan` null hors de `remote` (liaison perdue, fin, arrêt, « Sur ce téléphone », location disparue, changement de version) ; `muted` recopié du statut ; `mediaStatusEvent` porte `muted` ; `castScanLabel`.
- [ ] **Step 2:** rouge, écrire, vert. Retirer aussi `castSeekBy` de la tranche et les boutons « −15s » / « +15s » de `RemotePanel` (l'ancienne télécommande vit jusqu'à la tâche 11 ; les sauts de 15 s ont été refusés par Rusmir le 20/11, § 2 de la spec), et adapter leurs gardes statiques dans `cast-panels.test.mjs`. La machine lit `muted` par `e.muted === true` (les statuts des tests existants ne le portent pas). `npx tsc --noEmit`.
- [ ] **Step 3: Commit** `feat(cast): défilement par sauts, retour au début et son coupé dans la machine du Cast`

### Task 4: Le service — exécuter le défilement, le retour au début et le son coupé

**Files:**
- Modify: `src/cast/cast-tv.ts`, `src/cast/cast-service.ts`, `src/cast/cast-sdk.ts`, `tests/helpers/fake-cast-sdk.mjs`
- Test: `tests/domain/cast-service.test.mjs`

**Interfaces:**
- Consumes: tâche 3.
- `cast-sdk.ts` : `CafCastSession` gagne `setMute(isMute: boolean): Promise<unknown>` et `isMute(): boolean | null` (documentés dans `cast.framework.CastSession`, lus le 15/12/2026) ; `CafSeekRequest.resumeState` et `chromeCast.media.ResumeState { PLAYBACK_START, PLAYBACK_PAUSE }`.
- `SCAN_SEEK` → `media.seek` (`currentTime`, `resumeState`), accusé → `SCAN_STEP_DONE { id, at: Date.now() }`, refus ou silence au-delà de `CAST_ACK_TIMEOUT_MS` → `SCAN_STEP_FAILED`. Deux sauts jamais espacés de moins de `CAST_SCAN_MIN_INTERVAL_MS`.
- `restart` → `SeekRequest` à 0 en `PLAYBACK_PAUSE` ; `mute` → `session.setMute(on)` ; `MEDIA_STATUS.muted` ← `session.isMute()` (faux si inconnu).

- [ ] **Step 1: Tests (rouges)** devant le faux SDK : le second `seek` ne part qu'après l'accusé du premier et porte `PLAYBACK_PAUSE`, puis `PLAYBACK_START` à l'arrêt ; deux accusés immédiats → second saut retardé à 100 ms ; silence → `SCAN_STEP_FAILED` ; restart → `seek` à 0 en pause ; mute → `setMute(true)` puis statut `muted` ; aucune adresse dans la trace (`__castTrace`).
- [ ] **Step 2:** rouge, écrire, vert ; `npx tsc --noEmit` ; `cast-service.ts` reste sous 900 lignes.
- [ ] **Step 3: Commit** `feat(cast): le service défile par sauts, revient au début, coupe le son`

### Task 5: La taille des sous-titres sur la télé

**Files:**
- Modify: `src/cast/cast-machine.ts` (`CastMediaRequest.subtitleScale: number`), `src/cast/cast-wire.ts` (`CastLoadData.textTrackStyle: { fontScale: number }`), `src/cast/cast-tv.ts` (`buildLoadRequest` pose `MediaInfo.textTrackStyle`), `src/cast/cast-service.ts`, `src/cast/cast-sdk.ts` (`media.TextTrackStyle`, second paramètre de `EditTracksInfoRequest`), `src/cast/cast-labels.ts`, `src/store/slices/cast.ts`, `src/store/index.ts` (`partialize`), `tests/helpers/fake-cast-sdk.mjs`
- Test: `tests/domain/cast-wire.test.mjs`, `tests/domain/cast-labels.test.mjs`, `tests/domain/cast-service.test.mjs`, `tests/domain/cast-store.test.mjs`

**Interfaces — Produces :**
- `type CastSubtitleSize = 'normal' | 'grand' | 'tres-grand'` ; `castSubtitleScale(size): number` (1, 1,5, 2 ; à ajuster à la tâche 14) ; `castSubtitleSizeLcd(size)` → « ST NORMAL », « ST GRAND », « ST TRÈS GRAND » ; `nextSubtitleSize(size)` (normale → grande → très grande → normale).
- Magasin : `castSubtitleSize: CastSubtitleSize` (**persisté**), `setCastSubtitleSize(size): Promise<boolean>` ; chaque chargement (Cast lancé, changement de version) porte l'échelle retenue.
- Service : `setCastSubtitleScale(scale: number): Promise<boolean>` par `editTvTracks` (`new EditTracksInfoRequest(pistes actives, style)`, `style.fontScale` — documenté dans `chrome.cast.media.EditTracksInfoRequest` et `TextTrackStyle`, lus le 15/12/2026).

- [ ] **Step 1: Tests (rouges)** : `loadRequestData` porte l'échelle ; libellés et cycle ; faux SDK : la demande d'édition porte les pistes actives **et** le style ; statique : `partialize` contient `castSubtitleSize`.
- [ ] **Step 2:** rouge, écrire, vert ; `npx tsc --noEmit`.
- [ ] **Step 3: Commit** `feat(cast): taille des sous-titres sur la télé, retenue sur l'appareil`

### Task 6: La tranche — les gestes de la télécommande

**Files:**
- Create: `src/cast/remote-keys.ts`
- Modify: `src/store/slices/cast.ts`
- Test: `tests/domain/remote-keys.test.mjs` (nouveau), `tests/domain/cast-store.test.mjs`

**Interfaces — Produces :**
- `remote-keys.ts` (pur) : `versionForKey(key: 'vf' | 'vo', offer: VersionOffer, current: VersionChoice): { kind: 'same' } | { kind: 'missing'; lcd: string } | { kind: 'play'; version: VersionChoice }` — **VF = VF sans sous-titres ; VO = VOSTFR si le film a des sous-titres français, sinon VO sans sous-titres** ; la langue déjà jouée → `same`. `subtitleForKey(key: 'fr' | 'en', offer, current)` : allume, ou coupe si déjà active ; absente → `missing` (« PAS DE ST FR POUR CE FILM »). `versionLcd(v: VersionChoice): string` (« VF », « VOSTFR », « VO », « VO · ST EN »…).
- Tranche : `castVersion(filmId: number, next: VersionChoice): void` — `chooseFilmVersion` d'abord ; même piste audio → `castSubtitle` (sans coupure), en cas d'échec le choix revient à l'ancien ; autre piste → `REQUEST_VERSION` avec `media.startAt = cast.position` (**la même seconde**), `fallback` = la version en cours à la même position, `labels` = `versionLcd`. Sur `version_failed`, le choix du film revient à la version gardée. `castScan(direction: 1 | -1)`, `castRestart()`, `castMute()` (inverse `cast.muted`). La version jouée sur la télé se lit par `resolvedVersion(versionDecisionFor(s, filmId))` : aucun nouvel état.

- [ ] **Step 1: Tests (rouges)** : les tables de `versionForKey` / `subtitleForKey` sur les quatre offres de la prod (VF+VO+FR+EN, VO seule avec FR, VO sans FR avec EN, VF seule) ; magasin : `castVersion` même piste → `castSubtitle`, pas de `REQUEST_VERSION` ; autre piste → un `REQUEST_VERSION` dont `startAt` vaut `cast.position` ; échec → choix du film restauré.
- [ ] **Step 2:** rouge, écrire, vert ; `npx tsc --noEmit` ; `npm run test:phase` (9 échecs préexistants).
- [ ] **Step 3: Commit** `feat(cast): les gestes de la télécommande dans la tranche (version, défilement, début, son)`

---

## Partie B — les images, dans Blender (contrôleur seul)

### Task 7: Le modèle et les images clés — ARRÊT pour Rusmir

**Files:**
- Create: `tools/telecommande/README.md`, `tools/telecommande/geometrie.json`, `tools/telecommande/scene.py`, `tools/telecommande/.gitignore` (`travail/`)

**Interfaces — Produces :** `geometrie.json` : cotes du boîtier et cases des touches (en mm), d'après la maquette v12 (`docs/superpowers/specs/2026-12-15-telecommande-retro/maquette-disposition.webp`), identifiants **`tv, telephone, retour, vf, vo, mute, st-fr, st-en, taille-st, rew, back, ff, stop, play, vol-plus, vol-moins, light`**, voyants `tv, telephone, vf, vo, mute, st-fr, st-en`, diode, fenêtre de l'afficheur, zone utile. `scene.py` : la scène reconstruite d'une commande, par parties (boîtier, touches, inscriptions, afficheur, aluminium, lumières par Light Group, caméra orthographique de face).

- [ ] **Step 1:** Blender ouvert, extension MCP connectée ; charger `blender-core` puis les skills de modélisation et de matériaux ; lire dans le manuel fourni avec le MCP : `render/layers/passes.rst` (Light Groups), les pages Principled BSDF et Emission, la caméra orthographique.
- [ ] **Step 2:** modéliser pièce par pièce dans la scène ouverte, en lançant les parties de `scene.py` par le MCP ; **capture du viewport après chaque pièce**, comparée à la photo de référence (`~/Downloads/il_fullxfull.6050089143_bjak.webp`, jamais commitée) et à la maquette v12. Touches peu arrondies, à 90 % de leur case ; RETOUR rouge ; touches grises du magnétoscope, noires des réglages ; plaque d'aluminium brossé en bandeau ; marque remplacée par « ZONE CLUB ».
- [ ] **Step 3:** l'état « enfoncé » : course allongée de 20 % par rapport à la maquette, touche rentrée dans le boîtier (le bord du trou mange sa base, plus d'ombre portée, face un peu plus sombre).
- [ ] **Step 4:** lumières en Light Groups : ambiance + trois lumières « télé » (rasante haut-gauche, rasante haut-droite, de face) ; nuit : encres émissives vert doux (inscriptions seulement), ■ de STOP et RETOUR rouge atténué, boîtier à peine éclairé, touches du magnétoscope un peu moins sombres que les noires (maquette `maquette-nuit.webp`).
- [ ] **Step 5: Images clés** (rendus courts, faible échantillonnage) : télécommande entière relevée, puis enfoncée ; gros plan d'une touche relevée / enfoncée ; la nuit ; le jour téléphone à plat et téléphone redressé. Les déposer dans `tools/telecommande/travail/cles/`.
- [ ] **Step 6: Sur le Pixel** : `typeof DeviceOrientationEvent.requestPermission` et réception d'un `deviceorientation` sans geste, par CDP sur un onglet du site (port 3004 par `adb reverse`) ; noter le résultat dans la spec (§ 8 bis).
- [ ] **Step 7: ARRÊT — montrer les images clés à Rusmir** (SendUserFile) et attendre son accord. Ses corrections se refont ici ; rien ne se rend en définitif ni ne se branche avant son « ok » sur les images.
- [ ] **Step 8: Commit** `feat(telecommande): modèle Blender et géométrie de la télécommande` (pas de `.blend` : `scene.py` est la source).

### Task 8: Le rendu définitif et le fichier de suivi

**Files:**
- Create: `tools/telecommande/rendu.py`, `tools/telecommande/sorties.py`, `tools/telecommande/fabrique.sh`, `public/telecommande/*` (images, `suivi.json`)
- Test: `tests/architecture/telecommande-images.test.mjs` (nouveau)

**Interfaces — Produces :** `public/telecommande/suivi.json`, lu par la page :
```json
{ "version": 1, "taille": [1080, 0], "zoneUtile": { "haut": 0, "bas": 0 },
  "touches": { "<id>": { "x": 0, "y": 0, "l": 0, "h": 0 } },
  "voyants": { "<id>": { "x": 0, "y": 0, "r": 0 } }, "diode": { "x": 0, "y": 0, "r": 0 },
  "afficheur": { "x": 0, "y": 0, "l": 0, "h": 0 },
  "couches": ["ambiance", "haut-gauche", "haut-droite", "face"],
  "images": { "jour": { "<couche>": { "releve": "", "enfonce": "" } }, "fixe": { "releve": "", "enfonce": "" },
              "nuit": { "releve": "", "enfonce": "" },
              "telephone": { "<telephone|ordinateur|tablette>": { "<couche|nuit|fixe>": { "releve": "", "enfonce": "" } } } } }
```
Pixels de l'image, origine en haut à gauche. `fixe` : les couches pré-mélangées à la pose de 40° (repli sans WebGL, tâche 10). Les variantes de la touche TÉLÉPHONE ne couvrent que le rectangle de cette touche.

- [ ] **Step 1:** `rendu.py` rend la scène validée en tâche de fond (Cycles, Metal) : une passe par Light Group, relevée et enfoncée ; la paire de nuit ; les variantes de TÉLÉPHONE. Largeur 1 080 px (§ 9 de la spec), marge en haut et en bas pour le recadrage.
- [ ] **Step 2:** `sorties.py` : couches en WebP, `fixe` composé en lumière linéaire, `suivi.json` projeté par la caméra de la scène (aucune position inventée par la page) ; mesurer le poids de chaque fichier et le total par mode, le noter dans le README.
- [ ] **Step 3: Test (rouge puis vert)** : chaque image nommée par `suivi.json` existe ; les 17 touches et 7 voyants sont présents ; tout rectangle tient dans l'image ; la diode est dans la zone utile.
- [ ] **Step 4:** montrer à Rusmir le rendu définitif jour, nuit et une touche enfoncée, avec les poids.
- [ ] **Step 5: Commit** `feat(telecommande): rendu définitif et fichier de suivi`

---

## Partie C — la page

### Task 9: La logique de la télécommande (pure)

**Files:**
- Create: `src/components/player/remote/remote-logic.ts`
- Test: `tests/domain/remote-logic.test.mjs` (nouveau)

**Interfaces — Produces :**
- `REMOTE_TRAVEL_MS = 40`, `REMOTE_CONFIRM_MS = 3000`, `REMOTE_MESSAGE_MS = 1500`, `REMOTE_VOLUME_STEP = 0.05`, `REMOTE_REPEAT_DELAY_MS = 400`, `REMOTE_REPEAT_EVERY_MS = 120`.
- Voyants : `lampsOn(i: { version: VersionChoice | null; muted: boolean }): Set<'tv' | 'vf' | 'vo' | 'mute' | 'st-fr' | 'st-en'>` — TV toujours allumé, TÉLÉPHONE jamais ; VF ou VO selon la piste jouée ; ST FR ou ST EN selon les sous-titres ; MUTE tant que le son est coupé.
- `type RemoteKey` = les 17 identifiants de la tâche 7.
- Appui : `pressReduce(p: PressState, e: { type: 'down' | 'bottom' | 'up' | 'leave'; key: RemoteKey }): { state: PressState; fire: boolean; click: boolean }` — `down` enfonce ; `bottom` (40 ms après, minuteur du composant) donne `fire` et `click` ; `up` ou `leave` avant `bottom` : ni l'un ni l'autre.
- Confirmation : `confirmReduce(c: { key: 'telephone' | 'retour'; at: number } | null, e: { key: RemoteKey; at: number } | { type: 'reset' }): { state; act: 'ask' | 'confirm' | 'pass' }` — premier appui → `ask` ; même touche avant 3 s (< 3 000 ms) → `confirm` ; **touche à confirmer (`telephone`, `retour`) dont la demande est échue (≥ 3 000 ms), absente, ou autre que la sienne → `ask` (nouvelle demande), jamais `pass`** ; touche sans confirmation pendant une demande → `pass` (elle agit normalement, la demande tombe) ; `reset` quand la télécommande disparaît. Le composant n'exécute TÉLÉPHONE ou RETOUR que sur `confirm` (correction du 15/12, journal du chantier).
- Attente de la télé (§ 6.4 et 6.5 de la spec) : `whileBusy(key: RemoteKey, cast: { busy: boolean; scan: unknown | null; swapping: boolean }): 'act' | 'queue' | 'blink'` — `stop`, `telephone`, `retour`, `tv`, `light` → `act` ; `vol-plus`, `vol-moins` → `queue` ; pendant un changement de version (`swapping`) les touches du film → `blink` ; pendant un défilement `play`, `back`, `ff` → `act` ; le reste, occupé → `blink`.
- Afficheur : `lcdText(s: string): string` (majuscules, espace insécable avant « ? », « ! », « : ») ; `lcdLines(i: { deviceName: string | null; title: string; position: number; duration: number; paused: boolean; scan: CastScan | null; version: VersionChoice | null; volume: number; muted: boolean; message: string | null }): { top: [string, string]; time: string; total: string; bottom: [string, string, string] }` — un message remplace la ligne 3.
- `confirmLcd(key, ctx: { here: 'telephone' | 'ordinateur' | 'tablette'; from: 'kiosk' | 'store' }): string` ; `hereVariant(label: string)` (depuis `readHereLabel()`).
- Écran : `fitRemote(img: { w: number; h: number; zoneTop: number; zoneBottom: number }, screen: { w: number; h: number }): { scale: number; cropTop: number; cropBottom: number; letterbox: boolean }` — largeur de l'écran ; rogner d'abord le bas (aluminium), puis le haut au-dessus de la zone utile, jamais la diode ; sinon réduire pour tenir en hauteur, centré (§ 9.1).

- [ ] **Step 1: Tests (rouges)** : table de `lampsOn` ; **« appui abandonné »** (`down` puis `leave` à 20 ms : ni `fire` ni `click`) ; appui complet ; **« confirmation périmée »** (second appui à 3 001 ms → `pass` ; `reset` puis second appui → `ask`) ; autre touche pendant une demande → `pass` ; table de `whileBusy` ; `lcdText('RETOUR ? RAPPUYER')` contient `' ?'` ; `lcdLines` en lecture, en pause, en défilement, son coupé, message ; `fitRemote` à 360 × 780, 393 × 852, 412 × 915 et 1440 × 900 (paysage) : zone utile toujours entière, diode jamais rognée.
- [ ] **Step 2:** rouge, écrire, vert.
- [ ] **Step 3: Commit** `feat(telecommande): logique pure de l'appui, des confirmations et de l'afficheur`

### Task 10: Le composant de la télécommande (lumière fixe)

**Files:**
- Create: `src/components/player/remote/RetroRemote.tsx`, `RetroRemote.module.css`, `remote-haptics.ts`, `useRemoteKeys.ts`
- Test: `tests/domain/retro-remote.test.mjs` (nouveau, statique)

**Interfaces:**
- Consumes: tâches 6, 8, 9.
- Produces: `<RetroRemote filmId title onBack />` (mêmes props que `RemotePanel`, sans `subtitles`) ; `remotePressClick(): void` dans `remote-haptics.ts` — **seul** appel à `navigator.vibrate` (10 ms), gardé (`try`, absence de l'API) : le jour où la Web Haptics API arrive, on ne change qu'elle.

Rendu : image `fixe` relevée ; touche enfoncée = même rectangle de l'image `fixe` enfoncée, en fondu sur 40 ms ; zones d'appui = `<button>` transparents posés d'après `suivi.json` et `fitRemote`, agrandis à 48 px si besoin, `aria-label` de la touche ; afficheur et voyants en DOM sur leurs rectangles (police d'afficheur sous licence libre qui a les capitales accentuées, servie depuis `public/fonts/`) ; diode : s'allume au fond de course (sauf LIGHT), double clignotement pour `blink`. Touches qui répètent : VOL ▲ ▼ (`REMOTE_REPEAT_*`), le volume s'accumule par `volumeDragged` / `volumeSettle` existants ; ▲ avec le son coupé → `castMute()`. ⏮ REW : `castRestart()` et le compteur défile jusqu'à 0:00:00 sur l'afficheur. TV → « DÉJÀ SUR LA TV » ; TAILLE ST → `setCastSubtitleSize(nextSubtitleSize(…))` et « ST GRAND » ; VF, VO, ST FR, ST EN → `versionForKey` / `subtitleForKey` puis `castVersion`, ou le message « PAS DE … POUR CE FILM » ; chaque message reste `REMOTE_MESSAGE_MS` (plus long s'il défile). Le titre trop long défile sur la ligne 1. Hauteur de l'écran en `dvh`. Les images sont préchargées dès que le Cast démarre (`choosing`, `connecting`).

- [ ] **Step 1: Tests statiques (rouges)** : pas de `disabled` ; `navigator.vibrate` n'apparaît que dans `remote-haptics.ts` ; les positions viennent de `suivi.json` (aucun nombre de pixel en dur dans le composant) ; chaque touche a un `aria-label` ; l'afficheur a `aria-live="polite"`.
- [ ] **Step 2:** rouge, écrire, vert ; `npx tsc --noEmit`.
- [ ] **Step 3: Captures** (serveur de dev sur 3004, Playwright ; `__store.setState({ cast: … })` pour poser une télécommande en `remote` sans télé) à 360 × 780, 393 × 852, 412 × 915 et 1440 × 900 : relevée, une touche enfoncée, une confirmation, un message. **Annoncées provisoires.**
- [ ] **Step 4: Commit** `feat(telecommande): la télécommande photographiée, ses touches et son afficheur`

### Task 11: Brancher la télécommande dans le lecteur

**Files:**
- Modify: `src/components/player/CastPanels.tsx` (`RemotePanel` et `VolumeRow` remplacés par `RetroRemote` ; prop `subtitles` retirée), `src/components/player/VHSPlayer.tsx` (retirer `castSubtitleRow`, `subtitleToTv`, `TV_SUBTITLE_ERROR` et l'état `remoteError` qui ne sert qu'à eux ; clavier de la télécommande)
- Test: `tests/domain/cast-panels.test.mjs`, `tests/domain/cast-player.test.mjs`

Règles : `CastPanels` montre `RetroRemote` en `remote`, **et en `loading` quand `cast.swap` existe** (afficheur « CHARGEMENT DE LA VO… », § 6.5) ; `WaitingPanel` et `LostPanel` inchangés ; `useLockScreenControls` inchangé. Clavier pendant la télécommande : Échap et E referment, Espace = PLAY/PAUSE, T = ST FR puis ST EN puis coupé (par `subtitleForKey`), **← = BACK, → = FF, M = MUTE**. Le `castBackLabel(playerFrom)` donne la destination de RETOUR à la confirmation.

- [ ] **Step 1: Tests statiques (rouges)** : `CastPanels.tsx` ne contient plus `STFR`, `castingBarFill`, `−15s`, contient `RetroRemote` et `cast.swap` ; `VHSPlayer.tsx` ne contient plus `castSubtitleRow` ni `TV_SUBTITLE_ERROR` et compte moins de 1 640 lignes ; les quatre touches clavier y sont branchées sur la tranche.
- [ ] **Step 2:** rouge, écrire, vert ; `npx tsc --noEmit` ; `npm run test:phase` (9 échecs préexistants).
- [ ] **Step 3: Sur le Pixel** (build de production sur 3004, `adb reverse`, film lancé sur le vidéoprojecteur) : PLAY/PAUSE, volume, STOP, TÉLÉPHONE et RETOUR avec confirmation, ST FR / ST EN, TV ; vibration lue dans `dumpsys vibrator_manager` (une par appui, au fond de course ; « ignorée » attendu sur ce Pixel) ; captures de l'onglet par CDP, **annoncées provisoires**, montrées à Rusmir.
- [ ] **Step 4: Commit** `feat(telecommande): la télécommande rétro remplace l'ancienne pendant le Cast`

### Task 12: La lumière du jour selon l'inclinaison

**Files:**
- Create: `src/components/player/remote/remote-light.ts`, `RemoteCanvas.tsx`, `useTiltLight.ts`
- Modify: `RetroRemote.tsx`
- Test: `tests/domain/remote-light.test.mjs` (nouveau)

**Interfaces — Produces :**
- `REST_POSE = { beta: 40, gamma: 0 }`, `TILT_SMOOTH_MS = 300`.
- `lightWeights(pose: { beta: number; gamma: number }): Record<'ambiance' | 'haut-gauche' | 'haut-droite' | 'face', number>` — téléphone presque à plat (beta → 0) : rasantes fortes, face faible ; redressé (beta → 90) : face forte ; gamma décale entre gauche et droite ; poids bornés à [0, 1], ambiance jamais nulle ; angles illisibles → ceux de `REST_POSE`.
- `smoothPose(prev, next, dtMs): pose` (lissage exponentiel de constante `TILT_SMOOTH_MS`).
- `useTiltLight({ enabled }): pose` — `DeviceOrientationEvent.requestPermission()` s'il existe, au premier appui sur une touche ; écoute `deviceorientation` ; `REST_POSE` sans gyroscope, sur refus, avec `prefers-reduced-motion`, page cachée (écoute levée).
- `RemoteCanvas` : canevas WebGL nu (comme `ExteriorScene.ts`, sans R3F), couches en sRGB → linéaire, somme pondérée, rectangles enfoncés lus dans les images « enfoncée », linéaire → sRGB ; ne redessine que si la pose ou une touche a changé ; sans WebGL ou sur perte du contexte → le rendu DOM de la tâche 10.

- [ ] **Step 1: Tests (rouges)** : poids à plat, redressé, penché à gauche et à droite ; l'ambiance ne tombe jamais à 0 ; **« angles illisibles »** (`null`, `NaN`, hors bornes → mêmes poids que `REST_POSE`, aucun `NaN`) ; lissage (à 300 ms, environ 63 % du chemin).
- [ ] **Step 2:** rouge, écrire, vert ; `npx tsc --noEmit`.
- [ ] **Step 3: Sur le Pixel** : l'ombre suit l'inclinaison sans trembler ni saccader, ne remonte jamais vers le haut ; images par seconde du canevas mesurées par CDP pendant un mouvement et au repos (aucun redessin au repos) ; captures à plat et redressé, **annoncées provisoires**.
- [ ] **Step 4: Commit** `feat(telecommande): le relief des touches suit l'inclinaison du téléphone`

### Task 13: Le mode nuit et la touche LIGHT

**Files:**
- Create: `src/components/player/remote/night-mode.ts`
- Modify: `RetroRemote.tsx`, `RetroRemote.module.css`
- Test: `tests/domain/night-mode.test.mjs` (nouveau)

**Interfaces — Produces :**
- `sunTimes(day: Date, place = PARIS): { sunrise: Date; sunset: Date }` (formule astronomique courante, NOAA ou équivalente) ; `PARIS = { lat: 48.8566, lon: 2.3522 }`.
- `nightAt(now: Date, manual: { night: boolean; until: number } | null): { night: boolean; manual: … | null }` — sans choix à la main : nuit entre le coucher et le lever ; avec un choix encore valable : le choix ; un choix échu (`until` dépassé) tombe.
- `manualUntil(now: Date): number` — le prochain coucher ou lever du soleil après `now`.
- Stockage local `telecommande-lumiere` (`{ night, until }`), lu et écrit sous `try` : illisible → aucun choix.

Rendu : LIGHT inverse jour ↔ nuit (enfoncement et clac comme les autres touches, diode éteinte) ; fondu de 900 ms entre le canevas du jour et la paire de nuit ; la nuit, pas de relief ; l'afficheur prend son rétroéclairage vert atténué.

- [ ] **Step 1: Tests (rouges)** : `sunTimes` à Paris pour quatre dates (solstices et équinoxes 2026), comparé à une table publique relevée par le constructeur (IMCCE ou timeanddate.com), **source et valeurs citées en commentaire**, tolérance ±2 min ; changement d'heure (29/03 et 25/10/2026) ; `nightAt` avant, pendant, après ; choix à la main tenu jusqu'au prochain coucher ou lever, puis automatique ; stockage illisible.
- [ ] **Step 2:** rouge, écrire, vert ; `npx tsc --noEmit`.
- [ ] **Step 3: Sur le Pixel** : heure de l'appareil avancée après le coucher → mode nuit ; LIGHT inverse, puis l'automatique reprend ; dans une pièce sombre, rien n'éblouit ; capture **annoncée provisoire**.
- [ ] **Step 4: Commit** `feat(telecommande): mode nuit au coucher du soleil et touche LIGHT`

---

### Task 13b: STOP en arrêt de magnétoscope (décision de Rusmir du 15/12, après l'essai sur la vraie télé)

**Files:**
- Modify: `src/cast/cast-machine.ts`, `src/cast/cast-service.ts` (ou `cast-tv.ts`), `src/store/slices/cast.ts`, `src/components/player/remote/remote-logic.ts`, `useRemoteKeys.ts`
- Test: `tests/domain/cast-machine*.test.mjs`, `tests/domain/remote-logic.test.mjs` (ou les fichiers existants équivalents)

Spec § 5, ligne ■ STOP. **STOP** : la télé arrête le film (média déchargé, écran d'accueil du récepteur), la séance Cast
RESTE ouverte, la télécommande reste à l'écran (phase `remote`, média arrêté), l'afficheur dit « ■ STOP » et garde la
position au compteur ; **PLAY** relance le même film, même version, à la position gardée (chargement comme un
changement de version, afficheur « CHARGEMENT… ») ; **⏮ REW** à l'arrêt ramène la position gardée à 0:00:00 (PLAY
repart du début) ; **VF / VO / ST** à l'arrêt changent le choix retenu pour le prochain PLAY sans rien charger ; BACK, FF,
MUTE, VOL, TAILLE ST à l'arrêt : diode qui clignote ou effet sur la seule séance (volume), jamais un chargement ;
**TÉLÉPHONE** à l'arrêt reprend sur le téléphone à la position gardée ; **RETOUR** ferme le lecteur, la séance reste ;
la fin de location et la liaison perdue se comportent comme aujourd'hui. Le serveur garde la position (la location
n'est pas notée vue). L'ancien « Arrêter » (`castStop` → `leaveTv(…, false)`) n'est plus appelé par la télécommande.

- [ ] **Step 1: Tests (rouges)** dans la machine pure : STOP en `remote` → média arrêté, séance gardée, position gardée,
  aucun `resume` vers le téléphone ; PLAY à l'arrêt → un seul chargement à la position gardée (double PLAY → un seul) ;
  REW à l'arrêt → position 0 sans chargement ; VF/VO à l'arrêt → choix retenu, rien chargé ; TÉLÉPHONE à l'arrêt →
  reprise locale à la position gardée ; fin de location à l'arrêt → comme aujourd'hui.
- [ ] **Step 2:** rouge, écrire, vert ; `npx tsc --noEmit` ; `npm run test:phase`.
- [ ] **Step 3: Sur le Pixel et la vraie télé** (avec Rusmir) : STOP, puis PLAY reprend à la même seconde ; REW puis PLAY
  repart du début.
- [ ] **Step 4: Commit** `feat(telecommande): STOP arrête la télé comme un magnétoscope, PLAY reprend`

---

### Task 13c: La confirmation en grand sur l'afficheur (décision de Rusmir du 15/12, après l'essai sur le Pixel)

**Files:**
- Modify: `src/components/player/remote/remote-logic.ts` (`confirmLcd`, `lcdLines` ou une forme d'afficheur « message plein »), `RetroRemote.tsx`, `RetroRemote.module.css`
- Test: les tests de `remote-logic` et `retro-remote` existants

Spec § 7 (nouvelle forme). Au premier appui sur RETOUR ou TÉLÉPHONE, l'afficheur EFFACE ses trois lignes (titre,
compteur, état, volume) et montre sur toute sa largeur, en grand (au moins la taille du compteur pour la question), deux
lignes : RETOUR → « SORTIR ? » / « RÉAPPUYER SUR RETOUR » ; TÉLÉPHONE → « SUR LE TÉLÉPHONE ? » / « RÉAPPUYER SUR
TÉLÉPHONE » (ORDINATEUR : « SUR L'ORDINATEUR ? » / « RÉAPPUYER SUR ORDINATEUR » ; TABLETTE : « SUR LA TABLETTE ? » /
« RÉAPPUYER SUR TABLETTE »), espace insécable avant « ? ». Le reste du contrat de confirmation ne change pas (second appui
sur la même touche dans le délai, autre touche = annule et agit, délai écoulé = annule, `confirm` seul exécute). Les
anciens textes « … ? RAPPUYER » disparaissent. Le message tient dans l'afficheur à toutes les tailles d'écran
(360 × 780 à 1 440 × 900), sans défiler.

- [ ] **Step 1: Tests (rouges)** : les textes exacts ci-dessus pour les trois appareils et RETOUR ; pendant la question,
  aucune des trois lignes ordinaires n'est rendue ; après annulation ou délai, l'afficheur revient à son contenu.
- [ ] **Step 2:** rouge, écrire, vert ; `npx tsc --noEmit` ; `npm run test:phase`.
- [ ] **Step 3: Captures** (provisoires) aux quatre tailles, montrées à Rusmir.
- [ ] **Step 4: Commit** `feat(telecommande): la question de confirmation en grand sur l'afficheur`

### Task 13d: Le relief la nuit aussi, éclairé par la télé (décision de Rusmir du 15/12 au soir, après l'essai)

**Files:**
- Modify: `src/components/player/remote/remote-light.ts`, `RemoteCanvas.tsx`, `useTiltLight.ts`, `night-mode.ts` (ou là où vit la règle « pas de relief la nuit »), `RetroRemote.tsx`
- Test: `tests/domain/remote-light.test.mjs`, `tests/domain/night-mode.test.mjs`, `tests/domain/retro-remote.test.mjs`

Spec § 8 bis (« Relief la nuit aussi »). Le suivi porte désormais `images.nuitCouches.<couche>.<état>` et
`images.telephone.<variante>.nuitCouches.<couche>.<état>` (les quatre couches de la nuit, mêmes noms que le jour) ;
`images.nuit.<état>` reste l'image FIXE de la nuit, mélangée à la pose de repos (repli DOM inchangé).

- La nuit, le canevas mélange les quatre couches de nuit avec **les mêmes poids** `lightWeights(pose)` que le jour ;
  l'écoute de l'inclinaison reste active la nuit ; la règle « pas de relief la nuit » disparaît.
- Mêmes règles de démarrage que le jour : le canevas et ses couches ne démarrent qu'à la première mesure valable ;
  sans mesure, avec `prefers-reduced-motion`, sur refus ou perte du contexte → l'image fixe (`fixe` le jour, `nuit` la
  nuit) en DOM.
- Passage jour ↔ nuit (900 ms, instantané sous `prefers-reduced-motion`) : sans saut, à la pose courante. Mémoire :
  un seul jeu de couches chargé hors fondu ; les deux pendant le fondu au plus ; l'ancien jeu libéré ensuite.
- Touche enfoncée la nuit : couches `nuitCouches.*.enfonce` sur `repeint` ; TÉLÉPHONE : variante de nuit.
- Au repos (aucune mesure qui change), 0 dessin, la nuit comme le jour.

- [ ] **Step 1: Tests (rouges)** : à la nuit, le mode de l'inclinaison n'est plus `rest` ; la surface est le canevas
  dès une mesure ; le jeu de couches suit le mode (jour/nuit) ; pendant le fondu, les deux ; hors fondu, un seul ;
  reduced motion → DOM la nuit aussi.
- [ ] **Step 2:** rouge, écrire, vert ; `npx tsc --noEmit` ; `npm run test:phase`.
- [ ] **Step 3:** Chrome du Mac (provisoire) : nuit + inclinaison simulée → l'ombre bouge ; fondu sans saut ; 0 dessin
  au repos ; captures. Puis Pixel (contrôleur).
- [ ] **Step 4: Commit** `feat(telecommande): le relief la nuit aussi, éclairé par la télé`

### Task 13e0: L'afficheur à 21 segments (décision de Rusmir du 17/12) — avant la tâche 13e

**Files:**
- Create: `public/fonts/afficheur-21.woff2`, produit par `python3 tools/afficheur-21/fabrique.py public/fonts/afficheur-21.woff2` (générateur commité avec la spec ; il réécrit `tools/afficheur-21/couverture.txt`, qui ne doit pas changer)
- Modify: `src/components/player/remote/RetroRemote.module.css` (`@font-face` « Afficheur 21 », `--remote-lcd-font`, espacement des lettres à 0, pictogrammes), `RetroRemote.tsx`, `remote-logic.ts` (`LCD_ADVANCE_EM`, `askSizes`, `lcdLines`)
- Delete: `public/fonts/courier-prime-latin-700-normal.woff2` et son `@font-face`, si plus rien ne s'en sert (vérifier `src/`, `app/`, `lib/`, `public/`)
- Test: `tests/domain/remote-logic.test.mjs`, `tests/domain/retro-remote.test.mjs`, un `tests/domain/afficheur-21.test.mjs`

Spec § 8.1, maquette validée `docs/superpowers/specs/2026-12-15-telecommande-retro/maquette-afficheur-21.webp`.

**Interfaces — produit (consommé par 13e et 13f) :**
- `LCD_CELL_EM = 0.78`, `LCD_NARROW_EM = 0.3` (« : » et « . »), `LCD_BIG_SCALE = 0.7` dans `remote-logic.ts` ;
  `LCD_ADVANCE_EM` disparaît.
- `lcdGlyphs(s: string): string` — ne garde que ce que la police dessine : les caractères de
  `tools/afficheur-21/couverture.txt`, les lettres accentuées dont la lettre de base y est (la police les dessine
  elle-même : rien à retirer), l'espace insécable et l'espace fine insécable ; remplace Œ → OE, Æ → AE, ß → SS,
  ’ ‘ ‚ ʼ “ ” „ " → ', & → +, … → ..., – — → -, tout autre caractère → espace. Le texte lu par les lecteurs d'écran
  ne passe pas par elle.
- `lcdWidthEm(s: string): number` — largeur de `lcdGlyphs(s)`, 0,78 em par caractère, 0,3 em pour « : » et « . ».
- `askSizes` garde sa signature ; largeur par `lcdWidthEm`, plafonds multipliés par `LCD_BIG_SCALE`.
- Pictogrammes : ▶, ❚❚, ■ et ◀◀ en tête d'une ligne de l'afficheur sont dessinés en SVG (`fill: currentColor`,
  0,72 em de haut, marge à droite 0,45 em), jamais confiés à une police ; le reste de la ligne passe par `lcdGlyphs`.

- Les tailles de l'écran en lecture ne bougent pas (petites lignes 12 cqh, compteur 42, durée 15 : la maquette les
  garde) ; seule la question du § 7 change d'échelle (× 0,7, dessin haut de 1 em).
- Pas de segments éteints ; encre, ombre et encre de nuit inchangées.

- [ ] **Step 1: Tests (rouges)** : `lcdGlyphs` (« AMÉLIE » inchangé ; « ŒUVRE » → « OEUVRE » ; « TOM & JERRY » →
  « TOM + JERRY » ; « L’ÉTÉ… » → « L'ÉTÉ... » ; « #1 » → «  1 » ; un émoji → espace) ; couverture : pour un corpus (tous
  les textes de l'afficheur du plan et de la spec, des titres accentués, `lcdText` de chaque), chaque caractère de
  `lcdGlyphs` est dans la couverture lue dans `couverture.txt` ou une lettre accentuée de base couverte ;
  `lcdWidthEm('0:42:10') = 5 × 0,78 + 2 × 0,3` ; `askSizes` : « RÉAPPUYER SUR TÉLÉPHONE » tient dans la largeur utile,
  tailles d'avant × 0,7 ; le CSS charge `/fonts/afficheur-21.woff2` et ne nomme plus Courier Prime ; le fichier de
  police existe.
- [ ] **Step 2:** produire la police, rouge, écrire, vert ; `npx tsc --noEmit` ; `npm run test:phase` (9 échecs
  préexistants, aucun nouveau).
- [ ] **Step 3: Captures** (provisoires) : écran en lecture, la question de RETOUR et de TÉLÉPHONE, de jour et de nuit,
  aux quatre tailles d'écran, à la densité 2,625 ; chacune examinée à la loupe contre la maquette (aucun caractère dans
  une autre police, rien de coupé, pictogrammes à leur place).
- [ ] **Step 4: Commit** `feat(telecommande): l'afficheur à 21 segments`

### Task 13e: L'écran en grand, et la fin du film sur la télécommande (décision de Rusmir du 16/12)

**Files:**
- D'abord, sans changer de comportement : déplacer la partie police et défilement de `remote-logic.ts` (976 lignes à
  `1d2de2d` ; de `LCD_COVERAGE` à `lcdScrollAt`, avec `lcdFitWords`, `lcdSlice`, les pictogrammes) dans
  `src/components/player/remote/lcd-font.ts` (logique pure), ré-exportée par `remote-logic.ts` pour que les tests et
  les appelants ne bougent pas ; tests verts avant d'aller plus loin
- Create : `src/components/player/remote/remote-screens.ts` (logique pure de l'écran en grand, de la fin et du défilement des annonces), un crochet `useRemoteEnd.ts`
- Modify: `remote-logic.ts` (`showsRemote`, `castCoversPlayer`, `askSizes`), `RetroRemote.tsx`, `RetroRemote.module.css`, `useRemoteKeys.ts`, `CastPanels.tsx`, `VHSPlayer.tsx` (sans grossir), `src/utils/cast-on-open.ts` (`rewindPromptFor`)
- Test: `tests/domain/remote-logic.test.mjs` (ou un `remote-screens.test.mjs`), `tests/domain/retro-remote.test.mjs`, le test de `rewindPromptFor`

Spec § 8 ter (première moitié et dernier paragraphe), maquette `docs/superpowers/specs/2026-12-15-telecommande-retro/maquette-fin-du-film.webp`.

- **L'écran en grand** : une forme d'afficheur à 2 ou 3 lignes centrées qui efface les trois lignes, comme la question
  du § 7. Généraliser `askSizes` en `bigLcdSizes(lines: readonly { text: string; maxCqh: number }[], glass: { l: number; h: number }): number[]`
  — chaque ligne à la plus grande taille qui tient dans la largeur utile (même calcul que `askSizes`, largeur par
  `lcdWidthEm` de la tâche 13e0), puis toutes réduites dans la même proportion si leur somme dépasse **56 cqh**
  (80 × `LCD_BIG_SCALE`) ; la question du § 7 passe par elle sans changer ses tailles (ses tests restent verts).
  Plafonds de la maquette, multipliés par `LCD_BIG_SCALE` (0,7) : 1ʳᵉ ligne 34, 2ᵉ 26 (24 quand elle nomme la
  touche), 3ᵉ 24 ; la ligne qui nomme la touche porte `blink` (même animation que `.lcdBlink`, coupée par « moins de
  mouvement »).
- **Le défilement des annonces** (spec § 8.2, maquette `maquette-annonce-defilante.mp4`, moitié du haut) — logique
  pure : `ANNOUNCE_CQH = 70`, `ANNOUNCE_STEP_MS = 300`, `ANNOUNCE_BLANK_MS = 350` ;
  `announceCells(glass: { l: number; h: number }): number` = nombre de cases de `LCD_CELL_EM × ANNOUNCE_CQH` dans la
  largeur utile (6 pour la vitre de la télécommande) ; la fenêtre fait `cells × LCD_CELL_EM` em, centrée ;
  `announceFrame(title: string, elapsedMs: number, cells: number): { phase: 'scroll'; shown: string; padEm: number } | { phase: 'blank' } | { phase: 'full' }`
  — au pas k (k = floor(elapsedMs / 300)), k caractères de `lcdGlyphs(title)` sont entrés par la droite, puis, une
  fois le dernier entré, une case vide de plus à chaque pas (`padEm` = leur largeur, à droite) ; `shown` = les
  derniers caractères entrés qui tiennent ENTIERS dans la fenêtre moins `padEm` (largeurs par `lcdWidthEm` : un
  caractère étroit avance de sa propre largeur ; réutiliser la logique de `lcdSlice` de la tâche 13e0, pas une grille
  fixe), calés à droite ; `scroll` tant que k < longueur + `cells`, puis `blank` 350 ms, puis `full`. Le composant
  dessine la première ligne seule, à 70 cqh, dans la fenêtre, `white-space: pre` (jamais un caractère coupé).
  L'annonce est identifiée par sa première ligne : le défilement repart quand
  elle change, pas quand une autre ligne change. Un appui pendant le défilement le termine (`full`) et la touche agit
  normalement ; `prefers-reduced-motion` → `full` d'emblée ; la page ne se réveille qu'aux pas (une minuterie, aucune
  boucle d'animation) et calcule l'image sur le temps écoulé (page cachée puis revenue : fini s'il aurait dû finir) ;
  les lecteurs d'écran reçoivent l'écran complet dès l'arrivée. Pas de défilement pour la question du § 7.
- **Une seule décision de ce que montre la télécommande** : `remoteScreenFor(i: { view: CastView; swapping: boolean }): 'film' | 'ended' | null`
  remplace `showsRemote` et `castCoversPlayer` partout (CastPanels, `remoteActive` de VHSPlayer, VHSEffects) ; `ended`
  ne rend plus `null` : la télécommande reste à l'écran. (La tâche 13f ajoute `waiting`, `lost`, `failed`.)
- **La fin** : état pur `EndRewind = { kind: 'idle' } | { kind: 'running'; at: number } | { kind: 'done' } | { kind: 'failed' }`,
  `endReduce(s: EndRewind, e: { type: 'press'; key: RemoteKey; at: number } | { type: 'tick'; at: number } | { type: 'claimed'; ok: boolean }, rewindClaimed: boolean): { state: EndRewind; act: 'claim' | 'leave' | 'ask-leave' | 'flash' | null }`
  et `endLcd(s: EndRewind, i: { rewindClaimed: boolean; duration: number; now: number; deviceName: string | null; title: string })`
  (les lignes du tableau du § 8 ter, textes exacts, passés par `lcdText`). Règles : REW en `idle` (non réclamé) ou
  `failed` → `running` ; à `at + REWIND_MS` (la constante de la borne, `kiosk-account-logic.ts`, importée, pas
  recopiée) → `claim` une seule fois, même si l'heure est vue en retard (page revenue au premier plan) ; STOP en
  `running` → `idle` sans crédit ; RETOUR → `leave` au premier appui, sauf en `running` → la question « SORTIR SANS LE
  CRÉDIT ? » / « RÉAPPUYER SUR RETOUR » (même cycle que `lcdReduce`, 3 000 ms) ; LIGHT agit comme toujours ; toute autre
  touche → `flash` (la ligne `blink` et la diode clignotent deux fois, `REMOTE_BLINK_MS`). Le compteur du rembobinage va
  de `duration` à 0:00:00 en `REWIND_MS`.
- Le crochet réclame par `api.rentals.claimRewind(filmId)` puis `fetchMe()` (comme `useKioskRewind`), joue
  `REWIND_SOUNDS.rewind` s'il n'est pas null, s'arrête sans crédit si le lecteur se ferme. `rewindClaimed` vient de la
  location du magasin. `leave` = le lecteur se ferme et `castDismiss()` (l'actuel `ejectAfterPrompt`).
- **VHSPlayer** : la fin vue par la télé ne passe plus par « BE KIND REWIND » (`rewindPromptFor` rend `wait` quand
  `tv === 'ended'` ; les branches `eject` / `close` disparaissent avec leurs tests, remplacés). **TÉLÉPHONE** : quand
  le Cast rend ce film au téléphone (`castResume` consommé), la proposition de l'ouverture est tenue pour faite —
  jamais « BE KIND REWIND » sur un retour de la télé. `VHSPlayer.tsx` ne grossit pas (lignes retirées du chemin
  `ended` en compensation).

- [ ] **Step 1: Tests (rouges)** : `bigLcdSizes` (une ligne de 28 caractères tient dans la largeur ; trois lignes
  dont la somme dépasse 56 cqh sont réduites ; la question « SORTIR ? » garde ses tailles d'avant) ; `announceCells`
  de la vitre = 6 ; `announceFrame` (« FIN DU FILM », 6 cases) : à 0 ms `shown` = '' , à 299 ms '' , à 300 ms
  'F', à 6 × 300 ms 'FIN DU', à 7 × 300 ms 'IN DU ', à 12 × 300 ms ' FILM' avec `padEm` = 0,78, à 16 × 300 ms 'M',
  à 17 × 300 ms `blank`, à 17 × 300 + 350 ms `full`, à 10 min `full` ; « CONNEXION… » (écrit « CONNEXION... ») : les
  points étroits entrent un par pas et `shown` ne dépasse jamais la fenêtre ; un appui pendant le défilement → `full` ;
  reduced motion → `full` à 0 ms ; changer la 2ᵉ ligne ne relance pas, changer la 1ʳᵉ relance ; `remoteScreenFor`
  (`ended` → `'ended'`, `local` et `other-on-tv` → null, `loading` avec changement de version → `'film'`) ; `endReduce` :
  REW → `running` ; double REW → un seul `running` ; à l'échéance → un seul `claim`, aussi vu à `at + 5 min` ; STOP en
  `running` → `idle`, aucun `claim` ; RETOUR en `idle`, `done`, réclamé → `leave` au premier appui ; RETOUR en
  `running` → question, puis RETOUR → `leave`, autre touche → la question tombe ; `claimed: false` → `failed`, REW
  relance ; VF/PLAY/VOL en fin → `flash` ; `endLcd` : les cinq états, textes exacts avec espaces insécables ;
  `rewindPromptFor` : `tv: 'ended'` → `wait` ; retour de la télé → jamais `offer`.
- [ ] **Step 2:** rouge, écrire, vert ; `npx tsc --noEmit` ; `npm run test:phase` (9 échecs préexistants, aucun nouveau).
- [ ] **Step 3: Banc du Mac** (contrôleur, provisoire) : `.superpowers/sdd/2026-12-15-telecommande-retro/banc-mac/`,
  le faux récepteur finit le film (IDLE FINISHED, puis séance fermée près de la fin) → « FIN DU FILM » défile par
  cases (captures à plusieurs pas, examinées à la loupe : jamais un caractère coupé), puis écran 1 ; un appui pendant le
  défilement l'arrête ; REW → compteur ; crédit
  à la minute (compte du serveur relu) ; STOP pendant → retour à l'écran 1 ; RETOUR → borne, plus de puce ; film déjà
  rembobiné → écran 5 ; TÉLÉPHONE sur un film vu à 100 % → la lecture reprend, pas de « BE KIND REWIND ». Captures au
  cadrage de la maquette.
- [ ] **Step 4: Commit** `feat(telecommande): la fin du film sur l'afficheur, REW rembobine pour le crédit`

### Task 13f: L'attente, la liaison perdue et les échecs du Cast sur la télécommande (décision de Rusmir du 16/12)

**Files:**
- Modify: `remote-screens.ts` (ou `remote-logic.ts`), `RetroRemote.tsx`, `useRemoteKeys.ts`, `CastPanels.tsx` (retrait de `WaitingPanel` et `LostPanel`, et de leurs styles devenus inutiles dans `CastPanels.module.css`), `VHSPlayer.tsx` (sans grossir : `CastPanels` reçoit `onSendToTv` = `sendToTv` et `onWatchHere` = `handleWatchHere`)
- Test: les mêmes fichiers que 13e, `tests/domain/cast-labels.test.mjs` si des libellés y bougent

Spec § 8 ter (seconde moitié) et § 8.2, maquette `maquette-ecrans-du-cast.webp` (police remplacée par celle de la
tâche 13e0). Consumes : `bigLcdSizes`, `remoteScreenFor`, le `flash` et le défilement des annonces (`announceFrame`)
de la tâche 13e — chaque écran d'attente, de liaison perdue et d'échec arrive en faisant défiler sa première ligne ;
« CONNEXION… » puis « CHARGEMENT… » relance le défilement ; « APPEL DE {TÉLÉ}… » (2ᵉ ligne) ne le relance pas.

- `remoteScreenFor` reçoit aussi `notice: CastState['notice']` et `filmId`, et rend en plus `'waiting'` (vues
  `choosing`, `connecting`, `loading` sans changement de version), `'lost'` (vue `lost`) et `'failed'` (vue `local`
  avec un avis de CE film parmi `connect_failed`, `load_failed`, `tv_error`, `link_lost`, `stopped_elsewhere`). Les
  autres avis (`rental_over`, `logged_out`, `no_source`, `unavailable`) restent des lignes du lecteur (`CastNoticeLine`).
- `screenLcd(...)` : les lignes exactes du tableau du § 8 ter (nom de la télé par `castDeviceLabel`, en majuscules ;
  « APPEL DE {TÉLÉ}… » pendant `CAST_STATUS_TIMEOUT_MS` après PLAY en `lost`).
- `screenKeyAction(screen, key)` : attente → STOP et TÉLÉPHONE = `castCancel`, RETOUR = sortie (la télé continue) ;
  `lost` → PLAY = `castRetry` (un seul pendant l'appel), TÉLÉPHONE = `castToPhone`, RETOUR = sortie ; `failed` → PLAY =
  `onSendToTv`, TÉLÉPHONE = `castDismiss` puis `onWatchHere`, RETOUR = `castDismiss` puis sortie ; **TÉLÉPHONE et RETOUR
  au premier appui sur ces écrans** ; LIGHT comme toujours ; toute autre touche → `flash`.
- Un échec de ce film ne se remontre pas à la prochaine ouverture : l'avis est oublié quand le lecteur se ferme.
- `useLockScreenControls` ne s'arme que sur l'écran `film` (comme aujourd'hui).

- [ ] **Step 1: Tests (rouges)** : `remoteScreenFor` pour chaque vue et chaque avis (dont un avis d'un AUTRE film → pas
  `failed`, et `rental_over` → null) ; `screenLcd` : textes exacts des huit cas, nom de télé inconnu → « LA TÉLÉ » ;
  `screenKeyAction` : la table ci-dessus, double PLAY en `lost` → un seul `castRetry` ; une garde que `WaitingPanel` et
  `LostPanel` ont disparu de `CastPanels.tsx`.
- [ ] **Step 2:** rouge, écrire, vert ; `npx tsc --noEmit` ; `npm run test:phase`.
- [ ] **Step 3: Banc du Mac** (contrôleur, provisoire) : choix, connexion, lancement, liaison perdue (faux récepteur
  muet) puis PLAY, échec du lancement puis PLAY / TÉLÉPHONE / RETOUR, arrêt venu de la télé ; captures.
- [ ] **Step 4: Commit** `feat(telecommande): l'attente, la liaison perdue et les échecs sur l'afficheur`

## Partie D — l'appareil

### Task 14: Recette sur le Pixel 9a et le vidéoprojecteur, documentation

**Files:**
- Modify: la spec (§ « Résultats de la recette », bandeau daté), `AGENTS.md` (§ « Player + Cast » : télécommande rétro, changement de version, défilement, son coupé, taille des sous-titres, retrait de `seekBy`), `tools/telecommande/README.md`

- [ ] **Step 1:** build de production à jour sur 3004, compte de test, films loués couvrant VF + VO + sous-titres, VO seule, VO sans sous-titres français. Avant d'écrire dans `AGENTS.md` : `git checkout -- AGENTS.md` (le bloc de `next dev` n'est jamais commité).
- [ ] **Step 2: Rejouer le § 12 de la spec**, chaque point avec attendu, observé, verdict : chaque touche sur la vraie télé ; VF ↔ VO (coupure chronométrée, reprise à ± 2 s de la même seconde, repli avec une adresse faussée, puis les deux adresses faussées) ; BACK / FF (cadence, vitesse ×2 et ×4 contre le compteur, reprise nette, téléphone verrouillé en plein défilement) ; taille des sous-titres sur le vidéoprojecteur ; vibrations dans `dumpsys vibrator_manager` ; écrans 360 × 780, 393 × 852, 412 × 915 et Chrome du Mac ; rien de la télécommande actuelle n'a régressé (§ 2 « À éviter »).
- [ ] **Step 3: Taille des sous-titres qui ne change pas en cours de lecture** (si et seulement si l'essai le montre) : la tranche relance la version jouée par `REQUEST_VERSION` à la même seconde, une seconde après le dernier appui sur TAILLE ST, avec la nouvelle échelle (§ 5 de la spec) ; test ajouté à la tâche 6 avant de continuer.
- [ ] **Step 4:** tout écart est un défaut corrigé dans sa tâche (test ajouté), pas une note. **Coupure VF ↔ VO de plus de 3 s : la montrer à Rusmir.**
- [ ] **Step 5:** `npm run test:phase:full` — build vert, 9 échecs préexistants ; `svc power stayon false`.
- [ ] **Step 6: Commit** `docs(telecommande): recette sur le Pixel et le vidéoprojecteur, AGENTS.md`
