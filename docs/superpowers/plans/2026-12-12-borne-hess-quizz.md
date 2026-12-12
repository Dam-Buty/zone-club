# Le Hess Quizz — plan d'implémentation

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal :** à zéro crédit sur la borne, le visiteur voit ce qui lui rapporte un crédit tout de suite (bonus, astuces), puis
joue au Hess Quizz (questions « Souvenir » sur ses films) ou reçoit une seule fois le coup de pouce de Michel ; les
crédits offerts (quiz + Michel) sont plafonnés à 2 par jour par le serveur.

**Architecture :** un registre des crédits offerts (`lib/credit-gifts.ts`) porte le plafond ; la composition des
questions est une fonction pure (`lib/quiz-compose.ts`) ; `lib/quiz.ts` pose, vérifie et crédite sur la base ; des
routes `app/api/me/quiz/*` les exposent ; la borne a une logique pure (`kiosk-quiz-logic.ts`), un crochet
(`useHessQuiz.ts`) et deux écrans neufs (`KioskCreditHelp.tsx`, `KioskQuiz.tsx`), branchés dans `KioskAction`,
`KioskView` et `KioskAccount`.

**Tech Stack :** Next.js 16 (App Router), React 19, Zustand 5, better-sqlite3, `sharp` 0.35 (recadrage), `node --test`,
playwright-core (e2e).

**Spec :** `docs/superpowers/specs/2026-12-11-borne-quiz-credits-design.md` (validée par Rusmir le 12/12/2026). Carte du
code relevée le 12/12 : `scratchpad/quiz/carte-du-code.md` de la session (non versionnée ; les faits utiles sont repris
ici).

## Global Constraints

- Worktree `/Users/rusmirsadikovic/projetsperso/video-club-webgpu-commandes`, branche `feat/borne-quiz-credits`.
  Serveurs de ce worktree sur **3004/3005**, **jamais 3000**. Un serveur tourne peut-être déjà sur 3004 (ancien
  build) : l'arrêter avant d'en relancer un.
- Le quiz et le coup de pouce ne s'ouvrent **qu'à zéro crédit** (spec § 5.1).
- Bonne réponse = **1 crédit** ; au plus **2 crédits offerts par jour** (quiz + Michel, plafond commun) ; **3
  questions par jour** ; **20 s** pour répondre, **5 s** de marge réseau ; « par jour » = **jour civil de Paris**.
- Coup de pouce : **2 crédits, une seule fois dans la vie du compte**, hors plafond, par un bouton. Texte mot pour mot :
  « T'as cramé tous tes crédits sans regarder un seul film jusqu'au bout ? Tiens, j'te file 2 crédits, va louer ton
  film. Tu me fais de la peine. » signé « — Michel ».
- Nom : **« Le Hess Quizz »**. Les autres phrases de la borne sont des propositions, fixées par ce plan.
- Le téléphone ne reçoit jamais l'indice de la bonne réponse, ni l'image entière ou son adresse avant la réponse.
- Aucun modèle de langage dans le quiz ; aucune donnée ne sort du serveur ; images TMDB seulement par le cache existant.
- Jamais d'attribut `disabled` ; boutons d'au moins 48 px ; textes en français, phrases complètes, ` ` avant `?`
  et `:` comme dans les textes existants de la borne.
- Fichiers ≤ 1 000 lignes : `KioskView.tsx` (1 220), `kiosk-logic.ts` (1 018) et `src/store/index.ts` (1 239) dépassent
  déjà ; ils ne reçoivent que le branchement, tout le reste va dans des fichiers neufs. Le store n'est pas modifié.
- Modules de logique pure de la borne : seuls imports de valeur avec extension `.ts`, le reste en `import type`
  (chargés tels quels par Node).
- Git : jamais `git add -A` ; ne pas commiter `.env`, `zone.db`, `AGENTS.md`, `next-env.d.ts`. Rien n'est poussé.
  Chaque message de commit se termine par :
  `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>` et
  `Claude-Session: https://claude.ai/code/session_01MRKuaMk34gPbPXnFZmX91f`.
- Suite : `npm run test:phase` ; elle a des échecs connus avant ce chantier (dont `tests/architecture/file-size.test.mjs`) :
  aucun échec **nouveau** n'est admis.

## Review Focus

1. **Double appui ou deux onglets** sur « Jouer » ou sur une réponse : une seule question ouverte, un seul crédit —
   tests de la tâche 3 (`redemander rend la même question`, `double réponse`) et index unique partiel de la tâche 1.
2. **Écran fermé pendant une question** : au retour, la question périmée est close en « temps écoulé » et son résultat
   montré — test `question périmée` (tâche 3) et texte `expiredLine` (tâche 7).
3. **Horloge du téléphone décalée** : le compte à rebours part des secondes restantes envoyées par le serveur, jamais
   d'une date absolue — assertion sur les clés de la question (tâche 3) et `secondsShown` (tâche 7).
4. **Changement de compte sur la borne partagée** pendant le quiz : l'état du quiz se vide — test de câblage (tâche 8).
5. **Panne réseau pendant une réponse** : message, boutons toujours actifs, nouvel essai possible, réponse idempotente
   côté serveur — test `double réponse` (tâche 3), textes d'échec (tâche 7), absence de `disabled` (tâche 8).

---

### Task 1 : le jour de Paris, les deux tables et le registre des crédits offerts

**Files :**
- Modify : `src/utils/server-date.ts` (ajout de `parisDay`)
- Modify : `lib/db.ts` (deux tables, après le bloc `reservations`, l. ~372-397, même motif `try { db.exec(...) } catch`)
- Create : `lib/credit-gifts.ts`
- Test : `tests/domain/server-date.test.mjs` (ajout), `tests/domain/credit-gifts.test.mjs` (neuf)

**Interfaces :**
- Produces :
  - `parisDay(ms: number): string` — `AAAA-MM-JJ` à l'heure de `CLUB_TIME_ZONE`.
  - `type GiftSource = 'quiz' | 'michel' | 'debutant'` ; `DAILY_GIFT_CAP = 2` ; `STARTER_GIFT = 2`.
  - `giftsToday(userId: number, nowMs: number): number` (somme `quiz` + `michel` du jour de Paris).
  - `giftRoomToday(userId: number, nowMs: number): number` = `max(0, DAILY_GIFT_CAP − giftsToday)`.
  - `grantGift(userId: number, source: 'quiz' | 'michel', wanted: number, nowMs: number): { given: number; newBalance: number }`
    — donne `min(wanted, giftRoomToday)` ; crédit du compte et ligne du registre dans une même transaction ; utilisable
    à l'intérieur d'une transaction appelante (better-sqlite3 en fait un point de sauvegarde).
  - `hasStarterGift(userId: number): boolean` ;
    `grantStarterGift(userId: number, nowMs: number): { given: number; newBalance: number }` (`given` = 0 s'il existe
    déjà ; pas de vérification du solde ici, c'est `lib/quiz.ts` qui décide).
  - Tables :
    ```sql
    credit_gifts (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL,
      source TEXT NOT NULL CHECK (source IN ('quiz','michel','debutant')), amount INTEGER NOT NULL CHECK (amount > 0),
      day TEXT NOT NULL, created_at DATETIME DEFAULT CURRENT_TIMESTAMP, FK user_id → users ON DELETE CASCADE)
    INDEX idx_credit_gifts_user_day ON credit_gifts(user_id, day)
    UNIQUE INDEX idx_credit_gifts_debutant ON credit_gifts(user_id) WHERE source = 'debutant'
    quiz_questions (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, film_id INTEGER NOT NULL,
      kind TEXT NOT NULL CHECK (kind IN ('personnage','acteur','image','realisateur','annee')),
      prompt TEXT NOT NULL, intro TEXT, choices TEXT NOT NULL /* JSON string[4] */,
      answer_index INTEGER NOT NULL CHECK (answer_index BETWEEN 0 AND 3),
      image_path TEXT, crop TEXT /* JSON {x,y,w,h} en fractions */, day TEXT NOT NULL,
      asked_at_ms INTEGER NOT NULL, deadline_ms INTEGER NOT NULL, answered_at_ms INTEGER, chosen_index INTEGER,
      outcome TEXT CHECK (outcome IN ('juste','faux','temps')), credited INTEGER NOT NULL DEFAULT 0,
      FK user_id → users, film_id → films, ON DELETE CASCADE)
    INDEX idx_quiz_questions_user_day ON quiz_questions(user_id, day)
    UNIQUE INDEX idx_quiz_questions_open ON quiz_questions(user_id) WHERE outcome IS NULL
    ```

- [ ] **Step 1 : relever la base de la suite avant tout changement**

Run : `npm run test:phase > "$SCRATCH/quiz-baseline.txt" 2>&1` (avec `SCRATCH` = le dossier scratchpad de la
session), puis extraire par un petit script python les lignes de test en échec (`✖`) dans
`$SCRATCH/quiz-baseline-echecs.txt`. C'est la référence de la tâche 11.

- [ ] **Step 2 : écrire les tests qui échouent**

Dans `tests/domain/server-date.test.mjs` :
```js
test('JOUR DE PARIS: minuit à Paris, en hiver et en été', () => {
  assert.equal(parisDay(Date.UTC(2026, 11, 11, 22, 59)), '2026-12-11'); // 23 h 59 à Paris
  assert.equal(parisDay(Date.UTC(2026, 11, 11, 23, 0)), '2026-12-12');
  assert.equal(parisDay(Date.UTC(2026, 6, 1, 21, 59)), '2026-07-01');  // 23 h 59, heure d'été
  assert.equal(parisDay(Date.UTC(2026, 6, 1, 22, 0)), '2026-07-02');
});
```
`tests/domain/credit-gifts.test.mjs` : en-tête de `tests/domain/reservations.test.mjs:1-30` (crochet `registerHooks`,
`DATABASE_PATH = ':memory:'` avant l'import), helper `user(credits)` qui insère un compte avec ce solde,
`const T0 = Date.UTC(2026, 11, 12, 10, 0)`, et :
```js
test('REGISTRE: un don crédite le compte et s\'inscrit', () => {
  const u = user(0);
  assert.deepEqual(G.grantGift(u, 'michel', 1, T0), { given: 1, newBalance: 1 });
  assert.equal(G.giftsToday(u, T0), 1);
});
test('REGISTRE: plafond commun de 2 par jour, quiz et Michel confondus', () => {
  const u = user(0);
  assert.deepEqual(G.grantGift(u, 'quiz', 1, T0), { given: 1, newBalance: 1 });
  assert.deepEqual(G.grantGift(u, 'michel', 3, T0), { given: 1, newBalance: 2 });
  assert.deepEqual(G.grantGift(u, 'michel', 1, T0), { given: 0, newBalance: 2 });
  assert.equal(G.giftRoomToday(u, T0), 0);
});
test('REGISTRE: le plafond repart à minuit, heure de Paris', () => {
  const u = user(0);
  G.grantGift(u, 'quiz', 2, Date.UTC(2026, 11, 12, 22, 59));
  assert.equal(G.giftRoomToday(u, Date.UTC(2026, 11, 12, 22, 59)), 0);
  assert.equal(G.giftRoomToday(u, Date.UTC(2026, 11, 12, 23, 0)), 2);
});
test('REGISTRE: le coup de pouce, une fois par compte, hors plafond', () => {
  const u = user(0);
  assert.deepEqual(G.grantStarterGift(u, T0), { given: 2, newBalance: 2 });
  assert.equal(G.hasStarterGift(u), true);
  assert.deepEqual(G.grantStarterGift(u, T0 + 86_400_000), { given: 0, newBalance: 2 });
  assert.equal(G.giftRoomToday(u, T0), 2);
});
test('TABLES: une seule question ouverte par visiteur (index unique partiel)', () => {
  // insère deux lignes quiz_questions à outcome NULL pour le même user_id : la seconde lève SQLITE_CONSTRAINT_UNIQUE
});
```

- [ ] **Step 3 : vérifier l'échec**

Run : `node --test tests/domain/server-date.test.mjs tests/domain/credit-gifts.test.mjs` — Expected : FAIL
(`parisDay` n'existe pas, `lib/credit-gifts.ts` introuvable).

- [ ] **Step 4 : implémenter** `parisDay` (`Intl.DateTimeFormat('en-CA', { timeZone: CLUB_TIME_ZONE })`), les deux
tables dans `lib/db.ts`, puis `lib/credit-gifts.ts` (import de `parisDay` par `'../src/utils/server-date'`, comme
`lib/rentals.ts` importe `'../src/utils/rental-rules'`). `grantStarterGift` s'appuie sur l'index unique partiel (une
insertion refusée = `given: 0`).

- [ ] **Step 5 : vérifier le succès** — même commande, Expected : PASS.

- [ ] **Step 6 : commit** — `git add src/utils/server-date.ts lib/db.ts lib/credit-gifts.ts tests/domain/server-date.test.mjs tests/domain/credit-gifts.test.mjs`,
message `feat(quiz): registre des crédits offerts et plafond commun de 2 par jour de Paris`.

### Task 2 : composer une question (fonction pure)

**Files :**
- Create : `lib/quiz-compose.ts` (aucun import : chargé tel quel par Node)
- Test : `tests/domain/quiz-compose.test.mjs`

**Interfaces :**
- Produces :
  - `type QuizKind = 'personnage' | 'acteur' | 'image' | 'realisateur' | 'annee'` ;
    `QUIZ_KINDS: readonly QuizKind[]` dans cet ordre.
  - `type QuizFilm = { id: number; title: string; releaseYear: number | null; backdropPath: string | null; actors: { name: string; character: string }[]; directors: string[] }`
  - `type QuizPools = { titles: string[]; directors: string[] }` (réservoirs de mauvaises réponses, fournis par la tâche 3).
  - `type ComposedQuestion = { kind: QuizKind; prompt: string; choices: string[]; answerIndex: number; imagePath: string | null }`
  - `composeQuestion(film: QuizFilm, kind: QuizKind, pools: QuizPools, rand: () => number, currentYear: number): ComposedQuestion | null`
  - `normalizeChoice(s: string): string` (minuscules, sans accents par NFD, espaces resserrés et rognés).
  - `type RelCrop = { x: number; y: number; w: number; h: number }` ; `randomCrop(rand: () => number): RelCrop`
    — valeurs de départ `w = 0.4`, `h = 0.5`, `x ∈ [0, 0.6]`, `y ∈ [0, 0.5]` (à régler à l'œil à la tâche 11).

Règles (spec § 7.2-7.3) : quatre choix distincts au sens de `normalizeChoice`, bonne réponse à une place tirée par
`rand` ; `null` dès qu'une sorte ne peut pas donner quatre choix distincts.
- `personnage` / `acteur` : générique = les 8 premiers acteurs dont `name` et `character` sont non vides ; le rôle
  interrogé est l'un des 4 premiers ; `personnage` exige un personnage unique dans le générique, `acteur` un acteur
  unique ; mauvaises réponses = 3 autres noms (ou personnages) du même générique.
- `image` : exige `backdropPath` ; mauvaises réponses = 3 titres de `pools.titles` différents du titre.
- `realisateur` : bonne réponse = `directors[0]` ; mauvaises réponses tirées de `pools.directors`, aucun des
  réalisateurs du film.
- `annee` : années à ±1…±6 de la vraie, jamais après `currentYear`.

- [ ] **Step 1 : écrire les tests qui échouent**
```js
const DJANGO = { id: 1, title: 'Django Unchained', releaseYear: 2012, backdropPath: '/s4c.jpg', directors: ['Quentin Tarantino'],
  actors: [['Jamie Foxx', 'Django Freeman'], ['Christoph Waltz', 'Dr. King Schultz'], ['Leonardo DiCaprio', 'Calvin J. Candie'],
    ['Kerry Washington', 'Broomhilda von Shaft'], ['Samuel L. Jackson', 'Stephen']].map(([name, character]) => ({ name, character })) };
const POOLS = { titles: ['Heat', 'Alien', 'Ran', 'Seven'], directors: ['Michael Mann', 'Ridley Scott', 'Akira Kurosawa', 'David Fincher'] };
const seq = (...v) => { let i = 0; return () => v[i++ % v.length]; };
test('QUIZ: chaque sorte donne quatre choix distincts, la bonne réponse à answerIndex', () => {
  for (const kind of Q.QUIZ_KINDS) for (const r of [seq(0), seq(0.99), seq(0.1, 0.7, 0.3, 0.9, 0.5)]) {
    const q = Q.composeQuestion(DJANGO, kind, POOLS, r, 2026);
    assert.equal(q.kind, kind); assert.equal(q.choices.length, 4);
    assert.equal(new Set(q.choices.map(Q.normalizeChoice)).size, 4);
    assert.ok(q.answerIndex >= 0 && q.answerIndex <= 3);
  }
});
test('QUIZ: les énoncés et les bonnes réponses', () => {
  const r = seq(0.3, 0.6, 0.2);
  const p = Q.composeQuestion(DJANGO, 'personnage', POOLS, r, 2026);
  const [, role] = p.prompt.match(/^Dans « Django Unchained », qui joue (.+) \?$/);
  assert.equal(DJANGO.actors.find((a) => a.character === role).name, p.choices[p.answerIndex]);
  const a = Q.composeQuestion(DJANGO, 'acteur', POOLS, r, 2026);
  const [, nom] = a.prompt.match(/^Dans « Django Unchained », quel personnage joue (.+) \?$/);
  assert.equal(DJANGO.actors.find((x) => x.name === nom).character, a.choices[a.answerIndex]);
  const i = Q.composeQuestion(DJANGO, 'image', POOLS, r, 2026);
  assert.equal(i.prompt, 'De quel film est cette image ?'); assert.equal(i.choices[i.answerIndex], 'Django Unchained');
  assert.equal(i.imagePath, '/s4c.jpg');
  const d = Q.composeQuestion(DJANGO, 'realisateur', POOLS, r, 2026);
  assert.equal(d.prompt, 'Qui a réalisé « Django Unchained » ?'); assert.equal(d.choices[d.answerIndex], 'Quentin Tarantino');
  const y = Q.composeQuestion(DJANGO, 'annee', POOLS, r, 2026);
  assert.equal(y.prompt, 'En quelle année est sorti « Django Unchained » ?'); assert.equal(y.choices[y.answerIndex], '2012');
  for (const c of y.choices) assert.ok(Number(c) <= 2026 && Math.abs(Number(c) - 2012) <= 6);
});
test('QUIZ: pas de question quand les données manquent ou se répètent', () => {
  const trois = { ...DJANGO, actors: DJANGO.actors.slice(0, 3) };
  assert.equal(Q.composeQuestion(trois, 'personnage', POOLS, seq(0), 2026), null);
  assert.equal(Q.composeQuestion(trois, 'acteur', POOLS, seq(0), 2026), null);
  const luiMeme = { ...DJANGO, actors: [['A', 'Lui-même'], ['B', 'Lui-même'], ['C', 'X'], ['D', 'Y']].map(([name, character]) => ({ name, character })) };
  for (let k = 0; k < 20; k++) {
    const q = Q.composeQuestion(luiMeme, 'personnage', POOLS, seq(k / 20, 0.5, 0.25), 2026);
    assert.ok(!q.prompt.includes('Lui-même'));
  }
  assert.equal(Q.composeQuestion(luiMeme, 'acteur', POOLS, seq(0), 2026), null);
  assert.equal(Q.composeQuestion({ ...DJANGO, backdropPath: null }, 'image', POOLS, seq(0), 2026), null);
  assert.equal(Q.composeQuestion(DJANGO, 'image', { ...POOLS, titles: ['Heat', 'django unchained '] }, seq(0), 2026), null);
  assert.equal(Q.composeQuestion({ ...DJANGO, directors: [] }, 'realisateur', POOLS, seq(0), 2026), null);
  assert.equal(Q.composeQuestion(DJANGO, 'realisateur', { ...POOLS, directors: ['Quentin Tarantino', 'Michael Mann'] }, seq(0), 2026), null);
  assert.equal(Q.composeQuestion({ ...DJANGO, releaseYear: null }, 'annee', POOLS, seq(0), 2026), null);
});
test('QUIZ: normalizeChoice et randomCrop', () => {
  assert.equal(Q.normalizeChoice('  Élodie   Bouchez '), Q.normalizeChoice('elodie bouchez'));
  for (const v of [0, 0.5, 0.999]) {
    const c = Q.randomCrop(() => v);
    assert.ok(c.x >= 0 && c.y >= 0 && c.x + c.w <= 1 && c.y + c.h <= 1);
  }
});
```

- [ ] **Step 2 : vérifier l'échec** — `node --test tests/domain/quiz-compose.test.mjs`, Expected : FAIL (module absent).
- [ ] **Step 3 : implémenter** `lib/quiz-compose.ts` selon les interfaces et les règles ci-dessus.
- [ ] **Step 4 : vérifier le succès** — même commande, Expected : PASS.
- [ ] **Step 5 : commit** — `feat(quiz): composition des questions Souvenir (personnage, acteur, image, réalisateur, année)`.

### Task 3 : le quiz et le coup de pouce sur la base

**Files :**
- Create : `lib/quiz.ts`
- Test : `tests/domain/quiz.test.mjs`

**Interfaces :**
- Consumes : tâche 1 (`grantGift`, `giftRoomToday`, `hasStarterGift`, `grantStarterGift`, `parisDay`, tables) ;
  tâche 2 (`composeQuestion`, `randomCrop`, `QUIZ_KINDS`, types) ; `getMovieBackdrops(tmdbId)` de `lib/tmdb.ts:99`.
- Produces :
  - `QUIZ_DAILY_QUESTIONS = 3`, `QUIZ_ANSWER_MS = 20_000`, `QUIZ_GRACE_MS = 5_000`.
  - `type QuizQuestionView = { id: number; kind: QuizKind; intro: string | null; prompt: string; choices: string[]; secondsLeft: number; hasImage: boolean }`
    — exactement ces clés ; `intro` = `Vous avez regardé « Titre ».` sauf pour `image` (`null`).
  - `type QuizExpired = { prompt: string; answer: string }`
  - `type QuizStatus = ({ kind: 'quiz'; questionsLeft: number; open: QuizQuestionView | null } | { kind: 'coup-de-pouce'; amount: number } | { kind: 'ferme'; reason: 'credits' | 'plafond' | 'questions' | 'aucun-film' }) & { expired: QuizExpired | null }`
  - `type QuizAnswerResult = { outcome: 'juste' | 'faux' | 'temps'; answerIndex: number; answer: string; chosenIndex: number | null; credited: number; newBalance: number; next: QuizStatus }`
  - `class QuizError extends Error { code: 'not-found' | 'closed' | 'invalid' }` (constructeur `(code, message)`, sans
    paramètre-propriété : Node retire les types mais pas cette syntaxe).
  - `quizFilmIds(userId: number): number[]` — films avec une location à `watch_progress >= 80` ou une critique, distincts.
  - `quizStatus(userId: number, nowMs: number): QuizStatus`
  - `type AskDeps = { rand?: () => number; kinds?: readonly QuizKind[]; textlessBackdrop?: (tmdbId: number) => Promise<string | null> }`
  - `askQuestion(userId: number, nowMs: number, deps?: AskDeps): Promise<QuizQuestionView>`
  - `answerQuestion(userId: number, questionId: number, chosenIndex: number | null, nowMs: number): QuizAnswerResult`
  - `claimStarterGift(userId: number, nowMs: number): { given: number; newBalance: number }`
  - `questionImageSource(userId: number, questionId: number): { imagePath: string; crop: RelCrop; revealed: boolean } | null`

Comportement (spec §§ 5.1, 7, 8) :
- `quizStatus` close d'abord, en `temps`, la question ouverte de ce visiteur dont `deadline_ms + QUIZ_GRACE_MS` est
  passé, et la rend dans `expired`. Puis, dans l'ordre : question ouverte non échue → `quiz` avec `open` (quel que
  soit le solde) ; solde > 0 → `ferme/credits` ; aucun film interrogeable → `coup-de-pouce` si jamais reçu, sinon
  `ferme/aucun-film` ; `giftRoomToday` = 0 → `ferme/plafond` ; 3 questions posées aujourd'hui → `ferme/questions` ;
  sinon `quiz` avec `open: null`.
- `askQuestion` : rend la question ouverte s'il y en a une ; sinon exige `quiz`, lève `QuizError('closed')` autrement.
  Film tiré parmi `quizFilmIds` sauf celui de la question précédente du visiteur (permis s'il est le seul) ; sortes
  essayées dans un ordre tiré (`deps.kinds` restreint, pour les tests) ; `image` utilise `deps.textlessBackdrop`
  (défaut : un `file_path` tiré de `getMovieBackdrops`, `null` en cas d'échec ; la sorte est alors sautée). Réservoirs :
  titres = autres films interrogeables du visiteur puis films disponibles du même rayon ; réalisateurs = ceux des films
  disponibles du même rayon. `deadline_ms = nowMs + QUIZ_ANSWER_MS` ; `secondsLeft` = 20 à la pose. Une insertion
  refusée par l'index unique partiel (deux appels simultanés) rend la question ouverte existante.
- `answerQuestion` : dans une transaction ; question d'un autre visiteur ou inconnue → `QuizError('not-found')` ;
  `chosenIndex` hors `null`/0-3 → `QuizError('invalid')` ; déjà répondue → même résultat, sans nouveau crédit ;
  `nowMs > deadline_ms + QUIZ_GRACE_MS` ou `chosenIndex === null` → `temps` ; juste → `grantGift(…, 'quiz', 1, nowMs)`
  (`credited` = 0 si le plafond est atteint entre-temps). Le seuil n'est pas revérifié à la réponse. `next` =
  `quizStatus` après écriture.
- `claimStarterGift` : solde 0, aucun film interrogeable, jamais reçu → `grantStarterGift` ; sinon `QuizError('closed')`.

- [ ] **Step 1 : écrire les tests qui échouent**

En-tête et helpers comme `tests/domain/reservations.test.mjs` ; helpers `user(credits)`, `film({ title, aisle,
actors, directors, year, backdrop })` (JSON `actors` `[{tmdb_id,name,character}]`, `directors` `[{tmdb_id,name}]`),
`watched(u, f, progress)` (ligne `rentals` inactive), `reviewed(u, f)`, `answerOf(id)` (lit `answer_index` en base) ;
`DEPS = { rand: seq(0.1, 0.6, 0.3), textlessBackdrop: async () => null }` ; `T0 = Date.UTC(2026, 11, 12, 10, 0)`.
Tests (noms et assertions) :
```js
test('QUIZ: fermé tant que le solde n\'est pas à zéro', ...)          // credits 1 + film vu → { kind: 'ferme', reason: 'credits', expired: null }
test('QUIZ: films interrogés = vus à 80 % ou critiqués', ...)         // 79 % non, 80 % oui, critique sans location oui, sans doublon,
                                                                       // film passé à is_available = 0 toujours compris
test('QUIZ: à zéro avec un film vu, 3 questions', ...)                // deepEqual { kind: 'quiz', questionsLeft: 3, open: null, expired: null }
test('QUIZ: la question envoyée ne contient pas la réponse', async () => {
  const q = await Z.askQuestion(u, T0, DEPS);
  assert.deepEqual(Object.keys(q).sort(), ['choices', 'hasImage', 'id', 'intro', 'kind', 'prompt', 'secondsLeft']);
  assert.equal(q.secondsLeft, 20);
});
test('QUIZ: redemander rend la même question, comptée une fois', ...) // même id ; status.questionsLeft === 2 ; status.open.id === q.id
test('QUIZ: bonne réponse : +1 crédit, puis fermé car le solde a quitté zéro', ...)
  // { outcome: 'juste', credited: 1, newBalance: 1 } ; next.kind 'ferme', next.reason 'credits' ; une ligne credit_gifts 'quiz'
test('QUIZ: double réponse : un seul crédit, même résultat', ...)     // deux appels deepEqual (hors next) ; solde 1
test('QUIZ: mauvaise réponse : rien perdu, la bonne réponse dite, la suivante possible', ...)
  // outcome 'faux', answer === choices[answerIndex], credited 0, newBalance 0, next { kind: 'quiz', questionsLeft: 2 }
test('QUIZ: après 25 s, temps écoulé', ...)                           // juste à T0 + 24_999 ; 'temps' à T0 + 25_001 même avec la bonne réponse
test('QUIZ: question périmée sans réponse, close au passage suivant', ...)
  // ask à T0 ; quizStatus(u, T0 + 30_000) → expired { prompt, answer } non nul, open null, questionsLeft 2 ; ligne outcome 'temps'
test('QUIZ: 3 questions par jour, de nouveau le lendemain', ...)      // 3 fausses → ferme/questions ; T0 + 1 jour → quiz
test('QUIZ: plafond commun atteint par Michel → fermé « plafond »', ...) // grantGift michel 2, solde remis à 0 → ferme/plafond
test('QUIZ: plafond atteint entre la question et la réponse : bonne réponse sans crédit', ...)
test('QUIZ: le solde a quitté zéro entre la question et la réponse : crédité quand même', ...) // credits = 3 → credited 1, newBalance 4
test('QUIZ: pas deux fois de suite le même film, sauf s\'il est le seul', ...)
test('QUIZ: question d\'image : chemin sans texte, recadrage, révélé après réponse', ...)
  // deps { kinds: ['image'], textlessBackdrop: async () => '/sans-texte.jpg' } → q.hasImage, q.intro === null ;
  // questionImageSource(u, q.id) → { imagePath: '/sans-texte.jpg', revealed: false, crop } ; après réponse revealed true ;
  // questionImageSource(autre, q.id) === null
test('QUIZ: question d\'un autre visiteur : introuvable', ...)        // assert.throws(…, { code: 'not-found' })
test('COUP DE POUCE: à zéro sans film interrogeable, 2 crédits, une seule fois', ...)
  // status { kind: 'coup-de-pouce', amount: 2 } ; claim → { given: 2, newBalance: 2 } ; solde remis à 0 → ferme/aucun-film ;
  // second claim → throws { code: 'closed' }
test('COUP DE POUCE: refusé avec un film interrogeable ou un solde non nul', ...)
```

- [ ] **Step 2 : vérifier l'échec** — `node --test tests/domain/quiz.test.mjs`, Expected : FAIL (module absent).
- [ ] **Step 3 : implémenter** `lib/quiz.ts`.
- [ ] **Step 4 : vérifier le succès** — même commande, puis `node --test tests/domain/credit-gifts.test.mjs tests/domain/quiz-compose.test.mjs`, Expected : PASS.
- [ ] **Step 5 : commit** — `feat(quiz): questions Souvenir et coup de pouce du débutant sur la base`.

### Task 4 : les octets d'image TMDB partagés et le recadrage

**Files :**
- Create : `lib/tmdb-image.ts`, `lib/quiz-image.ts`
- Modify : `app/api/poster/[...path]/route.ts` (utilise `lib/tmdb-image.ts`, mêmes statuts et en-têtes qu'avant)
- Modify : `package.json` (`sharp` passe de `devDependencies` à `dependencies`, même version `^0.35.4`),
  `next.config.ts` (`'sharp'` ajouté à `serverExternalPackages`)
- Test : `tests/domain/quiz-image.test.mjs`

**Interfaces :**
- Produces :
  - `class TmdbImageError extends Error { status: number }` ;
    `getTmdbImageBytes(size: string, path: string): Promise<{ bytes: Buffer; contentType: string; cache: 'HIT' | 'MISS' }>`
    — validation, cache disque `POSTER_CACHE_DIR || .poster-cache` et appel TMDB, repris tels quels de la route ;
    erreurs : 400 (`Invalid size`, `Invalid path`), statut TMDB, 502 (`Fetch error`).
  - `cropDetail(bytes: Buffer, crop: RelCrop): Promise<Buffer>` — JPEG de 640 px de large, fenêtre bornée à l'image ;
    `revealImage(bytes: Buffer): Promise<Buffer>` — JPEG de 960 px de large.

- [ ] **Step 1 : écrire les tests qui échouent**
```js
test('IMAGE: le détail recadré fait 640 px de large, en JPEG', async () => {
  const src = await sharp({ create: { width: 1280, height: 720, channels: 3, background: '#204060' } }).png().toBuffer();
  const out = await I.cropDetail(src, { x: 0.3, y: 0.2, w: 0.4, h: 0.5 });
  const m = await sharp(out).metadata(); assert.equal(m.format, 'jpeg'); assert.equal(m.width, 640);
});
test('IMAGE: une fenêtre qui déborde est ramenée dans l\'image', async () => {
  // { x: 0.9, y: 0.8, w: 0.4, h: 0.5 } ne lève pas et rend un JPEG de 640 px
});
test('IMAGE: l\'image révélée fait 960 px de large', ...);
test('POSTER: la route passe par getTmdbImageBytes', () => {
  assert.match(readText('app/api/poster/[...path]/route.ts'), /getTmdbImageBytes\(/);
});
test('SHARP: dépendance de production et paquet externe du serveur', () => {
  const pkg = JSON.parse(readText('package.json'));
  assert.ok(pkg.dependencies.sharp); assert.ok(!pkg.devDependencies?.sharp);
  assert.match(readText('next.config.ts'), /serverExternalPackages:[^\]]*'sharp'/);
});
```
- [ ] **Step 2 : vérifier l'échec** — `node --test tests/domain/quiz-image.test.mjs`, Expected : FAIL.
- [ ] **Step 3 : implémenter**, déplacer `sharp` dans `package.json` puis `npm install` (met à jour
  `package-lock.json`, à commiter).
- [ ] **Step 4 : vérifier le succès** — même commande, plus `curl -sS -o /dev/null -w '%{http_code}' http://localhost:3005/api/poster/w185/<chemin d'une affiche de la base>`
  sur un serveur de développement lancé sur 3005 (`PORT=3005 DATABASE_PATH=$PWD/zone.db RADARR_API_KEY=factice npx next dev --webpack -p 3005`),
  Expected : `200`, comme avant.
- [ ] **Step 5 : commit** — `feat(quiz): octets TMDB partagés avec les affiches et recadrage par sharp`.

### Task 5 : les routes et le client

**Files :**
- Create : `app/api/me/quiz/route.ts` (GET état, POST question), `app/api/me/quiz/[id]/answer/route.ts` (POST),
  `app/api/me/quiz/[id]/image/route.ts` (GET), `app/api/me/quiz/coup-de-pouce/route.ts` (POST)
- Modify : `src/api/index.ts` (groupe `quiz` après `reservations`, l. ~612 ; types miroirs)
- Test : `tests/domain/quiz-routes.test.mjs`

**Interfaces :**
- Consumes : tâche 3 (toutes ses fonctions et `QuizError`), tâche 4 (`getTmdbImageBytes`, `cropDetail`, `revealImage`).
- Produces (client, `src/api/index.ts`) :
  - types `QuizKind`, `QuizQuestion` (= `QuizQuestionView`), `QuizStatusResponse` (= `QuizStatus`), `QuizAnswer`
    (= `QuizAnswerResult`), recopiés de `lib/quiz.ts` ;
  - `export const quiz = { status(): Promise<QuizStatusResponse>; ask(): Promise<QuizQuestion>; answer(id: number, choice: number | null): Promise<QuizAnswer>; imageUrl(id: number, revealed: boolean): string; claimStarter(): Promise<{ given: number; newBalance: number }> }`
    — `imageUrl` rend `/api/me/quiz/${id}/image` et, révélée, `…?revele=1` (l'adresse change pour que le navigateur
    recharge l'image).
- Routes : session par `getUserFromSession(cookieStore.get('session')?.value)`, 401 `Non authentifié` ;
  `QuizError` → `{ error, code }` avec 404 (`not-found`), 409 (`closed`), 400 (`invalid`) ; identifiant non entier
  positif → 404 ; corps de réponse : `{ choice: number | null }`, illisible → 400. GET état et GET image :
  `Cache-Control: no-store`. Image : `questionImageSource` nul → 404 ; sinon octets `w1280` par `getTmdbImageBytes`,
  puis `cropDetail` (ouverte) ou `revealImage` (répondue), `Content-Type: image/jpeg` ; `TmdbImageError` → son statut.

- [ ] **Step 1 : écrire les tests qui échouent** — analyse du source, comme `tests/domain/notices-routes.test.mjs` :
```js
const ROUTES = ['app/api/me/quiz/route.ts', 'app/api/me/quiz/[id]/answer/route.ts', 'app/api/me/quiz/[id]/image/route.ts', 'app/api/me/quiz/coup-de-pouce/route.ts'];
test('ROUTES QUIZ: chaque route vérifie la session', ...);            // /getUserFromSession\(/ et /status:\s*401/ dans chacune
test('ROUTES QUIZ: les erreurs du quiz ont leur statut', ...);        // /instanceof QuizError/ ; /'not-found'.*404/s ; /409/ ; /400/
test('ROUTES QUIZ: état et image jamais en cache', ...);              // /no-store/ dans route.ts et image/route.ts
test('ROUTES QUIZ: l\'image passe par cropDetail tant que la question est ouverte', ...); // /cropDetail\(/ et /revealImage\(/
```
et du client, comme `tests/domain/api-errors.test.mjs` (`globalThis.fetch` remplacé) :
```js
test('CLIENT QUIZ: la réponse part en POST avec le choix', async () => {
  // fetch espion : url === '/api/me/quiz/7/answer', method 'POST', JSON.parse(body) deepEqual { choice: 2 }
});
test('CLIENT QUIZ: adresse de l\'image', () => {
  assert.equal(quiz.imageUrl(7, false), '/api/me/quiz/7/image');
  assert.equal(quiz.imageUrl(7, true), '/api/me/quiz/7/image?revele=1');
});
```
- [ ] **Step 2 : vérifier l'échec** — `node --test tests/domain/quiz-routes.test.mjs`, Expected : FAIL.
- [ ] **Step 3 : implémenter** les quatre routes et le groupe `quiz`.
- [ ] **Step 4 : vérifier le succès** — même commande, Expected : PASS ; puis `npx tsc --noEmit -p .` sans erreur
  nouvelle dans les fichiers touchés.
- [ ] **Step 5 : commit** — `feat(quiz): routes /api/me/quiz et client de la borne`.

### Task 6 : Michel passe par le registre

**Files :**
- Modify : `lib/chat-tools.ts:119-135` (`add_credits`), `lib/chat.ts:69-74` (une ligne au « MINIGAME CREDITS »)
- Test : `tests/domain/chat-credits.test.mjs`

**Interfaces :**
- Consumes : `grantGift(userId, 'michel', amount, Date.now())` (tâche 1).
- Produces : sortie de `add_credits` = `{ action: 'credits', amount: given, newBalance, reason }`, plus `refused: true`
  quand `given` vaut 0. `ManagerChat.tsx:53-55` continue de relire le compte sur `action === 'credits'` : inchangé.
- Ligne ajoutée au prompt, à la fin de « MINIGAME CREDITS », dans l'écriture du prompt (sans accents) :
  `- Le serveur plafonne tes cadeaux : 2 credits par jour au plus, quiz de la borne compris. Si \`add_credits\` repond refused, refuse dans ton style, par exemple "J'ai deja ete genereux aujourd'hui, reviens demain."`

- [ ] **Step 1 : écrire les tests qui échouent** (base en mémoire, en-tête de `reservations.test.mjs`) :
```js
const { createChatTools } = await import('../../lib/chat-tools.ts');
const run = (u, amount) => createChatTools(u).add_credits.execute({ amount, reason: 'anecdote' }, { toolCallId: 't', messages: [] });
test('MICHEL: il donne au plus ce qui reste du plafond du jour', async () => {
  const u = user(0);
  assert.deepEqual(await run(u, 3), { action: 'credits', amount: 2, newBalance: 2, reason: 'anecdote' });
  assert.deepEqual(await run(u, 1), { action: 'credits', amount: 0, newBalance: 2, reason: 'anecdote', refused: true });
});
test('MICHEL: le quiz et Michel partagent le plafond', async () => {
  const u = user(0); G.grantGift(u, 'quiz', 1, Date.now());
  assert.equal((await run(u, 3)).amount, 1);
});
test('MICHEL: son contexte annonce le plafond', () => {
  assert.match(readText('lib/chat.ts'), /2 credits par jour au plus, quiz de la borne compris/);
  assert.match(readText('lib/chat.ts'), /J'ai deja ete genereux aujourd'hui, reviens demain\./);
});
```
- [ ] **Step 2 : vérifier l'échec** — `node --test tests/domain/chat-credits.test.mjs`, Expected : FAIL.
- [ ] **Step 3 : implémenter.**
- [ ] **Step 4 : vérifier le succès** — même commande, Expected : PASS.
- [ ] **Step 5 : commit** — `feat(michel): ses crédits offerts passent par le registre et le plafond commun`.

### Task 7 : la logique pure de la borne

**Files :**
- Create : `src/components/kiosk/kiosk-quiz-logic.ts` (seul import de valeur : `../../utils/rental-rules.ts` ; types
  `KioskReviewState` et ceux du client en `import type`)
- Test : `tests/domain/kiosk-quiz-logic.test.mjs`

**Interfaces :**
- Produces :
  - `QUIZ_NAME = 'Le Hess Quizz'` ; `STARTER_TEXT` (texte exact des contraintes) ; `STARTER_SIGNATURE = '— Michel'` ;
    `STARTER_BUTTON = 'Merci Michel (+2 crédits)'` ; `TIPS_TITLE = 'Pour en regagner tout de suite :'`.
  - `QUIZ_TEXTS = { jouer: 'Jouer', suivante: 'Question suivante', fermer: 'Fermer', imageAlt: 'Un détail d\'une image du film', panne: 'Le Hess Quizz ne répond pas. Réessayez dans un instant.', reponsePerdue: 'Votre réponse n\'est pas partie. Touchez-la à nouveau.', cadeauPerdu: 'Le cadeau n\'a pas pu être reçu. Réessayez dans un instant.' }`.
  - `type CreditHelpRequest = { from: 'fiche'; filmTitle: string; cost: number; resume: () => void } | { from: 'compte'; start: 'quiz' | 'panneau' }`.
  - `type CreditTip = { kind: 'rembobiner' | 'rendre' | 'critique'; filmId: number; text: string }` ;
    `creditTips(i: { rentals: ReadonlyArray<{ filmId: number; rentedAt: number; watchProgress: number; rewindClaimed: boolean }>; reviewableFilmIds: readonly number[]; titleOf: (filmId: number) => string | null; nowMs: number; timeZone?: string }): CreditTip[]`
    — rembobiner (`canRewind`), puis rendre (`isEarlyReturn`, heure = `rentedAt + EARLY_RETURN_MS` à Paris, écrite
    `21 h 40` avec deux espaces insécables), puis critique ; un film sans titre connu est sauté.
  - `questionsLeftText(n: number): string` — `encore 1 question aujourd'hui`, `encore 3 questions aujourd'hui`.
  - `type HelpQuizLine = { kind: 'quiz'; title: string; detail: string } | { kind: 'coup-de-pouce' } | { kind: 'info'; text: string } | { kind: 'aucun' }` ;
    `helpQuizLine(status: QuizStatusResponse | null): HelpQuizLine`.
  - `accountQuizLine(status: QuizStatusResponse | null, credits: number): { label: string; detail: string | null; button: { label: string; start: 'quiz' | 'panneau' } | null } | null`.
  - `answerLine(r: { outcome: 'juste' | 'faux' | 'temps'; answer: string; credited: number }): string` ;
    `expiredLine(e: { answer: string }): string`.
  - `secondsShown(deadlineAtMs: number, nowMs: number): number` = `max(0, ceil((deadlineAtMs − nowMs) / 1000))`.
  - `afterAnswerActions(i: { next: QuizStatusResponse; credits: number; request: CreditHelpRequest }): ('suivante' | 'louer' | 'fermer')[]`
    — `suivante` si `next.kind === 'quiz'` ; `louer` si la demande vient d'une fiche et `credits >= cost` ; `fermer` toujours, en dernier.

- [ ] **Step 1 : écrire les tests qui échouent**
```js
test('TEXTES: le nom et la phrase de Michel, mot pour mot', () => {
  assert.equal(L.QUIZ_NAME, 'Le Hess Quizz');
  assert.equal(L.STARTER_TEXT, "T'as cramé tous tes crédits sans regarder un seul film jusqu'au bout ? Tiens, j'te file 2 crédits, va louer ton film. Tu me fais de la peine.");
  assert.equal(L.STARTER_SIGNATURE, '— Michel'); assert.equal(L.STARTER_BUTTON, 'Merci Michel (+2 crédits)');
});
test('ASTUCES: seulement ce qui rapporte tout de suite, dans l\'ordre', () => {
  const now = Date.UTC(2026, 11, 12, 13, 0);                       // 14 h à Paris
  const tips = L.creditTips({ nowMs: now, timeZone: 'Europe/Paris', reviewableFilmIds: [3],
    titleOf: (id) => ({ 1: 'Alien', 2: 'Heat', 3: 'Ran' })[id] ?? null,
    rentals: [
      { filmId: 1, rentedAt: now - 10 * 3_600_000, watchProgress: 85, rewindClaimed: false },  // rembobinable, hors délai
      { filmId: 2, rentedAt: now - 3_600_000 + 40 * 60_000, watchProgress: 10, rewindClaimed: false }, // dans les 8 h
      { filmId: 4, rentedAt: now, watchProgress: 90, rewindClaimed: false },                     // titre inconnu
    ] });
  assert.deepEqual(tips.map((t) => t.text), ['Rembobiner « Alien »', 'Rendre « Heat » avant 21 h 40', 'Écrire votre critique de « Ran »']);
});
test('QUIZ: la ligne du panneau selon l\'état du serveur', () => {
  assert.deepEqual(L.helpQuizLine({ kind: 'quiz', questionsLeft: 3, open: null, expired: null }),
    { kind: 'quiz', title: 'Le Hess Quizz : +1 crédit par bonne réponse', detail: 'encore 3 questions aujourd\'hui' });
  assert.deepEqual(L.helpQuizLine({ kind: 'coup-de-pouce', amount: 2, expired: null }), { kind: 'coup-de-pouce' });
  assert.deepEqual(L.helpQuizLine({ kind: 'ferme', reason: 'plafond', expired: null }), { kind: 'info', text: 'Vous avez gagné vos 2 crédits du jour. Revenez demain.' });
  assert.deepEqual(L.helpQuizLine({ kind: 'ferme', reason: 'questions', expired: null }), { kind: 'info', text: 'Plus de question aujourd\'hui. Revenez demain.' });
  for (const reason of ['credits', 'aucun-film']) assert.deepEqual(L.helpQuizLine({ kind: 'ferme', reason, expired: null }), { kind: 'aucun' });
  assert.deepEqual(L.helpQuizLine(null), { kind: 'aucun' });
});
test('COMPTE: la ligne de « Mon compte », seulement à zéro', () => {
  assert.equal(L.accountQuizLine({ kind: 'quiz', questionsLeft: 2, open: null, expired: null }, 1), null);
  assert.deepEqual(L.accountQuizLine({ kind: 'quiz', questionsLeft: 2, open: null, expired: null }, 0),
    { label: 'Le Hess Quizz', detail: 'encore 2 questions aujourd\'hui', button: { label: 'Jouer', start: 'quiz' } });
  assert.deepEqual(L.accountQuizLine({ kind: 'coup-de-pouce', amount: 2, expired: null }, 0),
    { label: 'Un cadeau de Michel', detail: null, button: { label: 'Voir', start: 'panneau' } });
  assert.deepEqual(L.accountQuizLine({ kind: 'ferme', reason: 'plafond', expired: null }, 0),
    { label: 'Le Hess Quizz', detail: 'vos 2 crédits du jour sont gagnés, revenez demain', button: null });
  assert.equal(L.accountQuizLine({ kind: 'ferme', reason: 'aucun-film', expired: null }, 0), null);
});
test('RÉPONSE: les phrases après une réponse', () => {
  assert.equal(L.answerLine({ outcome: 'juste', answer: 'Leonardo DiCaprio', credited: 1 }), 'Bonne réponse ! +1 crédit');
  assert.equal(L.answerLine({ outcome: 'juste', answer: 'Leonardo DiCaprio', credited: 0 }), 'Bonne réponse ! Vos 2 crédits du jour sont déjà gagnés.');
  assert.equal(L.answerLine({ outcome: 'faux', answer: 'Leonardo DiCaprio', credited: 0 }), 'Raté : c\'était Leonardo DiCaprio.');
  assert.equal(L.answerLine({ outcome: 'temps', answer: 'Leonardo DiCaprio', credited: 0 }), 'Temps écoulé : c\'était Leonardo DiCaprio.');
  assert.equal(L.expiredLine({ answer: '2012' }), 'Question précédente, temps écoulé : c\'était 2012.');
});
test('COMPTE À REBOURS et suites', () => {
  assert.equal(L.secondsShown(10_000, 0), 10); assert.equal(L.secondsShown(10_000, 9_001), 1); assert.equal(L.secondsShown(10_000, 12_000), 0);
  const fiche = { from: 'fiche', filmTitle: 'Heat', cost: 1, resume: () => {} };
  assert.deepEqual(L.afterAnswerActions({ next: { kind: 'ferme', reason: 'credits', expired: null }, credits: 1, request: fiche }), ['louer', 'fermer']);
  assert.deepEqual(L.afterAnswerActions({ next: { kind: 'quiz', questionsLeft: 2, open: null, expired: null }, credits: 0, request: fiche }), ['suivante', 'fermer']);
  assert.deepEqual(L.afterAnswerActions({ next: { kind: 'ferme', reason: 'credits', expired: null }, credits: 1, request: { from: 'compte', start: 'quiz' } }), ['fermer']);
});
```
- [ ] **Step 2 : vérifier l'échec** — `node --test tests/domain/kiosk-quiz-logic.test.mjs`, Expected : FAIL.
- [ ] **Step 3 : implémenter.**
- [ ] **Step 4 : vérifier le succès** — même commande, Expected : PASS.
- [ ] **Step 5 : commit** — `feat(borne): logique du Hess Quizz et des astuces (textes, lignes, compte à rebours)`.

### Task 8 : les écrans du quiz et du panneau « Crédits insuffisants »

**Files :**
- Create : `src/components/kiosk/useHessQuiz.ts`, `src/components/kiosk/KioskCreditHelp.tsx`,
  `src/components/kiosk/KioskQuiz.tsx`, `src/components/kiosk/KioskQuiz.module.css`
- Test : `tests/domain/kiosk-quiz-wiring.test.mjs`

**Interfaces :**
- Consumes : client `quiz` (tâche 5), logique (tâche 7), `insufficientText`/`bonusLine` (`kiosk-account-logic.ts`),
  `reviewStateFor` (`kiosk-logic.ts:448`), store (`rentals`, `userReviews`, `reviewEligibility`, `weeklyBonusStatus`,
  `claimWeeklyBonus`, `authUser`), `KioskNoticeSpec`.
- Produces :
  - `useHessQuiz(): { status: QuizStatusResponse | null; failed: boolean; question: QuizQuestion | null; deadlineAtMs: number | null; result: QuizAnswer | null; busy: boolean; refresh(): Promise<void>; ask(): Promise<void>; answer(choice: number | null): Promise<void>; claimStarter(): Promise<boolean> }`
    — un appel à la fois ; `deadlineAtMs = Date.now() + secondsLeft × 1000` à la réception ; à l'échéance, une seule
    réponse `null` part d'elle-même ; un gain met le solde du store à jour par
    `useStore.setState((s) => s.authUser ? { authUser: { ...s.authUser, credits: newBalance } } : {})` (le store n'est
    pas modifié) ; tout l'état se vide quand `authUser?.id` change ; une panne laisse les boutons actifs et met
    `failed`.
  - À l'ouverture du panneau, `fetchMe()` relit le compte (locations, critiques, éligibilité) avant le calcul des
    astuces, et `refresh()` relit l'état du quiz.
  - `KioskCreditHelp(props: { request: CreditHelpRequest; films: Film[]; onClose(): void; onOpenAccount(): void; onReview(filmId: number): void; onNotice(n: KioskNoticeSpec | null): void })`
    — le panneau de la spec § 5.2 (titre et texte de `insufficientText` quand la demande vient d'une fiche ; bonus avec
    « Recevoir N crédits » qui enchaîne sur `request.resume()` ; astuces de `creditTips`, bouton `+1` : rembobiner et
    rendre → `onOpenAccount()`, critique → `onReview(filmId)` ; ligne de `helpQuizLine` ; bloc du coup de pouce avec
    `STARTER_TEXT`, `STARTER_SIGNATURE`, `STARTER_BUTTON` ; `expiredLine` si l'état en porte une ; « Louer « X » »
    dès que le solde suffit, qui ferme puis appelle `request.resume()` ; « Fermer »). Il s'ouvre directement sur
    l'écran du quiz quand `request` vaut `{ from: 'compte', start: 'quiz' }`.
  - `KioskQuiz(props: { state: ReturnType<typeof useHessQuiz>; request: CreditHelpRequest; credits: number; onDone(action: 'louer' | 'fermer'): void })`
    — l'écran de la spec § 7.4 : `QUIZ_NAME`, compte à rebours (`secondsShown`, rafraîchi chaque seconde ; sous « moins
    de mouvement », le chiffre seul), `intro`, `prompt`, image `quiz.imageUrl(id, revealed)` avec `QUIZ_TEXTS.imageAlt`,
    quatre boutons en grille 2 × 2, puis `answerLine`, la bonne réponse mise en évidence, `questionsLeftText` et les
    boutons de `afterAnswerActions`.
  - Attributs de test : `data-testid="borne-aide-credits"` (panneau), `"borne-quiz"` (écran), `"borne-quiz-choix"`
    (chaque réponse), `"borne-coup-de-pouce"` (bouton du cadeau).
  - CSS : classes des panneaux existants (`KioskPanels.module.css` : `.kSearchPane`, `.kBonusLine`, `.kNoticeBtn`,
    `.kNoticeBtnPrimary`, `.kSearchResults`) ; `KioskQuiz.module.css` pour la grille, le compte à rebours, l'image,
    les états juste/faux ; tailles en `cqw`, boutons `min-height: max(48px, 11cqw)`.

- [ ] **Step 1 : écrire les tests de câblage qui échouent** (lecture du source, `tests/helpers/repo.mjs`) :
```js
const NEW = ['useHessQuiz.ts', 'KioskCreditHelp.tsx', 'KioskQuiz.tsx'].map((f) => `src/components/kiosk/${f}`);
test('QUIZ BORNE: aucun bouton éteint', () => { for (const p of NEW) assert.doesNotMatch(readText(p), /\bdisabled\b/); });
test('QUIZ BORNE: l\'état se vide au changement de compte', () => { assert.match(readText(NEW[0]), /authUser\?\.id/); });
test('QUIZ BORNE: le compte à rebours part des secondes envoyées', () => {
  const src = readText(NEW[0]); assert.match(src, /secondsLeft\s*\*\s*1000/); assert.doesNotMatch(src, /deadline_ms/);
});
test('QUIZ BORNE: les textes viennent de la logique testée', () => {
  for (const name of ['QUIZ_NAME', 'STARTER_TEXT', 'answerLine', 'helpQuizLine', 'creditTips'])
    assert.ok(NEW.some((p) => readText(p).includes(name)), name);
});
test('QUIZ BORNE: le solde suit le serveur sans toucher au store', () => { assert.match(readText(NEW[0]), /newBalance/); });
```
- [ ] **Step 2 : vérifier l'échec** — `node --test tests/domain/kiosk-quiz-wiring.test.mjs`, Expected : FAIL.
- [ ] **Step 3 : implémenter** le crochet, les deux composants et la feuille de style.
- [ ] **Step 4 : vérifier le succès** — même commande et `node --test tests/domain/kiosk-wiring.test.mjs`
  (interdits de la borne : `backdrop-filter`, `<canvas`, `three`…), Expected : PASS ; `npx tsc --noEmit -p .` sans
  erreur nouvelle.
- [ ] **Step 5 : commit** — `feat(borne): panneau « Crédits insuffisants » et écran du Hess Quizz`.

### Task 9 : le branchement dans la fiche, la vue et le geste retour

**Files :**
- Modify : `src/components/kiosk/KioskAction.tsx:236-262` (branche `insufficient`) et ses props
- Modify : `src/components/kiosk/KioskView.tsx` (état, calque, `atRest`, `back()`, les deux `<KioskAction>` l. ~1055 et ~1079)
- Modify : `src/components/kiosk/kiosk-logic.ts:516-591` (`kioskBackAction`)
- Test : `tests/domain/kiosk-logic.test.mjs` (ajout), `tests/domain/kiosk-quiz-wiring.test.mjs` (ajout)

**Interfaces :**
- Consumes : `KioskCreditHelp`, `CreditHelpRequest` (tâches 7-8).
- Produces :
  - `KioskAction` reçoit `onCreditHelp: (request: CreditHelpRequest) => void` ; sa branche `insufficient` devient :
    relire le bonus (`await state.refreshWeeklyBonus()`), puis
    `onCreditHelp({ from: 'fiche', filmTitle: film.title, cost, resume: () => { void press(); } })`. Elle ne construit
    plus d'avis.
  - `KioskView` : `const [creditHelp, setCreditHelp] = useState<CreditHelpRequest | null>(null)` ; calque
    `styles.kLayer` rendu après celui de « Mon compte », `inert` quand un avis, une attente ou la connexion est
    au-dessus ; « Mon compte » devient `inert` tant que `creditHelp !== null` ; `atRest` exige `creditHelp === null` ;
    `onOpenAccount` = `setCreditHelp(null); setAccountOpen(true)` ; `onReview` = `setCreditHelp(null); setReviewFilmId(id)` ;
    `setCreditHelp(null)` quand `authUser?.id` change.
  - `kioskBackAction` : nouveau champ `creditHelpOpen: boolean` du paramètre et action `'close-credit-help'`, placée
    juste après `reviewOpen` ; `back()` la traduit en `setCreditHelp(null)`.

- [ ] **Step 1 : écrire les tests qui échouent**
```js
// tests/domain/kiosk-logic.test.mjs — BASE = un état où tous les champs booléens du paramètre de kioskBackAction
// valent false (reprendre celui des tests existants de kioskBackAction s'il y en a un) :
test('RETOUR: le panneau des crédits se ferme avant la fiche et le compte, après une critique', () => {
  assert.equal(K.kioskBackAction({ ...BASE, creditHelpOpen: true, detailOpen: true, accountOpen: true }), 'close-credit-help');
  assert.equal(K.kioskBackAction({ ...BASE, creditHelpOpen: true, reviewOpen: true }), 'close-review');
  assert.equal(K.kioskBackAction({ ...BASE, creditHelpOpen: true, noticeOpen: true, noticeClosable: true }), 'close-notice');
});
// tests/domain/kiosk-quiz-wiring.test.mjs
test('FICHE: « Crédits insuffisants » ouvre le panneau, plus l\'ancien avis', () => {
  const src = readText('src/components/kiosk/KioskAction.tsx');
  assert.match(src, /onCreditHelp\(\{\s*from: 'fiche'/); assert.doesNotMatch(src, /insufficientText\(/);
});
test('VUE: le panneau est branché, fermé par le geste retour', () => {
  const src = readText('src/components/kiosk/KioskView.tsx');
  assert.match(src, /<KioskCreditHelp/); assert.match(src, /'close-credit-help'/);
  assert.equal((src.match(/onCreditHelp=\{setCreditHelp\}/g) || []).length >= 2, true);
});
```
- [ ] **Step 2 : vérifier l'échec** — `node --test tests/domain/kiosk-logic.test.mjs tests/domain/kiosk-quiz-wiring.test.mjs`, Expected : FAIL.
- [ ] **Step 3 : implémenter.** `KioskView.tsx` ne gagne que le branchement décrit (une trentaine de lignes au plus).
- [ ] **Step 4 : vérifier le succès** — même commande, plus `node --test tests/domain/kiosk-account-logic.test.mjs`
  (`insufficientText` reste exporté et testé, il sert au panneau), Expected : PASS.
- [ ] **Step 5 : commit** — `feat(borne): la fiche ouvre le panneau des crédits ; geste retour`.

### Task 10 : la ligne du Hess Quizz dans « Mon compte »

**Files :**
- Create : `src/components/kiosk/KioskQuizLine.tsx`
- Modify : `src/components/kiosk/KioskAccount.tsx` (prop `onCreditHelp`, ligne posée juste après le bloc
  `data-testid="borne-bonus"`, l. ~237-249) ; `KioskView.tsx` (`onCreditHelp={setCreditHelp}` sur `<KioskAccount>`)
- Test : `tests/domain/kiosk-quiz-wiring.test.mjs` (ajout)

**Interfaces :**
- Consumes : `accountQuizLine` (tâche 7), `quiz.status()` (tâche 5), `useCredits`.
- Produces : `KioskQuizLine(props: { onCreditHelp: (r: CreditHelpRequest) => void })` — lit l'état du quiz à l'ouverture
  et à chaque changement de solde, seulement à zéro ; rend la ligne de `accountQuizLine` dans le style `.kBonusLine`
  (`data-testid="borne-quiz-ligne"`), son bouton appelle `onCreditHelp({ from: 'compte', start })` ; rien en cas de
  panne de lecture.

- [ ] **Step 1 : écrire le test qui échoue**
```js
test('COMPTE: la ligne du quiz suit celle du bonus', () => {
  const src = readText('src/components/kiosk/KioskAccount.tsx');
  assert.ok(src.indexOf('<KioskQuizLine') > src.indexOf('data-testid="borne-bonus"'));
  assert.match(readText('src/components/kiosk/KioskQuizLine.tsx'), /accountQuizLine\(/);
});
```
- [ ] **Step 2 : vérifier l'échec** — `node --test tests/domain/kiosk-quiz-wiring.test.mjs`, Expected : FAIL.
- [ ] **Step 3 : implémenter** `KioskQuizLine.tsx` et le branchement dans `KioskAccount.tsx` et `KioskView.tsx`.
- [ ] **Step 4 : vérifier le succès** — même commande, Expected : PASS.
- [ ] **Step 5 : commit** — `feat(borne): le Hess Quizz dans « Mon compte »`.

### Task 11 : parcours réel, build de production et captures

**Files :**
- Create : `tests/e2e/borne-quiz.e2e.cjs` (outils de `tests/e2e/outils.cjs` : `lance`, `visiteur`, `entre`, `sql`)
- Modify : `package.json` (script `"test:e2e:quiz": "node tests/e2e/borne-quiz.e2e.cjs"`)

- [ ] **Step 1 : écrire le parcours** (même forme que `borne-reservations.e2e.cjs` : `dit(bon, texte)`, ménage dans le
  `finally`) :
  1. compte `visiteur()`, solde mis à 0 par `sql`, une location inactive à `watch_progress = 100` sur un film qui a
     acteurs et réalisateur ; « LOUER » sur un autre film → `[data-testid="borne-aide-credits"]` visible, il contient
     « Le Hess Quizz » ; « Jouer » → `[data-testid="borne-quiz"]` avec 4 `[data-testid="borne-quiz-choix"]` ;
  2. lire `answer_index` en base, toucher ce choix → « Bonne réponse » affiché, solde 1 en base, une ligne
     `credit_gifts` `quiz` ; « Louer « X » » proposé ;
  3. la réponse réseau de `POST /api/me/quiz` (par `api(page, 'POST', '/api/me/quiz')` sur un compte remis à 0) n'a
     pas de clé `answer_index` ni `answerIndex` ;
  4. image : insérer par `sql` une question ouverte `kind = 'image'` dont `image_path` est le chemin du `backdrop_url`
     d'un film de la base, puis `GET /api/me/quiz/<id>/image` → 200, `image/jpeg`, plus de 1 000 octets ;
  5. second compte sans location, solde 0 : « LOUER » → texte de Michel mot pour mot (importé de
     `kiosk-quiz-logic.ts`) ; `[data-testid="borne-coup-de-pouce"]` → solde 2 ; solde remis à 0 → plus de cadeau.
- [ ] **Step 2 : build de production et serveur** — arrêter le serveur déjà lancé sur 3004 s'il y en a un, puis
  `rm -rf .next && npm run build`, liens `public` et `.next/static` dans `.next/standalone` (recette de
  `borne-recettes-verification`), `cd .next/standalone && node -e "require('sharp'); console.log('sharp ok')"` →
  Expected : `sharp ok` ; lancer le serveur autonome sur 3004 (`PORT=3004 HOSTNAME=0.0.0.0 DATABASE_PATH=<worktree>/zone.db RADARR_API_KEY=factice node --env-file=<worktree>/.env server.js`).
- [ ] **Step 3 : lancer le parcours** — `E2E_URL=http://localhost:3004/ npm run test:e2e:quiz`, Expected : aucune ligne `ÉCHEC`.
- [ ] **Step 4 : suite complète** — `npm run test:phase`, Expected : mêmes échecs que la référence de la tâche 1,
  aucun nouveau.
- [ ] **Step 5 : régler le recadrage à l'œil** — sur cinq films de la base, afficher les détails recadrés (route
  image) ; ajuster `randomCrop` si un détail est illisible ou donne la réponse ; refaire `quiz-compose.test.mjs`.
- [ ] **Step 6 : captures pour Rusmir** (Chrome 412 × 915 et PC) : le panneau « Crédits insuffisants » avec astuces et
  quiz ; une question texte ; une question d'image ; une bonne et une mauvaise réponse ; le coup de pouce ; la ligne
  de « Mon compte ». Les lui montrer **avant** tout push.
- [ ] **Step 7 : commit** — `test(borne): parcours du Hess Quizz dans un vrai Chrome`. Ne pas pousser.
