# La teinte des mains à la borne — plan (chantier A)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal :** le visiteur choisit la teinte de ses mains parmi six, une fois, juste avant son premier film de retour ; la
borne joue alors le film de retour de sa teinte (téléphone et PC), et la teinte se change dans « Mon compte ».

**Architecture :** la teinte est un entier de 1 à 6 sur le compte (`users.hand_tone`, nul tant que rien n'est choisi),
rendu par `/api/me` et écrit par une seule route, `PATCH /api/me/hands`, sur le modèle de la version préférée. Le
magasin la tient (`handTone`) et ne l'écrit qu'après le oui du serveur. La borne pose une « porte » devant la question
du retour : sans teinte, un message « Vos mains » montre six mains et le choix ouvre la question ; `useReturnFilm`
reçoit la variante de la teinte du visiteur. La fabrique rend le film de retour dans les cinq autres teintes ; un seul
script écrit `src/data/kiosk-retour.json`, d'après les films présents dans `public/`.

**Tech Stack :** Next.js 16 (App Router), React 19, Zustand 5, better-sqlite3, `node --test` ; Blender 5.3 (Cycles,
Metal) piloté par le MCP pour les textures et les images clés, en ligne de commande pour les rendus longs ; ffmpeg 8
(libx264, libsvtav1) ; Python 3.11 (PIL, numpy).

**Spec :** `docs/superpowers/specs/2026-12-20-mains-design.md`, §§ 4, 5, 6.4, 7 et 8 (chantier A). Le plan en tire
tout ; en cas de désaccord, la spec l'emporte.

## Global Constraints

- **Branche** `feat/mains-teinte`, posée sur `main` (`b8bae15`), dans la copie `../video-club-webgpu-mains`. La copie
  principale reste sur `feat/sous-sol` (chantier B) et le Blender ouvert lui sert aussi.
- **Ports** : serveur de dev de cette copie sur **3002**, build de production servi sur **3003**. Jamais 3000 ; le 3001
  est celui de Rusmir.
- **Git** : jamais `git add -A` ni `git add .` ; chaque commit nomme ses fichiers. Pied de chaque message :
  `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>` puis
  `Claude-Session: https://claude.ai/code/session_01MRKuaMk34gPbPXnFZmX91f`. Rien n'est poussé sans la demande de Rusmir.
- **Shell** : ni `grep`, ni `rg`, ni `sed`/`awk` par motif (un garde les refuse) : lire les fichiers en entier ou par
  plages.
- **Blender, deux machines** (décision de Rusmir du 20/12/2026 : décharger le MacBook Pro sur le Mac mini M6).
  - **Le Blender ouvert du MacBook**, piloté par le MCP, sert aux réglages à vue : peinture des zones, pose, lumière,
    images de contrôle rapides (aperçu de la fenêtre, rendu de quelques secondes). Seul l'agent principal s'en sert ;
    **aucun sous-agent n'appelle un outil `mcp__blender__*`**. Le travail se fait dans une scène neuve ; la scène
    « Scene » du Blender ouvert, non enregistrée, n'est jamais touchée (copie :
    `.superpowers/sous-sol/sauvegarde-scene-telecommande-2026-12-19.blend` de la copie principale).
  - **Le Mac mini M6 fait tout rendu Cycles qui dure et toute la fabrique du film de retour** : images soumises à
    Rusmir, images clés, films, compositions Python, encodages. Accès `ssh pablohassan@192.168.1.180`, dossier
    `~/zone-club-rendus/`, `/Applications/Blender 5.3.app` en **5.3.0** (build du 10/11/2026, celle qui a rendu le film
    de novembre ; le MacBook est passé en 5.3.1), `PATH=/opt/homebrew/bin:$PATH` pour ffmpeg et uv.
  - **Règles du Mac mini pour un lot ponctuel** (`infra-homelab/mac-mini-m6/README.md`, § « Lot ponctuel ») : avant
    chaque lot, aucun job de CI (`ls /usr/local/var/macmini/ci-jobs` vide), aucune transcription en cours
    (`curl -s 127.0.0.1:18330/health` : `en_cours` à 0), `memory_pressure` normal, `sysctl vm.swapusage` noté ;
    pendant, `/usr/bin/time -l` ; après, swap inchangé et Monica en bonne santé (`curl -s 127.0.0.1:18320/health`).
    Un seul Blender à la fois sur le Mac mini. Mesuré le 20/12 : même un cube rendu y occupe 8,4 Go au plus fort,
    au-dessus des 8 Go que vise la règle ; le pic de chaque lot est noté au registre.
  - **On n'édite rien sur le Mac mini.** Les scripts sont modifiés et commités dans la copie du MacBook, puis recopiés
    par `rsync` ; les sorties (films, images, données) reviennent par `rsync` et sont commitées sur le MacBook.
- **Images clés à Rusmir avant tout rendu de plus de quelques minutes** ; une image provisoire est dite provisoire.
- **La teinte** : un entier de **1 (la plus claire) à 6 (la plus foncée)**, de l'échelle de Fitzpatrick (types I à VI).
  `NULL` en base et `null` dans le site tant que le visiteur n'a rien choisi. Jamais déduite, jamais remise à nul par
  le site : seul `PATCH /api/me/hands` l'écrit.
- **Textes exacts** (spec § 6.4 et choix de ce plan) :
  - message de la première fois : titre « Vos mains », texte « Choisissez la teinte de vos mains. Vous pourrez la
    changer dans Mon compte. » ; aucun bouton « Plus tard » ;
  - ligne de « Mon compte » : « Mes mains », valeur « Teinte N » (N de 1 à 6), « À choisir » tant que rien n'est
    choisi, « Enregistré » (avec la coche) pendant 2 s après un choix accepté ;
  - liste de « Mon compte » : titre « Mes mains », bouton « Retour » ;
  - refus ou panne : « L'enregistrement n'a pas abouti. Réessayez. » ;
  - nom accessible de chaque main : « Teinte N sur 6 », suivi de « , la plus claire » pour 1 et « , la plus foncée »
    pour 6.
- **Fichiers** :
  - images du choix : `public/kiosk/mains/teinte-N.webp`, 360 × 360, fond transparent ;
  - films : `public/kiosk-retour-tN.mp4`, `public/kiosk-retour-tN.av1.mp4`, `public/kiosk-retour-pc-tN.mp4`,
    `public/kiosk-retour-pc-tN.av1.mp4` ;
  - suivi et planches inchangés et communs aux six teintes : `/kiosk-retour-suivi.json`, `/kiosk-retour-caches.webp`,
    `/kiosk-retour-ombres.webp` et leurs équivalents `-pc-`.
- **Seul le film de la teinte du visiteur est téléchargé.** La borne ne fait jamais attendre : pas de film plutôt
  qu'une attente.
- **Aucun `<button disabled>`** ; toute zone d'appui fait au moins 44 px sur le téléphone.
- **Les sorties de la fabrique ne se retouchent pas à la main** : `src/data/kiosk-retour.json` est écrit par
  `tools/devanture-borne/retour_donnees.py`, d'après les fichiers de `public/`.
- **Licence** : les textures de peau dérivent de la « Rigged hand » d'Elena FF (CC BY-SA 4.0) et restent sous cette
  licence, avec son crédit (README de la fabrique).
- **Aucune donnée privée** dans une requête vers l'extérieur (recherche de photos, téléchargements) : client générique.

## Review Focus

Cinq cas que la spec implique et qu'un visiteur rencontrera ; chacun a son test dans la tâche indiquée.

1. **L'enregistrement de la teinte échoue** (réseau coupé, serveur en panne) au message « Vos mains » : le message
   reste ouvert avec « L'enregistrement n'a pas abouti. Réessayez. », ni question du retour ni film ; un nouvel appui
   réessaie (tâche 5).
2. **Deux appuis rapides** sur deux mains : une seule requête à la fois ; l'appui pendant l'envoi est ignoré
   (`aria-busy`), la teinte retenue est celle que le serveur a confirmée (tâche 5).
3. **Le compte change pendant l'envoi** (session expirée, autre visiteur sur la borne partagée) : rien n'est écrit chez
   le visiteur suivant (tâche 3).
4. **La teinte choisie n'a pas encore son film** (entre les tâches 4 et 6, ou une fabrique ratée) : le retour se fait
   sans film, jamais une vidéo cassée ni une attente (tâche 4).
5. **La teinte change dans « Mon compte » après le téléchargement du film de l'ancienne teinte** : le retour suivant
   télécharge et joue le film de la nouvelle (tâches 4 et 5).

---

## Mise en place (agent principal, avant la tâche 1)

- [ ] La copie `../video-club-webgpu-mains` existe, sur `feat/mains-teinte` (créée le 20/12/2026 depuis `main`), avec
  la spec apportée de `feat/sous-sol`. Commit : la spec et ce plan.
- [ ] `npm i` ; copier `.env` de la copie principale ; base locale propre à cette copie :
  `SEED_MOCK=1 npx tsx --env-file=.env scripts/seed-films.ts` (recette de la mémoire « borne-recettes-verification »).
- [ ] Relever la ligne de base : `node --test "tests/**/*.test.mjs"` sur cette copie ; noter dans le registre la liste
  exacte des échecs (le budget de taille des fichiers en fait partie : `KioskView.tsx` et `store/index.ts` dépassent
  déjà 1 000 lignes). Une tâche est verte quand elle n'ajoute aucun échec à cette liste.
- [ ] **Le Mac mini.** Dans `~/zone-club-rendus/` : un venv aux versions du MacBook,
  `uv venv -p 3.11 venv && uv pip install --python venv pillow==9.5.0 numpy==1.26.4 scipy==1.16.2`. Une copie de la
  copie de travail, sans `node_modules`, `.next`, `.git` ni les dossiers `tools/devanture-borne/travail*`
  (`rsync -a --delete` vers `~/zone-club-rendus/video-club-webgpu-mains/`, environ 200 Mo). L'installation est
  versionnée dans `infra-homelab/mac-mini-m6/rendus-blender/` (`installer.sh` et `README.md`, règle du Mac mini),
  commitée par chemins nommés, sans pousser.
- [ ] Essai fait le 20/12/2026 : Cycles y voit « Apple M6 (GPU - 12 cores) » en Metal par SSH, sans session ouverte ;
  le premier rendu compile les noyaux (170 s), le suivant prend 2,8 s.

---

### Task 1 : Les six teintes (agent principal, Blender)

Spec § 7 et § 8 A.1 : les six mains sur une seule image, accord de Rusmir avant tout autre travail sur les teintes.

**Files :**
- Create : `tools/devanture-borne/main/teintes.py` (fabrique des six textures de couleur, sans Blender)
- Create : `tools/devanture-borne/main/teintes.json` (cibles de couleur par teinte et par zone, avec leurs sources)
- Create : `tools/devanture-borne/main/textures/masques-peau.png` (zones de la texture : dos, paume, ongles, plis)
- Create : `tools/devanture-borne/main/textures/teintes/hand_Co_t1.jpeg` … `hand_Co_t6.jpeg`
- Create : `tools/devanture-borne/main/textures/teintes/SOURCES.md` (photos et mesures : adresse, auteur, licence)
- Create : `public/kiosk/mains/teinte-1.webp` … `teinte-6.webp`
- Modify : `tools/devanture-borne/README.md` (section « Les teintes de la main »)

**Interfaces :**
- Produces : `TEINTE_DU_FILM_ACTUEL` = K, l'entier (1 à 6) dont la texture est **exactement** `hand_Co.jpeg` d'origine
  (copie octet pour octet) : le film de retour publié aujourd'hui est donc celui de la teinte K, et n'est pas rendu à
  nouveau. K est écrit dans `teintes.json` (`"film_actuel": K`) et dans le registre.
- Produces : les six images `public/kiosk/mains/teinte-N.webp` (tâche 5).

- [ ] **Étape 1 : les références.** Trouver, sous licence libre (Wikimedia Commons d'abord), au moins deux photos par
  type de Fitzpatrick montrant le dos ET la paume d'une main, en lumière neutre. Les garder hors du dépôt
  (`tools/devanture-borne/travail/teintes/`) ; écrire adresse, auteur et licence de chacune dans `SOURCES.md`. Lire à la
  source la classification colorimétrique de la peau par l'angle ITA° (Chardon et al., 1991) avant de fixer une valeur.
- [ ] **Étape 2 : K.** Mesurer la couleur moyenne (L\*a\*b\*) du dos de la main sur `hand_Co.jpeg` et en tirer sa
  classe ITA° ; K est la teinte de cette classe. Les cinq autres teintes s'étagent autour d'elle.
- [ ] **Étape 3 : les zones.** Peindre `masques-peau.png` dans Blender (Texture Paint sur `main_peau`, dans une scène
  neuve `Teintes` où la main est ajoutée depuis `main/retour-anim.blend`), une zone par canal : R dos, G paume, B ongles,
  A plis et articulations. Vérifier chaque zone à l'image sur le modèle, de dos et de paume.
- [ ] **Étape 4 : les cibles.** Écrire `teintes.json` : pour chaque teinte et chaque zone, la moyenne L\*a\*b\* visée et
  sa source (photo de `SOURCES.md` ou classe ITA°). Paumes et ongles plus clairs que le dos sur les peaux foncées,
  plis plus marqués (spec § 2, « À éviter », et § 7).
- [ ] **Étape 5 : les textures.** `python3 tools/devanture-borne/main/teintes.py` écrit les six `hand_Co_tN.jpeg` à la
  taille de l'original. Méthode : en L\*a\*b\*, zone par zone (masques adoucis), garder le détail fin de l'original
  (différence avec sa version floutée) et poser la moyenne et l'écart de la cible ; la teinte K est la copie de
  l'original. Vérifier : `cmp hand_Co.jpeg teintes/hand_Co_tK.jpeg` ne dit rien ; le script rejoué donne les mêmes
  fichiers.
- [ ] **Étape 6 : l'image des six.** Dans la scène `Teintes`, les six mains côte à côte, même pose (le dos et un peu
  de paume visibles, doigts détendus), même lumière (une lumière principale blanc chaud et un contre-jour doux), même
  manche ; la scène se règle à vue dans le Blender du MacBook, s'enregistre seule dans
  `tools/devanture-borne/main/teintes.blend` (chemins relatifs), et se rend en Cycles **sur le Mac mini**. Montrer aussi chaque main seule au plan le plus proche (la distance du film de retour).
  Examiner les images à la loupe avant de les montrer : aucune peau grise ou cireuse, aucune couture de texture.
- [ ] **Étape 7 : les images du choix.** Six rendus 360 × 360 sur fond transparent (une main par image, même pose,
  même lumière), convertis en WebP → `public/kiosk/mains/teinte-N.webp`. Mesurer leurs poids.
- [ ] **Étape 8 : accord de Rusmir** sur l'image des six. Ses retours se corrigent dans `teintes.json`, les masques ou
  la lumière, puis l'étape 5 à 7 est rejouée. **La tâche 6 ne commence pas avant son accord.** Les tâches 2 et 3 peuvent
  avancer pendant ce temps.
- [ ] **Étape 9 : commit** (après l'accord) :

```bash
git add tools/devanture-borne/main/teintes.py tools/devanture-borne/main/teintes.json tools/devanture-borne/main/teintes.blend \
  tools/devanture-borne/main/textures/masques-peau.png tools/devanture-borne/main/textures/teintes \
  public/kiosk/mains tools/devanture-borne/README.md
git commit -m "Mains : six teintes de peau, d'après des photos réelles"
```

---

### Task 2 : La teinte sur le compte (serveur)

Spec § 6.4, premier point.

**Files :**
- Create : `src/utils/hand-tones.ts` (pur, sans import de valeur : partagé par le serveur, la borne et plus tard le 3D)
- Create : `lib/hand-tone.ts`
- Create : `app/api/me/hands/route.ts`
- Modify : `lib/schema.sql` (table `users`, après `pref_subtitle`)
- Modify : `lib/db.ts` (migration, après le bloc `versionPrefMigrations`)
- Modify : `app/api/me/route.ts` (champ `hand_tone` de `user`)
- Modify : `AGENTS.md` (table des routes : une ligne ; table `users` : la colonne)
- Test : `tests/domain/hand-tone.test.mjs`

**Interfaces :**
- Produces (`src/utils/hand-tones.ts`) :
  - `export const HAND_TONES = [1, 2, 3, 4, 5, 6] as const;`
  - `export type HandTone = (typeof HAND_TONES)[number];`
  - `export function parseHandTone(value: unknown): HandTone | null` — un **nombre** entier de 1 à 6, sinon `null`
    (une chaîne « 3 », 0, 7, 2,5, `null`, `undefined` → `null`) ;
  - `export function handToneImage(tone: HandTone): string` → `/kiosk/mains/teinte-${tone}.webp` ;
  - `export function handToneLabel(tone: HandTone): string` → le nom accessible des Global Constraints.
- Produces (`lib/hand-tone.ts`, base en paramètre comme `lib/version-pref.ts`, import `../src/utils/hand-tones.ts`
  avec l'extension) :
  - `readHandTone(db: Db, userId: number): HandTone | null` — une valeur illisible en base vaut `null`, sans lever ;
  - `writeHandTone(db: Db, userId: number, tone: HandTone): void` ;
  - `parseHandToneBody(json: unknown): { ok: true; tone: HandTone } | { ok: false }` — `{ tone: N }` seulement.
- Produces : `PATCH /api/me/hands`, corps `{ "tone": N }` → 200 `{ "hand_tone": N }` ; 401 `{ error: 'Non authentifié' }`
  sans session ; 400 `{ error: 'Teinte inconnue' }` sur un corps illisible ou une valeur hors de 1 à 6 (rien n'est
  écrit) ; 500 `{ error: 'Enregistrement impossible' }` si l'écriture lève.
- Produces : `GET /api/me` → `user.hand_tone: HandTone | null`, lue dans un `try/catch` (une lecture impossible vaut
  `null` et ne fait jamais échouer `/api/me`, comme `version_pref`).
- Colonne : `hand_tone INTEGER DEFAULT NULL` ; migration `ALTER TABLE users ADD COLUMN hand_tone INTEGER DEFAULT NULL`
  dans un `try/catch` idempotent (même forme que `versionPrefMigrations`).

- [ ] **Étape 1 : les tests**, sur le modèle de `tests/domain/version-pref.test.mjs` (base en mémoire depuis
  `lib/schema.sql`) :

```js
test('TEINTE: un compte neuf n\'a pas de teinte (colonne nulle, lue null)', …);
test('TEINTE: chacune des six teintes écrites se relit telle quelle', …);           // 1 à 6
test('TEINTE: écrire la teinte d\'un visiteur ne touche pas celle d\'un autre', …);
test('TEINTE: une valeur illisible en base vaut null, sans lever', …);              // 0, 7, 2.5, 'x', -1
test('TEINTE: le corps du PATCH n\'accepte que { tone } de 1 à 6', () => {
  for (const n of [1, 2, 3, 4, 5, 6]) assert.deepEqual(parseHandToneBody({ tone: n }), { ok: true, tone: n });
  for (const bad of [null, undefined, {}, { tone: null }, { tone: 0 }, { tone: 7 }, { tone: '3' }, { tone: 3.5 }, 'x'])
    assert.deepEqual(parseHandToneBody(bad), { ok: false });
});
test('TEINTE: parseHandTone, handToneImage et handToneLabel', () => {
  assert.equal(handToneImage(4), '/kiosk/mains/teinte-4.webp');
  assert.equal(handToneLabel(1), 'Teinte 1 sur 6, la plus claire');
  assert.equal(handToneLabel(3), 'Teinte 3 sur 6');
  assert.equal(handToneLabel(6), 'Teinte 6 sur 6, la plus foncée');
});
// Gardes statiques (texte des fichiers) :
test('TEINTE: la route exige une session, refuse un corps inconnu et dit ce qui est enregistré', …);
test('TEINTE: /api/me rend hand_tone, lue sous try/catch', …);
test('TEINTE: la colonne est dans schema.sql et migrée dans db.ts', …);
```

- [ ] **Étape 2 : les lancer** : `node --test tests/domain/hand-tone.test.mjs` → ÉCHEC (module introuvable).
- [ ] **Étape 3 : écrire** `src/utils/hand-tones.ts`, `lib/hand-tone.ts`, la colonne, la migration, la route (calquée
  sur `app/api/me/version/route.ts`) et le champ de `/api/me`.
- [ ] **Étape 4 : relancer** le test → tout passe ; puis la suite entière → aucun échec de plus que la ligne de base.
- [ ] **Étape 5 : commit**

```bash
git add src/utils/hand-tones.ts lib/hand-tone.ts app/api/me/hands/route.ts lib/schema.sql lib/db.ts \
  app/api/me/route.ts AGENTS.md tests/domain/hand-tone.test.mjs
git commit -m "Mains : la teinte sur le compte (colonne, route, /api/me)"
```

---

### Task 3 : La teinte dans le magasin

**Files :**
- Create : `src/store/slices/hands.ts`
- Modify : `src/api/index.ts` (`ApiUser` : `hand_tone?: number | null` ; `me.setHandTone`)
- Modify : `src/store/index.ts` (fusion de la tranche ; `fetchMe`, `register`, `logout`, et la branche 401 de `fetchMe`)
- Test : `tests/domain/hands-store.test.mjs`

**Interfaces :**
- Consumes : `HandTone`, `parseHandTone` (tâche 2) ; `PATCH /api/me/hands`.
- Produces : `api.me.setHandTone(tone: HandTone): Promise<{ hand_tone: HandTone }>` (PATCH, corps `{ tone }`).
- Produces (`src/store/slices/hands.ts`) :
  - `export interface HandsSlice { handTone: HandTone | null; setHandTone: (tone: HandTone) => Promise<boolean> }` ;
  - `export const createHandsSlice: StateCreator<VideoClubState, [['zustand/persist', unknown]], [], HandsSlice>` ;
  - `setHandTone` : relève le compte (`authUser?.id`) avant l'appel ; après la réponse, n'écrit
    `handTone: parseHandTone(hand_tone)` et ne rend `true` que si le compte est le même ; rend `false` sur un refus,
    une panne ou un compte changé (même patron que `setVersionPref`).
- `VideoClubState extends CastSlice, VersionSlice, HandsSlice`. `handTone` n'entre pas dans `partialize` : le serveur
  la tient.
- `fetchMe` pose `handTone: parseHandTone(data.user.hand_tone)` ; `register`, `logout` et la branche 401 de `fetchMe`
  posent `handTone: null`.

- [ ] **Étape 1 : les tests**, gardes statiques sur le modèle de `tests/domain/version-store.test.mjs` (la tranche
  tire l'API du navigateur, absente de Node) :

```js
test('MAINS MAGASIN: la tranche existe, est fusionnée, et VideoClubState porte son type', …);
test('MAINS MAGASIN: setHandTone n\'écrit qu\'après le oui du serveur, pour le même compte', () => {
  // le texte de setHandTone : `const account = get().authUser?.id ?? null` AVANT `await api.me.setHandTone(` ;
  // `!== account) return false` APRÈS ; un `catch` qui rend false ; `set({ handTone: parseHandTone(` après la garde.
});
test('MAINS MAGASIN: fetchMe lit hand_tone par parseHandTone ; register, logout et le 401 la remettent à null', …);
test('MAINS MAGASIN: la teinte n\'est pas persistée sur l\'appareil', …);   // absente du bloc partialize
test('MAINS MAGASIN: api.me.setHandTone envoie PATCH /api/me/hands avec { tone }', …);
```

- [ ] **Étape 2 : les lancer** → ÉCHEC.
- [ ] **Étape 3 : écrire** la tranche, la méthode d'API et les quatre écritures du magasin.
- [ ] **Étape 4 : relancer** le test, puis la suite entière → aucun échec de plus que la ligne de base ;
  `npx tsc --noEmit -p .` ne signale rien de neuf dans les fichiers touchés.
- [ ] **Étape 5 : commit**

```bash
git add src/store/slices/hands.ts src/api/index.ts src/store/index.ts tests/domain/hands-store.test.mjs
git commit -m "Mains : la teinte dans le magasin, écrite après le oui du serveur"
```

---

### Task 4 : Le film de retour de la teinte du visiteur

Spec § 6.4, dernier point. Après cette tâche, la donnée du film est rangée par teinte ; seule la teinte K a son film
(celui d'aujourd'hui, renommé). Un visiteur sans teinte, ou d'une teinte sans film, rend sa K7 sans film.

**Files :**
- Create : `tools/devanture-borne/retour_donnees.py` (le seul écrivain de `src/data/kiosk-retour.json`)
- Create : `src/components/kiosk/kiosk-hands-logic.ts` (pur ; importé par les tests avec l'extension `.ts`)
- Modify : `src/components/kiosk/useReturnFilm.ts`
- Modify : `src/components/kiosk/KioskView.tsx` (ligne 422 : la variante)
- Rename : `public/kiosk-retour.mp4` → `public/kiosk-retour-tK.mp4`, et de même `kiosk-retour.av1.mp4`,
  `kiosk-retour-pc.mp4`, `kiosk-retour-pc.av1.mp4` (`git mv`, K de la tâche 1)
- Modify : `src/data/kiosk-retour.json` (réécrit par `retour_donnees.py`, jamais à la main)
- Test : `tests/architecture/retour-film.test.mjs` (mis à la nouvelle forme), `tests/domain/kiosk-hands-logic.test.mjs`

**Interfaces :**
- Consumes : `HandTone`, `HAND_TONES` (tâche 2) ; `handTone` du magasin (tâche 3) ; K (tâche 1).
- Produces — la forme de `src/data/kiosk-retour.json` :

```json
{
  "films": { "K": { "src": "/kiosk-retour-tK.mp4", "largeur": 720, "hauteur": 1290, "dureeMs": 5958, "octets": 0,
                    "av1": { "src": "/kiosk-retour-tK.av1.mp4", "codecs": "av01.0.05M.08", "octets": 0 } } },
  "suivi": "/kiosk-retour-suivi.json", "caches": "/kiosk-retour-caches.webp", "ombres": "/kiosk-retour-ombres.webp",
  "pc": {
    "films": { "K": { "src": "/kiosk-retour-pc-tK.mp4", "largeur": 1920, "hauteur": 1020, "dureeMs": 5958, "octets": 0,
                      "av1": { "src": "/kiosk-retour-pc-tK.av1.mp4", "codecs": "av01.0.08M.08", "octets": 0 } } },
    "suivi": "/kiosk-retour-pc-suivi.json", "caches": "/kiosk-retour-pc-caches.webp", "ombres": "/kiosk-retour-pc-ombres.webp"
  }
}
```

  (`octets` : la taille du fichier ; `codecs` : lue dans le fichier par `encodage.codecs_av1`.)
- Produces — `retour_donnees.py` : parcourt `public/` ; pour chaque N de 1 à 6 et chaque variante, une entrée si
  `kiosk-retour[-pc]-tN.mp4` ET `.av1.mp4` existent ; s'arrête en erreur si un seul des deux existe ; écrit le fichier
  (indentation 2, clés des teintes dans l'ordre). N'importe pas `variante.py` (qui crée des dossiers).
- Produces (`kiosk-hands-logic.ts`) :
  - `export type ReturnData` (la forme ci-dessus ; `films` : `Partial<Record<string, ReturnFilmEntry>>`) ;
  - `export function returnVariantFor(data: ReturnData, tone: HandTone | null, pc: boolean): ReturnVariant | null` —
    `null` si la teinte est nulle, si l'appareil (PC) n'a pas de variante, ou si la teinte n'a pas de film ;
  - `export function deviceHasReturnFilm(data: ReturnData, pc: boolean): boolean` — au moins une teinte filmée ;
  - `export function needsHandsChoice(s: { tone: HandTone | null; reducedMotion: boolean; deviceHasFilm: boolean }): boolean`
    — vrai seulement si `tone === null && !reducedMotion && deviceHasFilm` (choix de ce plan : le message ne paraît que
    si une main va vraiment paraître).
- Produces (`useReturnFilm.ts`) : la signature de `useReturnFilm` ne change pas. `MOBILE_RETURN` et `PC_RETURN`
  disparaissent ; `export const INERT_RETURN: ReturnVariant` (les planches du téléphone et un film d'adresse vide,
  jamais joué : `load` reste faux) remplace le repli `variant ?? MOBILE_RETURN`.
- Produces (`KioskView.tsx`) :
  `const handTone = useStore((state) => state.handTone);`
  `const returnVariant = useMemo(() => returnVariantFor(retourData, handTone, isPc), [handTone, isPc]);`
  `useReturnFilm({ variant: returnVariant, placeFrame, releaseScreen })`. Une autre teinte change l'objet `film`, donc
  les fichiers de `useDistributionFilm`, qui retélécharge (son effet dépend de `film`).

- [ ] **Étape 1 : les tests de la logique** (`tests/domain/kiosk-hands-logic.test.mjs`), sur une donnée fabriquée dans
  le test :

```js
test('FILM DE LA TEINTE: la teinte du visiteur donne son film, sur téléphone et sur PC', …);
test('FILM DE LA TEINTE: pas de teinte, ou une teinte sans film → pas de film (jamais une vidéo cassée)', () => {
  assert.equal(returnVariantFor(data, null, false), null);
  assert.equal(returnVariantFor(dataSansTeinte2, 2, false), null);
  assert.equal(returnVariantFor(dataSansPc, 3, true), null);
});
test('FILM DE LA TEINTE: le message des mains ne paraît que si une main va paraître', () => {
  assert.equal(needsHandsChoice({ tone: null, reducedMotion: false, deviceHasFilm: true }), true);
  assert.equal(needsHandsChoice({ tone: 4, reducedMotion: false, deviceHasFilm: true }), false);
  assert.equal(needsHandsChoice({ tone: null, reducedMotion: true, deviceHasFilm: true }), false);
  assert.equal(needsHandsChoice({ tone: null, reducedMotion: false, deviceHasFilm: false }), false);
});
```

- [ ] **Étape 2 : mettre à jour `tests/architecture/retour-film.test.mjs`** à la nouvelle forme : pour **chaque** teinte
  de `films` (téléphone, puis PC), les mêmes vérifications qu'aujourd'hui (taille d'image, durée, `octets` = taille
  du fichier, plafonds 2 800 000 et 3 500 000 octets pour le H.264, 2 200 000 pour l'AV1 du PC, piste son, `moov`
  avant `mdat`, AV1 < 80 % du H.264) ; au moins une teinte livrée ; le suivi et les planches comme aujourd'hui. La
  garde de câblage devient `vue.includes('useReturnFilm({ variant: returnVariant')` et
  `vue.includes('returnVariantFor(retourData, handTone, isPc)')`.
- [ ] **Étape 3 : les lancer** → ÉCHEC.
- [ ] **Étape 4 : écrire** `kiosk-hands-logic.ts` et `retour_donnees.py` ; `git mv` des quatre films vers `-tK` ;
  `python3 tools/devanture-borne/retour_donnees.py` (le fichier JSON est réécrit) ; adapter `useReturnFilm.ts` et la
  ligne de `KioskView.tsx`.
- [ ] **Étape 5 : relancer** les deux tests, puis la suite → aucun échec de plus que la ligne de base. Vérifier que
  `git diff --stat` montre les quatre films en renommage (100 %), sans contenu changé.
- [ ] **Étape 6 : vérifier dans Chrome** (serveur de dev 3002, vrai Chrome) : un compte dont la teinte vaut K en base
  rend une K7 et voit le film ; un compte sans teinte la rend sans film, le message de fin arrive aussitôt.
- [ ] **Étape 7 : commit**

```bash
git add tools/devanture-borne/retour_donnees.py src/components/kiosk/kiosk-hands-logic.ts \
  src/components/kiosk/useReturnFilm.ts src/components/kiosk/KioskView.tsx src/data/kiosk-retour.json \
  public/kiosk-retour-tK.mp4 public/kiosk-retour-tK.av1.mp4 public/kiosk-retour-pc-tK.mp4 public/kiosk-retour-pc-tK.av1.mp4 \
  public/kiosk-retour.mp4 public/kiosk-retour.av1.mp4 public/kiosk-retour-pc.mp4 public/kiosk-retour-pc.av1.mp4 \
  tests/architecture/retour-film.test.mjs tests/domain/kiosk-hands-logic.test.mjs
git commit -m "Borne : le film de retour se range par teinte de la main"
```

---

### Task 5 : Choisir ses mains (le message de la première fois, « Mes mains »)

Spec § 4 (le choix à la première apparition), § 6.4 (le panneau, « Mon compte »), § 10, choix 8.

**Files :**
- Create : `src/components/kiosk/KioskHands.tsx` (`KioskHandsChoice` : les six mains)
- Create : `src/components/kiosk/useHandsGate.tsx` (la porte devant la question du retour)
- Modify : `src/components/kiosk/KioskNotice.tsx` (`content` facultatif ; `primary` facultatif)
- Modify : `src/components/kiosk/KioskPanels.module.css` (la grille des mains)
- Modify : `src/components/kiosk/useKioskReturn.ts` (option `gate` dans `useKioskReturn` et `useReturnPrompt`)
- Modify : `src/components/kiosk/KioskAccount.tsx` (ligne et liste « Mes mains »)
- Modify : `src/components/kiosk/kiosk-logic.ts` (`kioskBackAction` : `handsOpen` → `'close-hands'`)
- Modify : `src/components/kiosk/KioskView.tsx` (état `handsOpen`, la porte passée aux deux crochets, le geste retour)
- Modify : `tests/e2e/borne-retour.e2e.cjs`, `tests/e2e/borne-retour-pc.e2e.cjs`
- Modify : `AGENTS.md` (section « Borne de location » : un paragraphe « Mes mains »)
- Test : `tests/domain/kiosk-hands.test.mjs`, `tests/domain/kiosk-logic.test.mjs` (cas du geste retour)

**Interfaces :**
- Consumes : `HandTone`, `HAND_TONES`, `handToneImage`, `handToneLabel` (tâche 2) ; `handTone`, `setHandTone`
  (tâche 3) ; `needsHandsChoice`, `deviceHasReturnFilm`, `retourData` (tâche 4) ; les images de la tâche 1.
- Produces : `KioskNoticeSpec` gagne `content?: ReactNode` (posé entre le texte et les boutons) et `primary` devient
  facultatif ; sans bouton, le focus va au dialogue. Tous les messages existants gardent leur `primary`.
- Produces : `export function KioskHandsChoice({ onChosen }: { onChosen: () => void })` — six boutons (image
  `handToneImage(n)`, `aria-label` = `handToneLabel(n)`, `aria-pressed` sur la teinte actuelle) en grille de 3 × 2 ;
  un appui envoie `setHandTone(n)` ; pendant l'envoi, le bouton appuyé porte `aria-busy="true"` et tout autre appui est
  ignoré ; au oui du serveur, `onChosen()` ; sur un refus, la ligne « L'enregistrement n'a pas abouti. Réessayez. »
  (`role="alert"`) et un nouvel appui réessaie.
- Produces : `export function useHandsGate(o: { deviceHasFilm: boolean; onNotice: (n: KioskNoticeSpec | null) => void }): (next: () => void) => void`
  — lit `handTone` et `prefers-reduced-motion` au moment de l'appel ; si `needsHandsChoice` est faux, `next()` tout de
  suite ; sinon `onNotice({ title: 'Vos mains', body: 'Choisissez la teinte de vos mains. Vous pourrez la changer dans Mon compte.', content: <KioskHandsChoice onChosen={() => { onNotice(null); next(); }} /> })`,
  sans `primary`. Le geste retour ferme ce message comme tout message (`close-notice`) : `next` n'est jamais appelé,
  rien n'est lancé.
- `useKioskReturn({ …, gate? })` : `askReturn` passe par `gate(() => …)` avant `onAsk` et la question.
  `useReturnPrompt({ …, gate? })` : après le choix du candidat, `rememberAsked`, `ask?.(candidate.filmId)` et la
  question passent par `gate` (choix de ce plan : un message des mains refermé par le geste retour ne note pas la
  proposition comme faite ; elle revient à la prochaine ouverture de la borne, avec le message). Les chaînes
  `onAsk?.(filmId)` et `ask?.(candidate.filmId)` restent (garde de `retour-film.test.mjs`).
- `kioskBackAction` : entrée `handsOpen?: boolean`, testée juste après `prefOpen` → `'close-hands'` ; ajoutée à
  `KioskBackAction`.
- `KioskAccount` : props `handsOpen: boolean`, `onHandsOpen: (open: boolean) => void` (tenues par `KioskView`, comme
  `prefOpen`). Sous « Version préférée », un bouton `styles.kPrefLine` : « Mes mains » et sa valeur (Global
  Constraints). Ouvert, la vue est remplacée par le titre « Mes mains », `KioskHandsChoice` (dont `onChosen` ferme la
  liste et lance les 2 s de « Enregistré ») et « Retour ».

- [ ] **Étape 1 : les tests** (`tests/domain/kiosk-hands.test.mjs`, gardes statiques sur le texte des composants ;
  `kiosk-logic.test.mjs` pour le geste retour) :

```js
test('MAINS: le message de la première fois — titre, texte exacts, aucun « Plus tard », aucun bouton principal', …);
test('MAINS: la porte passe devant la question du retour, depuis « Mon compte » et à l\'arrivée', () => {
  // useKioskReturn : `gate(` précède `onAsk?.(filmId)` dans askReturn ;
  // useReturnPrompt : `rememberAsked(` et `ask?.(candidate.filmId)` sont dans la fonction passée à gate ;
  // KioskView passe la même porte aux deux crochets.
});
test('MAINS: un envoi à la fois ; un refus garde le choix ouvert et le dit', () => {
  // KioskHandsChoice : garde `if (busy) return` (ou équivalente) AVANT setHandTone ; aria-busy ; le texte de l'erreur ;
  // onChosen seulement après un résultat vrai ; aucun `disabled`.
});
test('MAINS: six boutons, chacun nommé par handToneLabel, image par handToneImage', …);
test('MAINS: « Mes mains » dans Mon compte : la ligne, sa valeur, la liste et son Retour', …);
test('BORNE: le geste retour ferme la liste « Mes mains » avant le compte', () => {
  assert.equal(kioskBackAction({ ...base, accountOpen: true, handsOpen: true }), 'close-hands');
  assert.equal(kioskBackAction({ ...base, accountOpen: true }), 'close-account');
  assert.equal(kioskBackAction({ ...base, noticeOpen: true, noticeClosable: true, accountOpen: true, handsOpen: true }), 'close-notice');
});
```

- [ ] **Étape 2 : les lancer** → ÉCHEC.
- [ ] **Étape 3 : écrire** les deux nouveaux fichiers et les modifications. Dans `KioskView.tsx`, n'ajouter que le
  nécessaire (le fichier dépasse déjà le budget de taille) : `const gate = useHandsGate({ deviceHasFilm: deviceHasReturnFilm(retourData, isPc), onNotice: setNotice });`,
  l'option `gate` des deux crochets, l'état `handsOpen`, les deux props de `KioskAccount`, `handsOpen: accountOpen && handsOpen`
  dans l'appel de `kioskBackAction` et sa branche `'close-hands'`.
- [ ] **Étape 4 : relancer** les tests, puis la suite → aucun échec de plus que la ligne de base ; `npx tsc --noEmit -p .`.
- [ ] **Étape 5 : les recettes de bout en bout.** Dans `borne-retour.e2e.cjs` et `borne-retour-pc.e2e.cjs` :
  `demandeRetour` choisit la teinte K quand « Vos mains » paraît ; trois cas neufs —
  (a) compte neuf : « Rendre » ouvre « Vos mains » AVANT la question ; après le choix, la question ; le film joué est
  `kiosk-retour[-pc]-tK` ;
  (b) geste retour (Échap au PC) sur « Vos mains » : ni question ni film, la teinte reste nulle (`/api/me`) ;
  (c) second retour du même compte : pas de message des mains.
  Lancer les deux sur le build de production servi sur 3003 (recette de la mémoire) → tout passe.
- [ ] **Étape 6 : vérifier à l'image** au format du Pixel 9a (412 × 915, densité 2,625) et du PC : le message, les six
  mains, la liste de « Mon compte » ; relever par `document.elementFromPoint` que chaque main fait au moins 44 px.
  Captures dans le rapport, **présentées comme provisoires** : Rusmir n'a pas vu ce panneau.
- [ ] **Étape 7 : commit**

```bash
git add src/components/kiosk/KioskHands.tsx src/components/kiosk/useHandsGate.tsx src/components/kiosk/KioskNotice.tsx \
  src/components/kiosk/KioskPanels.module.css src/components/kiosk/useKioskReturn.ts src/components/kiosk/KioskAccount.tsx \
  src/components/kiosk/kiosk-logic.ts src/components/kiosk/KioskView.tsx tests/e2e/borne-retour.e2e.cjs \
  tests/e2e/borne-retour-pc.e2e.cjs AGENTS.md tests/domain/kiosk-hands.test.mjs tests/domain/kiosk-logic.test.mjs
git commit -m "Borne : choisir ses mains avant le premier retour, et dans Mon compte"
```

---

### Task 6 : Le film de retour dans les cinq autres teintes (agent principal, fabrique)

Spec § 7 (film de retour en six teintes) et § 8 A.3. **Après l'accord de Rusmir sur la tâche 1.**

**Toute cette tâche tourne sur le Mac mini** (Global Constraints), dans
`~/zone-club-rendus/video-club-webgpu-mains/`, avec le venv du dossier et `PATH=/opt/homebrew/bin:$PATH`. Les scripts
s'y recopient avant chaque lot ; seuls les fichiers à commiter reviennent sur le MacBook (`public/kiosk-retour*-t?.*`,
`src/data/kiosk-retour.json`), et les intermédiaires restent sur le Mac mini.

Constat du 20/12/2026 : les intermédiaires de la fabrique (`tools/devanture-borne/travail/`, `travail-bureau/`) n'existent
plus sur cette machine. `main/retour-anim.blend` et `main/retour-anim-pc.blend` y cherchent 18 et 23 images (textures
de la borne, tranches, afficheur) ; seules les textures de la main (`main/textures/`) et `sources/` sont là. Les images
rendues du film et sa bande-son ont disparu aussi.

**Files :**
- Modify : `tools/devanture-borne/retour_rendu.py` (`TEINTE=N` : la texture de couleur de la main)
- Modify : `tools/devanture-borne/retour_sorties.py`, `tools/devanture-borne/retour_pc_sorties.py` (`TEINTE=N`, fichiers
  `-tN`, appel de `retour_donnees.py` au lieu d'écrire le JSON)
- Modify : `tools/devanture-borne/encodage.py` (son déjà encodé recopié tel quel)
- Create : `tools/devanture-borne/retour_teintes.sh` (la chaîne des cinq teintes, téléphone puis PC)
- Create : `tools/devanture-borne/retour_peau.py` (les images où la peau est à l'écran, par variante)
- Create : `public/kiosk-retour-tN.mp4`, `.av1.mp4`, `public/kiosk-retour-pc-tN.mp4`, `.av1.mp4` pour les cinq N ≠ K
- Modify : `src/data/kiosk-retour.json` (par `retour_donnees.py`), `tests/architecture/retour-film.test.mjs`,
  `tools/devanture-borne/README.md`

**Interfaces :**
- Consumes : les six textures et K (tâche 1) ; la forme des données et `retour_donnees.py` (tâche 4).
- `retour_rendu.py` : `TEINTE=N` remplace le fichier de toutes les images dont le nom commence par `hand_Co.jpeg` par
  `main/textures/teintes/hand_Co_tN.jpeg` ; sans `TEINTE`, rien ne change.
- `encodage.py` : un `son` dont le suffixe est `.m4a` est recopié (`-c:a copy`, avec `-t` la durée) au lieu d'être
  réencodé en AAC.
- Dossiers : téléphone `travail/retour/tN/film/img_NNNN.png` ; PC `travail-bureau/retour/pc-tN/` (borne, mur,
  assemblage). Images sans peau à l'écran : rendues une fois (teinte K), recopiées dans chaque teinte.

- [ ] **Étape 1 : refaire les intermédiaires.** Dresser la liste exacte de ce que demandent `retour_rendu.py`
  (téléphone et PC), `approche_rendu.py mur` et `approche_compo.py` avec `ANIM=retour/pc`, et `retour_pc_sorties.py`
  (dont `travail-bureau/distribution/pc/decor_0000.png`) ; le refaire par les scripts de la fabrique (`textures.py`,
  `distribution_tranches.py`, `fond_bureau.py`, `approche_trajet.py`, `retour_pc_trajet.py`…, dans l'ordre de
  `fabrique.sh`), sans rien écrire dans `public/` ni `src/data/`. Le script de vérification des fichiers manquants
  (images de chaque `.blend`, `bpy.path.abspath`, `os.path.exists`) ne doit plus rien signaler.
- [ ] **Étape 2 : prouver que la scène refaite est celle du film publié.** Rendre les images 0, 70 et 120 du film du
  téléphone en teinte K (`-- 128 200 <dossier> 0,70,120`, la qualité finale du 26/11) et les images 0, 60 et 142 du PC
  (chaîne de `retour_pc.sh` avec ces images) ; les comparer aux mêmes images décodées de
  `public/kiosk-retour[-pc]-tK.mp4`, ramenées à la même taille : écart moyen d'au plus 1,5 niveau sur 255 ; image de
  l'écart regardée (aucun objet déplacé, aucune texture différente). Un écart plus grand se comprend et se corrige
  avant toute suite.
- [ ] **Étape 3 : les images avec de la peau.** `retour_peau.py` (dans `blender -b`) écrit, pour chaque variante, la
  liste des images où un sommet de `main_peau` se projette dans le cadre (marge de 2 %). Vérifier sur une image où la
  main est juste hors du cadre que la teinte ne change rien à l'image (rendus en teinte 1 et 6, écart maximal d'au
  plus 1 niveau) ; sinon, toutes les images sont rendues pour chaque teinte.
- [ ] **Étape 4 : la bande-son.** `ffmpeg -i public/kiosk-retour-tK.mp4 -vn -c:a copy travail/sons/bande-son-retour.m4a` ;
  les scripts de sortie la prennent (`SON`), pour le téléphone et le PC.
- [ ] **Étape 5 : images clés à Rusmir, avant le rendu long.** L'image 70 du téléphone et l'image 60 du PC, dans les six
  teintes, sur une planche ; plus une vidéo rapide (12 échantillons, demi-taille) d'une teinte foncée. Attendre son
  accord.
- [ ] **Étape 6 : le rendu long**, en tâche de fond : `sh tools/devanture-borne/retour_teintes.sh` (pour chaque N ≠ K :
  les images avec peau du téléphone ; la passe borne et main du PC, puis l'assemblage de toutes ses images ; la passe du
  mur une seule fois). Durée à annoncer à Rusmir avant de lancer, d'après le nombre d'images de l'étape 3
  (~65 s par image au téléphone, ~30 s au PC, mesurés en novembre sur le MacBook ; à remesurer sur le Mac mini aux
  images clés de l'étape 5). Le Mac mini sert aussi la CI : vérifier ses règles avant de lancer, puis relever dans
  le journal des jobs si un job de CI a attendu pendant le rendu, et le dire à Rusmir.
- [ ] **Étape 7 : les sorties.** Pour chaque N ≠ K : `TEINTE=N python3 retour_sorties.py` et
  `TEINTE=N DEVANTURE=bureau python3 retour_pc_sorties.py` (contrôle du raccord avec le décor compris), puis
  `python3 retour_donnees.py`.
- [ ] **Étape 8 : les gardes.** Ajouter à `retour-film.test.mjs` : les teintes livrées sont exactement 1 à 6, sur le
  téléphone et sur le PC ; aucun film n'est la copie d'un autre (empreintes SHA-1 toutes différentes). Lancer la suite
  → aucun échec de plus que la ligne de base. Regarder chaque film, une image par seconde.
- [ ] **Étape 9 : commit**, puis mise à jour du README de la fabrique (section « Les teintes de la main » : commandes,
  durées mesurées, poids).

```bash
git add tools/devanture-borne/retour_rendu.py tools/devanture-borne/retour_sorties.py \
  tools/devanture-borne/retour_pc_sorties.py tools/devanture-borne/encodage.py tools/devanture-borne/retour_teintes.sh \
  tools/devanture-borne/retour_peau.py tools/devanture-borne/README.md src/data/kiosk-retour.json \
  tests/architecture/retour-film.test.mjs public/kiosk-retour-t?.mp4 public/kiosk-retour-t?.av1.mp4 \
  public/kiosk-retour-pc-t?.mp4 public/kiosk-retour-pc-t?.av1.mp4
git commit -m "Borne : le film de retour dans les six teintes de la main"
```

---

### Task 7 : Vérification et essai avec Rusmir (agent principal)

- [ ] **Étape 1** : suite entière (`node --test "tests/**/*.test.mjs"`) → aucun échec de plus que la ligne de base ;
  `rm -rf .next && RADARR_API_KEY=<factice> npm run build` → réussi.
- [ ] **Étape 2** : les recettes `tests/e2e/borne-retour.e2e.cjs` et `borne-retour-pc.e2e.cjs` sur ce build (3003),
  plus une teinte autre que K : le film joué est celui de cette teinte (`-tN` dans l'adresse demandée), et changer la
  teinte dans « Mon compte » fait jouer l'autre film au retour suivant.
- [ ] **Étape 3** : sur le Pixel 9a branché (adb + CDP, recette du Cast dans `AGENTS.md`) : le message « Vos mains », un
  choix, le film de la teinte (AV1 et son), « Mes mains ». Captures par CDP, jamais `adb screencap`.
- [ ] **Étape 4** : montrer à Rusmir le panneau (provisoire jusque-là) et un film de chaque teinte. Ses retours se
  corrigent ici.
- [ ] **Étape 5** : à sa décision seulement, pousser la branche et ouvrir la demande de fusion. Lui rappeler que la
  migration ajoute une colonne (rien n'est écrasé) et qu'une sauvegarde de `zone.db` avant le déploiement reste la
  règle. Puis `feat/sous-sol` se repose sur `main` (règle du dépôt).
