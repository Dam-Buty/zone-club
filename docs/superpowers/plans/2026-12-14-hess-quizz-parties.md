# Le Hess Quizz en parties de 4 questions — plan d'implémentation

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal :** le Hess Quizz se joue en parties de 4 questions qui rapportent 3, 2, 1 ou 0 crédit à la fin, une partie par
jour et trois par semaine ; le plafond commun avec Michel passe à 3 ; Michel ne donne plus rien à 0 ou 1 crédit ; les
questions ne répètent plus le titre ; une partie interrompue reprend le même jour et se termine à minuit.

**Architecture :** la première version est faite (HEAD `424697e`, plan `2026-12-12-borne-hess-quizz.md`). Ce plan la
transforme : des règles pures (`lib/quiz-rules.ts`), une table `quiz_games` à laquelle chaque question se rattache,
`lib/quiz.ts` qui ouvre, joue et solde les parties, puis la borne (types du client, logique pure, écrans).

**Tech Stack :** Next.js 16, React 19, Zustand 5, better-sqlite3, `sharp` 0.35, `node --test`, playwright-core (e2e).

**Spec :** `docs/superpowers/specs/2026-12-11-borne-quiz-credits-design.md`, **§ 14** (révision validée par Rusmir le
14/12/2026, commit `424697e`). Le § 14 prime sur les sections qu'il remplace ; le reste du document tient.

## Global Constraints

- Worktree `/Users/rusmirsadikovic/projetsperso/video-club-webgpu-commandes`, branche `feat/borne-quiz-credits`.
  Serveurs sur **3004/3005**, **jamais 3000**. Un serveur de production tourne sur 3004 (PID 17640, ancien build) :
  seule la tâche 8 l'arrête et le relance.
- Une **partie** = **4 questions**, **20 s** chacune, **5 s** de marge serveur. Barème à la fin : **4 justes → 3,
  3 → 2, 2 → 1, 1 → 1 (« pour la charité »), 0 → 0**.
- **1 partie par jour de Paris**, **3 par semaine** (lundi 0 h – dimanche minuit, heure de Paris). Une partie compte
  dès que sa **première question est posée**.
- Le quiz ne s'ouvre **qu'à zéro crédit**, vérifié **au début de la partie seulement**.
- **Plafond commun quiz + Michel : 3 crédits offerts par jour de Paris.** Le gain d'une partie compte dans le plafond
  du **jour de la partie**. Une ligne de registre **par partie**.
- Partie interrompue : reprise le même jour ; à minuit, fin avec ce qu'elle a (questions non posées = ratées), gain
  versé à la première lecture qui suit.
- Michel : à 0 ou 1 crédit, il ne donne rien et envoie au Hess Quizz ; ses paliers à anecdote ne changent pas.
- Questions : la première ligne « Vous avez regardé « X ». » reste (sauf pour l'image) ; la question ne répète pas le
  titre.
- Coup de pouce inchangé : 2 crédits, une fois par compte, hors plafond, texte de Michel mot pour mot.
- Le téléphone ne reçoit jamais l'indice de la bonne réponse, ni l'image entière ou son adresse avant la réponse.
- Jamais d'attribut `disabled` ; boutons d'au moins 48 px ; textes en français ; **U+00A0** avant `?`, `!` et `:`
  dans les textes de la borne (constante `NBSP`).
- Fichiers ≤ 1 000 lignes : `KioskView.tsx`, `kiosk-logic.ts`, `src/store/index.ts` dépassent déjà et ne sont pas
  touchés ; `src/api/index.ts` (919 lignes) ne reçoit que les types.
- Logique pure de la borne : imports de valeur avec extension `.ts` seulement, le reste en `import type`.
- **Pas de `grep`, `rg` ni `sed` par motif dans Bash** (un crochet les bloque) : lire avec Read, ou chercher avec un
  petit script `python3`.
- Git : jamais `git add -A` ; ne jamais commiter `.env`, `zone.db`, `AGENTS.md` (modifié hors chantier),
  `next-env.d.ts`. Rien n'est poussé. Chaque commit se termine par :
  `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>` et
  `Claude-Session: https://claude.ai/code/session_01MRKuaMk34gPbPXnFZmX91f`.
- Suite : `npm run test:phase`. Échecs connus avant ce chantier, à l'identique :
  `/private/tmp/claude-501/-Users-rusmirsadikovic-projetsperso-video-club-webgpu/90d0bcc1-f47d-4ae4-919f-f1ba2857925e/scratchpad/quiz-baseline-echecs.txt`
  (9 tests). Aucun échec **nouveau** n'est admis.
- Date de départ des tests : `T0 = Date.UTC(2026, 11, 14, 10, 0)`, **lundi** 14/12 à 11 h à Paris.

## Review Focus

1. **Écran fermé au milieu d'une partie, retour le même jour** : la question manquée apparaît en « temps écoulé », la
   partie reprend à la question suivante, elle n'est comptée qu'une fois — tests `REPRISE` (tâche 5).
2. **Partie laissée inachevée au-delà de minuit** : soldée à la première lecture du lendemain, gain dans le plafond du
   jour de la partie, résultat montré une seule fois — tests `MINUIT` et `RÉSULTAT` (tâche 5).
3. **Double appui ou deux onglets sur « Jouer »** : une seule partie, une seule question ouverte — index unique
   partiel (tâche 2) et test `deux demandes simultanées` (tâche 4).
4. **Fin de semaine** : le samedi ou le dimanche, la borne ne promet pas plus de parties qu'il n'en reste de jours —
   `playableGamesLeft` (tâche 2) et test `dimanche` (tâche 4).
5. **Un seul film regardé** : quatre questions différentes, et aucune question sur un rôle ne donne la réponse d'une
   précédente (« Qui joue Jim ? » puis « Quel personnage joue Paul Reiser ? ») — tâches 3 et 4.

---

### Task 1 : le plafond commun à 3, et Michel qui envoie au Hess Quizz

**Files :**
- Modify : `lib/credit-gifts.ts` (`DAILY_GIFT_CAP`, commentaire d'en-tête)
- Modify : `lib/chat.ts:71` et `lib/chat.ts:75`, `lib/chat-tools.ts:120` (description de `add_credits`)
- Test : `tests/domain/credit-gifts.test.mjs`, `tests/domain/chat-credits.test.mjs`, et dans
  `tests/domain/quiz.test.mjs` seulement les deux tests dont les nombres dépendent du plafond (`plafond commun atteint
  par Michel`, `plafond atteint entre la question et la réponse`) : leurs dons passent de 2 à 3. Les autres tests du
  quiz sont réécrits aux tâches 4 et 5.

**Interfaces :**
- Produces : `DAILY_GIFT_CAP = 3` ; `grantGift`, `giftRoomToday`, `giftsToday` inchangés de signature.

- [ ] **Step 1 : écrire les tests qui échouent**

Dans `credit-gifts.test.mjs`, remplacer le test du plafond de 2 et adapter les deux suivants :
```js
test('REGISTRE: plafond commun de 3 par jour, quiz et Michel confondus', () => {
  const u = user(0);
  assert.deepEqual(G.grantGift(u, 'quiz', 1, T0), { given: 1, newBalance: 1 });
  assert.deepEqual(G.grantGift(u, 'michel', 3, T0), { given: 2, newBalance: 3 });
  assert.deepEqual(G.grantGift(u, 'michel', 1, T0), { given: 0, newBalance: 3 });
  assert.equal(G.giftRoomToday(u, T0), 0);
});
// « le plafond repart à minuit » : grantGift(u, 'quiz', 3, 22 h 59 UTC) ; room 0 à 22 h 59, 3 à 23 h 00.
// « le coup de pouce » : giftRoomToday(u, T0) === 3.
```
Dans `chat-credits.test.mjs` :
```js
test('MICHEL: il donne au plus ce qui reste du plafond du jour', async () => {
  const u = user(0);
  assert.deepEqual(await run(u, 3), { action: 'credits', amount: 3, newBalance: 3, reason: 'anecdote' });
  assert.deepEqual(await run(u, 1), { action: 'credits', amount: 0, newBalance: 3, reason: 'anecdote', refused: true });
});
// « le quiz et Michel partagent le plafond » : après grantGift(u, 'quiz', 1), run(u, 3).amount === 2.
test('MICHEL: son contexte annonce le plafond de 3', () => {
  assert.match(readText('lib/chat.ts'), /3 credits par jour au plus, quiz de la borne compris/);
  assert.match(readText('lib/chat.ts'), /J'ai deja ete genereux aujourd'hui, reviens demain\./);
});
test('MICHEL: à 0 ou 1 crédit, il envoie au Hess Quizz au lieu de donner', () => {
  const chat = readText('lib/chat.ts');
  const tools = readText('lib/chat-tools.ts');
  assert.doesNotMatch(chat, /donne 3 credits gratuits/);
  assert.match(chat, /Si le client a 0-1 credits: ne donne rien/);
  assert.match(chat, /Hess Quizz/);
  assert.doesNotMatch(tools, /donne 3 gratuits/);
  assert.match(tools, /0-1 credits, ne donne rien : envoie-le au Hess Quizz de la borne\./);
});
```

- [ ] **Step 2 : vérifier l'échec** — `node --test tests/domain/credit-gifts.test.mjs tests/domain/chat-credits.test.mjs`
  → FAIL (plafond à 2, ancienne consigne).

- [ ] **Step 3 : implémenter.** `DAILY_GIFT_CAP = 3` (commentaire : « 3 crédits par jour civil de Paris »). Dans
  `lib/chat.ts`, la ligne 71 devient exactement :
  ``- Si le client a 0-1 credits: ne donne rien avec \`add_credits\`. Envoie-le jouer au Hess Quizz sur la borne de location, devant la boutique (s'il n'a encore regarde aucun film jusqu'au bout, la borne lui offre un coup de pouce). Dis par exemple "T'es a sec ? Va jouer au Hess Quizz sur la borne, dehors."``
  et, ligne 75, « 2 credits par jour au plus » devient « 3 credits par jour au plus ». Dans `lib/chat-tools.ts`, la
  description de `add_credits` devient :
  `'Ajoute des credits au compte du client. Utilise pour le minigame de credits: si le client a 0-1 credits, ne donne rien : envoie-le au Hess Quizz de la borne. Si 2-3 credits et qu\'il raconte une anecdote cinema plausible, donne 2. Si 4+ credits et anecdote obscure verifiable, donne 1.'`
  Le schéma (`amount` de 1 à 3) et `execute` ne changent pas. Adapter les deux tests de `quiz.test.mjs` nommés plus haut
  (dons de Michel portés à 3).

- [ ] **Step 4 : vérifier le succès** — `node --test tests/domain/credit-gifts.test.mjs tests/domain/chat-credits.test.mjs tests/domain/quiz.test.mjs` → PASS.

- [ ] **Step 5 : commit** — fichiers ci-dessus, message `feat(quiz): plafond commun à 3, Michel envoie au Hess Quizz à 0 ou 1 crédit`.

---

### Task 2 : la semaine de Paris, les règles pures des parties et la table des parties

**Files :**
- Modify : `src/utils/server-date.ts` (ajouts à côté de `parisDay`)
- Create : `lib/quiz-rules.ts` (pur, aucun import)
- Modify : `lib/db.ts:399-447` (bloc du quiz)
- Test : `tests/domain/server-date.test.mjs` (ajout), `tests/domain/quiz-rules.test.mjs` (neuf),
  `tests/domain/quiz-migration.test.mjs` (neuf), `tests/domain/credit-gifts.test.mjs` (test `TABLES` ajouté)

**Interfaces :**
- Produces :
  - `parisWeekday(ms: number): number` — 1 (lundi) à 7 (dimanche), à l'heure de `CLUB_TIME_ZONE`.
  - `parisWeek(ms: number): string` — le `parisDay` du lundi de cette semaine (`AAAA-MM-JJ`).
  - `lib/quiz-rules.ts` : `QUIZ_GAME_QUESTIONS = 4` ; `QUIZ_WEEKLY_GAMES = 3` ;
    `gameReward(correct: number): number` (0→0, 1→1, 2→1, 3→2, 4→3) ;
    `playableGamesLeft(i: { startedThisWeek: number; playedToday: boolean; weekday: number }): number`
    `= max(0, min(QUIZ_WEEKLY_GAMES − startedThisWeek, (8 − weekday) − (playedToday ? 1 : 0)))` : les parties encore
    jouables cette semaine, à raison d'une par jour.
  - `export function migrateQuizTables(database: Database.Database): void` dans `lib/db.ts` : tout le bloc du quiz
    (`credit_gifts`, `quiz_games`, `quiz_questions` et la mise à niveau ci-dessous), appelé au démarrage dans le `try`
    actuel avec la base du module ; il ne touche à aucune autre table, ce qui permet de l'essayer sur une base nue.
  - Table, créée après `credit_gifts` et **avant** `quiz_questions` :
    ```sql
    quiz_games (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, day TEXT NOT NULL, week TEXT NOT NULL,
      started_at_ms INTEGER NOT NULL, ended_at_ms INTEGER, correct INTEGER, reward INTEGER,
      credited INTEGER NOT NULL DEFAULT 0, FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE)
    INDEX idx_quiz_games_user_week ON quiz_games(user_id, week)
    UNIQUE INDEX idx_quiz_games_open ON quiz_games(user_id) WHERE ended_at_ms IS NULL
    ```
  - `quiz_questions` gagne `game_id INTEGER REFERENCES quiz_games(id) ON DELETE CASCADE` et `position INTEGER` (1 à 4),
    dans son `CREATE TABLE` pour une base neuve, et par `ALTER TABLE … ADD COLUMN` quand `PRAGMA table_info` ne les
    montre pas (base de travail de la première version) ; index `idx_quiz_questions_game ON quiz_questions(game_id)`.
    Ensuite, une seule fois par démarrage : `UPDATE quiz_questions SET outcome = 'temps' WHERE outcome IS NULL AND
    game_id IS NULL` (une question ouverte de la première version ne bloque jamais l'index unique). Les tables du quiz
    n'existent pas encore en production.

- [ ] **Step 1 : écrire les tests qui échouent**

`server-date.test.mjs` :
```js
test('SEMAINE DE PARIS: du lundi au dimanche, en hiver et en été', () => {
  assert.equal(parisWeekday(Date.UTC(2026, 11, 13, 22, 59)), 7);          // dimanche 13/12, 23 h 59 à Paris
  assert.equal(parisWeek(Date.UTC(2026, 11, 13, 22, 59)), '2026-12-07');
  assert.equal(parisWeekday(Date.UTC(2026, 11, 13, 23, 0)), 1);           // lundi 14/12, 0 h 00
  assert.equal(parisWeek(Date.UTC(2026, 11, 13, 23, 0)), '2026-12-14');
  assert.equal(parisWeek(Date.UTC(2026, 6, 5, 21, 59)), '2026-06-29');    // dimanche 5/7, 23 h 59, heure d'été
  assert.equal(parisWeek(Date.UTC(2026, 6, 5, 22, 0)), '2026-07-06');
});
```
`quiz-rules.test.mjs` (charge `lib/quiz-rules.ts` directement, sans base) :
```js
test('BARÈME: 4 → 3, 3 → 2, 2 → 1, 1 → 1, 0 → 0', () => {
  assert.deepEqual([0, 1, 2, 3, 4].map(R.gameReward), [0, 1, 1, 2, 3]);
});
test('SEMAINE: les parties encore jouables, une par jour', () => {
  assert.equal(R.playableGamesLeft({ startedThisWeek: 0, playedToday: false, weekday: 1 }), 3);
  assert.equal(R.playableGamesLeft({ startedThisWeek: 1, playedToday: true, weekday: 1 }), 2);
  assert.equal(R.playableGamesLeft({ startedThisWeek: 2, playedToday: true, weekday: 6 }), 1);
  assert.equal(R.playableGamesLeft({ startedThisWeek: 0, playedToday: false, weekday: 7 }), 1);
  assert.equal(R.playableGamesLeft({ startedThisWeek: 0, playedToday: true, weekday: 7 }), 0);
  assert.equal(R.playableGamesLeft({ startedThisWeek: 3, playedToday: false, weekday: 3 }), 0);
});
```
`credit-gifts.test.mjs` : `TABLES: une seule partie ouverte par visiteur` (deux `INSERT INTO quiz_games` à
`ended_at_ms` NULL pour le même visiteur : le second lève `SQLITE_CONSTRAINT_UNIQUE` ; un troisième avec `ended_at_ms`
renseigné passe).
`quiz-migration.test.mjs` (`DATABASE_PATH = ':memory:'` avant l'import, comme les autres) : ouvrir une base nue
`new Database(':memory:')` avec `better-sqlite3`, y créer des tables `users` et `films` minimales, l'ancienne
`quiz_questions` (le `CREATE TABLE` actuel, sans `game_id` ni `position`) et une question ouverte ; appeler
`migrateQuizTables(base)` deux fois (la seconde ne doit rien casser), puis vérifier : `PRAGMA table_info(quiz_questions)`
contient `game_id` et `position` ; `quiz_games` existe ; l'ancienne question a `outcome = 'temps'`.

- [ ] **Step 2 : vérifier l'échec** — `node --test tests/domain/server-date.test.mjs tests/domain/quiz-rules.test.mjs tests/domain/quiz-migration.test.mjs tests/domain/credit-gifts.test.mjs` → FAIL.

- [ ] **Step 3 : implémenter** `parisWeekday`, `parisWeek` (par `Intl.DateTimeFormat` avec `weekday: 'short'` en
  `en-US`, comme `parisDay`), `lib/quiz-rules.ts`, puis le bloc de `lib/db.ts`.

- [ ] **Step 4 : vérifier le succès** — même commande → PASS ; `node --test tests/domain/quiz.test.mjs` reste vert.

- [ ] **Step 5 : commit** — message `feat(quiz): semaine de Paris, barème des parties et table quiz_games`.

---

### Task 3 : des questions sans le titre, et aucune qui donne la réponse d'une autre

**Files :**
- Modify : `lib/quiz-compose.ts` (énoncés l. 93-96, 114, 123, 133 ; paramètre `avoid`)
- Test : `tests/domain/quiz-compose.test.mjs`

**Interfaces :**
- Produces : `composeQuestion(film, kind, pools, rand, currentYear, avoid: readonly string[] = []): ComposedQuestion | null`.
  Pour `personnage` et `acteur`, un membre de la distribution dont le nom **ou** le personnage, comparé par
  `normalizeChoice`, figure dans `avoid` n'est pas choisi comme sujet de la question (il peut rester parmi les mauvaises
  réponses). Sans candidat, `null`. Les autres sortes ignorent `avoid`.
- Énoncés exacts (` ` avant `?`) : `Qui joue ${personnage} ?` ; `Quel personnage joue ${acteur} ?` ;
  `De quel film est cette image ?` ; `Qui l'a réalisé ?` ; `En quelle année est-il sorti ?`.

- [ ] **Step 1 : écrire les tests qui échouent** — remplacer les attentes d'énoncés du test `les énoncés et les bonnes
  réponses` par les cinq énoncés exacts ci-dessus, et ajouter :
```js
test('QUIZ: aucun énoncé ne répète le titre du film', () => {
  for (const kind of QUIZ_KINDS) {
    const q = composeQuestion(FILM_AVEC_IMAGE, kind, POOLS, seq(0.2, 0.7), 2026);
    assert.ok(q && !q.prompt.includes(FILM_AVEC_IMAGE.title), kind);
  }
});
test('QUIZ: avoid écarte un rôle déjà interrogé', () => {
  // film à cinq rôles distincts ; avoid contient le nom du 1er acteur et le personnage du 2e
  // → sur 50 tirages, jamais de question « personnage » ou « acteur » sur ces deux-là ;
  // avoid couvrant les quatre premiers rôles → null pour les deux sortes.
});
```
  (`FILM_AVEC_IMAGE`, `POOLS`, `seq` : ceux du fichier, ou à y ajouter sur le même modèle.)

- [ ] **Step 2 : vérifier l'échec** — `node --test tests/domain/quiz-compose.test.mjs` → FAIL.

- [ ] **Step 3 : implémenter** les énoncés et le filtre `avoid` dans `composeCast`.

- [ ] **Step 4 : vérifier le succès** — `node --test tests/domain/quiz-compose.test.mjs tests/domain/quiz.test.mjs`
  → PASS (adapter dans `quiz.test.mjs` une attente d'énoncé qui citerait l'ancien texte, sans rien d'autre).

- [ ] **Step 5 : commit** — message `feat(quiz): la question ne répète plus le titre du film`.

---

### Task 4 : les parties dans `lib/quiz.ts` — commencer, répondre, solder, limiter

**Files :**
- Modify : `lib/quiz.ts` (état, question, réponse ; le coup de pouce et l'image ne changent pas)
- Test : `tests/domain/quiz.test.mjs` (tests `QUIZ:` réécrits en `PARTIE:` ; tests `COUP DE POUCE:` gardés) ;
  `T0` passe au lundi 14/12 (Global Constraints).

**Interfaces :**
- Consumes : tâches 1 à 3 (`DAILY_GIFT_CAP = 3`, `lib/quiz-rules.ts`, `parisWeek`, `parisWeekday`, `quiz_games`,
  `game_id`, `position`, `composeQuestion(…, avoid)`).
- Produces (types exportés ; `QUIZ_DAILY_QUESTIONS` disparaît ; `QUIZ_GAME_QUESTIONS` et `QUIZ_WEEKLY_GAMES` sont
  réexportés depuis `./quiz-rules`) :
  ```ts
  export type QuizQuestionView = { id: number; kind: QuizKind; intro: string | null; prompt: string;
    choices: string[]; secondsLeft: number; hasImage: boolean; position: number; of: number };
  export type QuizExpired = { intro: string | null; prompt: string; answer: string };
  export type QuizGameOutcome = { correct: number; of: number; reward: number; credited: number };
  export type QuizGameProgress = { id: number; asked: number; correct: number; of: number };
  export type QuizStatus = (
    | { kind: 'quiz'; game: QuizGameProgress | null; open: QuizQuestionView | null }
    | { kind: 'coup-de-pouce'; amount: number }
    | { kind: 'ferme'; reason: 'credits' | 'jour' | 'semaine' | 'plafond' | 'aucun-film' }
  ) & { gamesLeftThisWeek: number; expired: QuizExpired | null; finished: QuizGameOutcome | null };
  export type QuizAnswerResult = { outcome: QuizOutcome; answerIndex: number; answer: string;
    chosenIndex: number | null; position: number; of: number; correctSoFar: number;
    done: QuizGameOutcome | null; newBalance: number; next: QuizStatus };
  ```
  `quizStatus`, `askQuestion`, `answerQuestion`, `claimStarterGift`, `questionImageSource`, `quizFilmIds` gardent leurs
  noms et paramètres. `finished` vaut toujours `null` dans cette tâche (la tâche 5 le remplit).

- **Ordre de l'état** (`statusTx`) : (1) clore la question périmée (`expired`, avec son `intro`) ; (2) partie ouverte
  (`ended_at_ms` NULL) → `{ kind: 'quiz', game, open }`, quel que soit le solde ; (3) solde > 0 → `ferme/credits` ;
  (4) aucun film interrogeable → `coup-de-pouce` ou `ferme/aucun-film` (inchangé) ; (5) une partie commencée ce jour de
  Paris → `ferme/jour` ; (6) `QUIZ_WEEKLY_GAMES` parties commencées cette semaine → `ferme/semaine` ; (7)
  `giftRoomToday === 0` → `ferme/plafond` ; (8) sinon `{ kind: 'quiz', game: null, open: null }`.
  `gamesLeftThisWeek = playableGamesLeft({ startedThisWeek, playedToday, weekday: parisWeekday(now) })` dans tous les
  cas (une partie en cours est déjà comptée).
- **Poser** : question ouverte → la rendre. Sinon, dans `insertTx`, état relu ; sans partie ouverte, insérer la ligne
  `quiz_games` (`day = parisDay`, `week = parisWeek`, `started_at_ms`) **dans la même transaction** que la première
  question ; `position = questions déjà posées + 1`. Une partie n'est donc jamais comptée sans question.
- **Tirage dans une partie** (remplace la règle « pas deux fois de suite le même film ») : passe 1, les films pas
  encore interrogés dans la partie d'abord (mélangés), puis les autres ; pour chaque film, seulement les sortes pas
  encore posées sur ce film dans la partie (mélangées). Passe 2, seulement si la passe 1 ne donne rien : tous les films,
  sortes déjà posées comprises. `avoid` = les réponses des questions `personnage` et `acteur` déjà posées dans la partie.
- **Répondre** : aucun crédit par question (`credited` de la question reste 0) ; à la 4ᵉ question close, solder la
  partie dans la même transaction : `correct` = nombre de `juste`, `reward = gameReward(correct)`,
  `credited = reward > 0 ? grantGift(userId, 'quiz', reward, game.started_at_ms).given : 0`, puis `ended_at_ms`,
  `correct`, `reward`, `credited` écrits. Un double appui rend le même résultat, `done` compris, sans second gain.

- [ ] **Step 1 : écrire les tests qui échouent** (aides du fichier gardées ; `play(u, n)` à ajouter : pose et répond
  aux 4 questions, les `n` premières justes, rend le dernier résultat)
```js
test('PARTIE: ouverte à zéro avec un film vu, aucune en cours, 3 parties jouables le lundi', () => {
  const s = Z.quizStatus(player(), T0);
  assert.deepEqual([s.kind, s.game, s.open, s.gamesLeftThisWeek, s.finished], ['quiz', null, null, 3, null]);
});
test('PARTIE: la première question ouvre la partie, comptée tout de suite', async () => {
  const u = player();
  const q = await Z.askQuestion(u, T0, DEPS);
  assert.deepEqual([q.position, q.of], [1, 4]);
  assert.equal(db.prepare('SELECT COUNT(*) AS c FROM quiz_games WHERE user_id = ?').get(u).c, 1);
  const s = Z.quizStatus(u, T0);
  assert.deepEqual([s.game.asked, s.game.correct, s.gamesLeftThisWeek], [1, 0, 2]);
});
test('PARTIE: ce que reçoit le téléphone', async () => {
  const q = await Z.askQuestion(player(), T0, DEPS);
  assert.deepEqual(Object.keys(q).sort(), ['choices', 'hasImage', 'id', 'intro', 'kind', 'of', 'position', 'prompt', 'secondsLeft']);
  if (q.kind !== 'image') assert.match(q.intro, /^Vous avez regardé « .+ »\.$/);
});
test('PARTIE: pas de crédit avant la fin', async () => {
  // bonne réponse à la question 1 : outcome 'juste', done null, correctSoFar 1, solde 0, aucun don au registre
});
test('PARTIE: 4 sur 4 → +3 crédits, une seule ligne de registre', async () => {
  const u = player();
  const last = await play(u, 4);
  assert.deepEqual(last.done, { correct: 4, of: 4, reward: 3, credited: 3 });
  assert.equal(last.newBalance, 3);
  assert.deepEqual(giftsOf(u), [{ source: 'quiz', amount: 3 }]);
  assert.deepEqual([last.next.kind, last.next.reason], ['ferme', 'credits']);
});
test('PARTIE: barème 3 → 2, 2 → 1, 1 → 1, 0 → 0', async () => {
  for (const [n, gain] of [[3, 2], [2, 1], [1, 1], [0, 0]]) {
    const u = player();
    assert.equal((await play(u, n)).done.credited, gain);
    assert.equal(giftsOf(u).length, gain > 0 ? 1 : 0);
  }
});
test('PARTIE: un seul film suffit, quatre sortes différentes', async () => {
  // un film à cinq rôles, sans image : les 4 questions sont toutes sur lui, 4 sortes distinctes
});
test('PARTIE: les questions se répartissent sur les films', async () => {
  // quatre films vus : les 4 questions portent sur 4 films différents
});
test('PARTIE: une question sur un rôle ne donne pas la réponse d\'une précédente', async () => {
  // un seul film ; sur 20 parties (visiteurs neufs), jamais deux questions « personnage »/« acteur » sur le même rôle
});
test('PARTIE: une partie par jour', async () => {
  // après play(u, 0) : solde 0, état ferme/jour, gamesLeftThisWeek 2 ; askQuestion → QuizError 'closed'
});
test('PARTIE: trois parties par semaine, de nouveau le lundi suivant', async () => {
  // parties lundi, mardi, mercredi (T0, T0 + 1 j, T0 + 2 j) ; jeudi : ferme/semaine, gamesLeftThisWeek 0 ;
  // lundi suivant (T0 + 7 j) : quiz ouvert, gamesLeftThisWeek 3
});
test('PARTIE: le dimanche, une seule partie jouable', () => {
  assert.equal(Z.quizStatus(player(), T0 + 6 * 86_400_000).gamesLeftThisWeek, 1);
});
test('PARTIE: plafond entamé par Michel, la partie paie le reste', async () => {
  const u = player();
  G.grantGift(u, 'michel', 2, T0);
  setCredits(u, 0);
  assert.deepEqual((await play(u, 4)).done, { correct: 4, of: 4, reward: 3, credited: 1 });
});
test('PARTIE: plafond atteint par Michel, pas de partie', async () => {
  // grantGift michel 3, solde remis à 0 : ferme/plafond ; askQuestion → 'closed' ; aucune ligne quiz_games
});
test('PARTIE: le seuil se vérifie au début seulement', async () => {
  // question 1 posée et répondue, puis setCredits(u, 5) : l'état reste 'quiz' avec la partie, la question 2 se pose
});
test('PARTIE: double réponse à la 4ᵉ question : un seul gain, même résultat', async () => { /* … */ });
test('PARTIE: deux demandes simultanées au départ : une seule partie, une seule question', async () => {
  // Promise.all de deux askQuestion : même id ; une seule ligne quiz_games
});
```
  Garder, en les adaptant aux parties : `redemander rend la même question`, `après 25 s, temps écoulé`, les tests de
  l'image (préparation réussie ou ratée), `aucune sorte possible pour ses films : refusé, aucune partie comptée`, `un
  choix hors de 0 à 3 est refusé`, et les deux tests `COUP DE POUCE`.

- [ ] **Step 2 : vérifier l'échec** — `node --test tests/domain/quiz.test.mjs` → FAIL.

- [ ] **Step 3 : implémenter** dans `lib/quiz.ts` selon les règles ci-dessus.

- [ ] **Step 4 : vérifier le succès** — `node --test tests/domain/quiz.test.mjs tests/domain/quiz-routes.test.mjs tests/domain/credit-gifts.test.mjs tests/domain/chat-credits.test.mjs` → PASS ; `npx tsc --noEmit -p .` sans erreur (la borne ne lit que les types recopiés de `src/api/index.ts`, qui ne
  changent qu'à la tâche 6).

- [ ] **Step 5 : commit** — message `feat(quiz): parties de 4 questions, barème à la fin, une par jour et trois par semaine`.

---

### Task 5 : la partie interrompue — reprise, clôture de minuit, résultat rendu une fois ; `sharp` chargé à la demande

**Files :**
- Modify : `lib/quiz.ts`
- Test : `tests/domain/quiz.test.mjs` (ajouts)

**Interfaces :**
- Consumes : tâche 4.
- Produces : `finished` rempli dans `QuizStatus` ; aucun autre changement de type.
- **Solder** (même calcul qu'à la tâche 4) aussi : (a) quand la clôture d'une question périmée ferme la 4ᵉ question de
  sa partie ; (b) quand une partie dont le `day` est passé n'a plus de question ouverte (questions non posées = ratées) ;
  (c) quand une réponse arrive sur une question d'une partie dont le `day` est passé (la réponse compte, puis la partie
  est soldée). Le crédit va dans le plafond du jour de la partie (`started_at_ms`).
- `finished` : le résultat d'une partie soldée **pendant cette lecture de l'état** par (a) ou (b), rendu une seule fois,
  comme `expired`.
- `lib/quiz.ts` n'importe plus `./quiz-image` en tête : `tmdbImageDetail` fait `const { cropDetail } = await
  import('./quiz-image')`. Si `sharp` manque, seule la sorte « image » est sautée (avertissement déjà en place).

- [ ] **Step 1 : écrire les tests qui échouent**
```js
test('REPRISE: la partie reprend où elle en était', async () => {
  // question 1 répondue, rien d'autre : état 'quiz', game { asked: 1, correct: 1 }, open null ; askQuestion → position 2
});
test('REPRISE: question laissée en plan, temps écoulé, puis la suivante le même jour', async () => {
  // question 1 posée, pas de réponse ; à +30 s : expired { intro, prompt, answer } non nul, game.asked 1, open null ;
  // askQuestion → position 2 ; la partie n'est comptée qu'une fois (une ligne quiz_games)
});
test('REPRISE: la 4ᵉ question laissée en plan termine la partie', async () => {
  // 3 justes puis la 4ᵉ posée sans réponse ; à +30 s : expired non nul, finished { correct: 3, of: 4, reward: 2, credited: 2 }
});
test('MINUIT: une partie inachevée se termine à la première lecture du lendemain', async () => {
  // à T0 : 2 justes, puis plus rien ; lecture le 15/12 à 0 h 05 Paris (Date.UTC(2026, 11, 14, 23, 5)) :
  // finished { correct: 2, of: 4, reward: 1, credited: 1 } ; le don est au registre avec day '2026-12-14'
});
test('MINUIT: une question encore ouverte à minuit, sa réponse termine la partie', async () => {
  // question posée à 23 h 59 min 50 s Paris, réponse juste à 0 h 00 min 05 s : done non nul, la réponse comptée
});
test('MINUIT: le gain compte dans le plafond du jour de la partie', async () => {
  // Michel donne 2 le 14/12 ; partie du 14/12 laissée à 2 justes (barème 1) ; soldée le 15/12 : credited 1 ;
  // giftRoomToday(u, 15/12) === 3
});
test('RÉSULTAT: expired et finished ne sont rendus qu\'une fois', async () => { /* seconde lecture : null et null */ });
test('IMAGE: lib/quiz.ts ne charge sharp que pour la question d\'image', () => {
  const src = readFileSync(new URL('../../lib/quiz.ts', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /^import .* from '\.\/quiz-image'/m);
  assert.match(src, /await import\('\.\/quiz-image'\)/);
});
```

- [ ] **Step 2 : vérifier l'échec** — `node --test tests/domain/quiz.test.mjs` → FAIL.

- [ ] **Step 3 : implémenter** dans `lib/quiz.ts`.

- [ ] **Step 4 : vérifier le succès** — `node --test tests/domain/quiz.test.mjs tests/domain/quiz-routes.test.mjs` → PASS.

- [ ] **Step 5 : commit** — message `feat(quiz): reprise le même jour, clôture à minuit, sharp chargé à la demande`.

---

### Task 6 : le client de la borne et sa logique : les textes des parties

**Files :**
- Modify : `src/api/index.ts:614-668` (types recopiés de la tâche 4 ; les appels ne changent pas)
- Modify : `src/components/kiosk/kiosk-quiz-logic.ts`
- Test : `tests/domain/kiosk-quiz-logic.test.mjs`

**Interfaces :**
- Consumes : les types de la tâche 4, recopiés dans `src/api/index.ts` sous les noms `QuizQuestion`,
  `QuizStatusResponse`, `QuizAnswer` (champs identiques) et `QuizGameOutcome`.
- Produces (`kiosk-quiz-logic.ts`) — `questionsLeftText` disparaît :
  - `QUIZ_TEXTS.reprendre = 'Reprendre'`.
  - `gamesLeftText(n: number): string` → `encore ${n} partie${n > 1 ? 's' : ''} cette semaine`.
  - `progressText(position: number, of: number): string` → `question ${position} sur ${of}`.
  - `type HelpQuizLine = { kind: 'quiz'; title: string; detail: string; button: string } | { kind: 'coup-de-pouce' }
    | { kind: 'info'; text: string } | { kind: 'aucun' }`.
  - `helpQuizLine(status: QuizStatusResponse | null, hint: { credits: number; cost: number | null }): HelpQuizLine` :
    - quiz sans partie → `title: 'Le Hess Quizz' + NBSP + ': jusqu'à 3 crédits en 4 questions'`,
      `detail: gamesLeftText(status.gamesLeftThisWeek)`, `button: 'Jouer'` ;
    - quiz avec partie → `title: QUIZ_NAME`, `detail: 'partie en cours' + NBSP + ': ' + progressText(n, of)` où
      `n = status.open ? status.open.position : status.game.asked + 1`, `button: 'Reprendre'` ;
    - `jour` → `Vous avez joué aujourd'hui. Revenez demain.`, ou `… Revenez lundi.` si `gamesLeftThisWeek === 0` ;
    - `semaine` → `Vos 3 parties de la semaine sont jouées. Revenez lundi.` ;
    - `plafond` → `Vous avez reçu vos 3 crédits offerts du jour. Revenez demain.` ;
    - `aucun-film` → `Regardez un film jusqu'au bout pour jouer au Hess Quizz.` (inchangé) ;
    - `credits` → `Un film à 1 crédit reste possible.` **seulement** si `hint.credits === 1 && hint.cost === 2`, sinon
      `{ kind: 'aucun' }`.
  - `accountQuizLine(status, credits)` : une partie en cours donne la ligne **quel que soit le solde** (`label:
    QUIZ_NAME`, `detail` comme le panneau, bouton `{ label: 'Reprendre', start: 'quiz' }`) ; sinon rien hors de zéro
    crédit ; à zéro : quiz → `detail: gamesLeftText(…)`, bouton `Jouer` ; coup de pouce inchangé ; `jour` → `vous avez
    joué aujourd'hui, revenez demain` (ou `revenez lundi`), `semaine` → `vos 3 parties de la semaine sont jouées,
    revenez lundi`, `plafond` → `vos 3 crédits offerts du jour sont reçus, revenez demain`, sans bouton.
  - `answerLine(r: { outcome; answer })` : `juste` → `Bonne réponse` + NBSP + `!` (plus de crédit) ; `faux` et `temps`
    inchangés.
  - `gameResultLine(g: QuizGameOutcome): string` : sans plafond (`credited === reward`) : 4 → `4 sur 4` + NBSP +
    `! +3 crédits` ; 3 → `3 sur 4` + NBSP + `: +2 crédits` ; 2 → `2 sur 4` + NBSP + `: +1 crédit` ; 1 → `1 sur 4` +
    NBSP + `: allez, 1 crédit pour la charité.` ; 0 → `0 sur 4` + NBSP + `: pas de crédit cette fois.`. Plafond
    (`credited < reward`) : `${c} sur ${of}` + NBSP + `: +${credited} crédit(s). Vos 3 crédits offerts du jour sont
    atteints.`, ou, si `credited === 0`, `${c} sur ${of}. Vos 3 crédits offerts du jour sont déjà atteints.`
  - `nextGameText(gamesLeftThisWeek: number): string` → `Prochaine partie lundi.` si 0, sinon `Prochaine partie demain
    · ${gamesLeftText(n)}.`
  - `expiredLine(e: { intro; prompt; answer })` : `question: 'Question précédente' + NBSP + ': ' + (intro ? intro + ' '
    : '') + prompt` ; `result` inchangé.
  - `finishedLine(f: QuizGameOutcome): string` → `Partie précédente` + NBSP + `: ${correct} sur ${of}, ` + (`credited >
    0` ? `+${credited} crédit(s)` : `pas de crédit`) + `.`
  - `afterAnswerActions(i: { done: boolean; credits: number; request: CreditHelpRequest })` : pas fini →
    `['suivante', 'fermer']` ; fini → `'louer'` si `request.from === 'fiche' && credits >= request.cost`, puis
    `'fermer'`.

- [ ] **Step 1 : écrire les tests qui échouent** — un test par fonction, avec les chaînes exactes ci-dessus (NBSP
  compris), dont : la ligne du panneau pour `game: null` et `gamesLeftThisWeek: 2`, pour une partie avec `asked: 2` et
  `open: null` (`partie en cours : question 3 sur 4`, `Reprendre`), pour `jour` avec 0 et avec 1 partie restante ; la
  phrase « Un film à 1 crédit » seulement pour `{ credits: 1, cost: 2 }` (rien pour `{ 1, 1 }`, `{ 1, null }`) ;
  `accountQuizLine` d'une partie en cours avec `credits = 2` (ligne présente) ; les cinq lignes du barème et les deux
  du plafond ; `nextGameText(0)` et `nextGameText(1)` ; `expiredLine` avec et sans `intro` ; `finishedLine` à 0 et
  2 crédits ; `afterAnswerActions` fini et pas fini.

- [ ] **Step 2 : vérifier l'échec** — `node --test tests/domain/kiosk-quiz-logic.test.mjs` → FAIL.

- [ ] **Step 3 : implémenter** les types et la logique.

- [ ] **Step 4 : vérifier le succès** — `node --test tests/domain/kiosk-quiz-logic.test.mjs tests/domain/quiz-routes.test.mjs` → PASS.
  `npx tsc --noEmit -p .` : les seules erreurs admises sont dans `KioskQuiz.tsx`, `KioskCreditHelp.tsx` et
  `KioskQuizLine.tsx`, qui lisent encore l'ancienne logique ; la tâche 7 les corrige. Aucune ailleurs.

- [ ] **Step 5 : commit** — message `feat(borne): textes des parties du Hess Quizz`.

---

### Task 7 : les écrans — partie, résultat, reprise, ligne de « Mon compte », « Fermer » sans effet

**Files :**
- Modify : `src/components/kiosk/useHessQuiz.ts`, `KioskQuiz.tsx`, `KioskCreditHelp.tsx`, `KioskQuizLine.tsx`,
  `KioskQuiz.module.css` (seulement le style de l'avancement dans l'en-tête)
- Test : `tests/domain/kiosk-quiz-wiring.test.mjs`

**Interfaces :**
- Consumes : tâche 6.
- Comportements :
  - `KioskQuiz` : l'en-tête montre `QUIZ_NAME` puis `progressText(question.position, question.of)` tant qu'une question
    est à l'écran ; après une réponse, `answerLine` ; si `result.done`, en plus `gameResultLine(result.done)` (style
    réussi si `credited > 0`) et `nextGameText(result.next.gamesLeftThisWeek)` ; les boutons viennent de
    `afterAnswerActions({ done: result.done !== null, credits, request })`. L'écran du quiz appelle `helpQuizLine(…,
    { credits, cost: null })` : la phrase « Un film à 1 crédit » n'y paraît jamais. Avant une question, le bouton
    porte `line.button` (« Jouer » ou « Reprendre »). `finishedLine` paraît avec `expiredLine`, au-dessus.
  - `KioskCreditHelp` : `helpQuizLine(q.status, { credits, cost: request.from === 'fiche' ? request.cost : null })` ;
    le bouton de la ligne porte `line.button` ; `finishedLine` paraît à côté de `expiredLine`. **« Fermer » sans effet
    (relecture finale, spec § 14.6)** : l'`ask()` enchaîné après la première lecture (l. 67-69) ne part que si le
    panneau n'a pas été fermé entre-temps — une référence posée par « Fermer » (`onDone('fermer')` et `onClose`) et par
    le démontage, lue dans le `.then`.
  - `KioskQuizLine` : l'état se relit à chaque ouverture et à chaque changement de solde, **pas seulement à zéro** (une
    partie en cours s'affiche même si le visiteur a reçu des crédits entre-temps) ; jamais pendant que le panneau est
    ouvert ; `finishedLine` et `expiredLine` s'affichent dès qu'ils sont rendus.
  - `useHessQuiz` : les types suivent ; `storeBalance(answered.newBalance)` après chaque réponse (le solde ne bouge qu'à
    la fin) ; aucun autre changement de comportement.

- [ ] **Step 1 : écrire les tests qui échouent** (analyse du texte des fichiers, comme le reste de ce fichier de test)
```js
test('QUIZ BORNE: l\'en-tête montre l\'avancement de la partie', () => {
  assert.match(readText(QUIZ), /progressText\(question\.position, question\.of\)/);
});
test('QUIZ BORNE: la fin de partie montre le barème et la prochaine partie', () => {
  const src = readText(QUIZ);
  assert.match(src, /gameResultLine\(result\.done\)/);
  assert.match(src, /nextGameText\(result\.next\.gamesLeftThisWeek\)/);
});
test('QUIZ BORNE: « Un film à 1 crédit » jamais sur l\'écran du quiz', () => {
  assert.match(readText(QUIZ), /helpQuizLine\([^)]*cost: null/);
});
test('PANNEAU: « Jouer » ou « Reprendre » vient de la logique', () => {
  assert.match(readText(HELP), /\{line\.button\}/);
});
test('PANNEAU: « Fermer » pendant la première lecture ne lance pas de partie', () => {
  // le .then de la première lecture teste une référence de fermeture avant ask() ; cette référence est posée par
  // onDone('fermer'), par onClose et au démontage
});
test('COMPTE: la ligne du quiz se relit à chaque solde, pas seulement à zéro', () => {
  assert.doesNotMatch(readText(LINE), /if \(credits !== 0 \|\| creditHelpOpen\) return/);
});
test('PARTOUT: le résultat d\'une partie soldée à minuit paraît', () => {
  for (const f of [QUIZ, HELP, LINE]) assert.match(readText(f), /finishedLine\(/);
});
```
  Adapter les tests existants qui citent `questionsLeftText` ou l'ancien `afterAnswerActions`.

- [ ] **Step 2 : vérifier l'échec** — `node --test tests/domain/kiosk-quiz-wiring.test.mjs` → FAIL.

- [ ] **Step 3 : implémenter.**

- [ ] **Step 4 : vérifier le succès** — `node --test tests/domain/kiosk-quiz-wiring.test.mjs tests/domain/kiosk-wiring.test.mjs tests/domain/kiosk-quiz-logic.test.mjs` → PASS ; `npx tsc --noEmit -p .` sans erreur ; `npm run test:phase` → seulement les 9 échecs connus.

- [ ] **Step 5 : commit** — message `feat(borne): parties, résultat et reprise du Hess Quizz à l'écran`.

---

### Task 8 : build de production, parcours dans Chrome, captures

**Files :**
- Modify : `tests/e2e/borne-quiz.e2e.cjs`
- Captures : `/private/tmp/claude-501/-Users-rusmirsadikovic-projetsperso-video-club-webgpu/90d0bcc1-f47d-4ae4-919f-f1ba2857925e/scratchpad/quiz/captures-v2/`
  (non versionné ; les captures de la première version restent dans `captures/`)

- [ ] **Step 1 : build** — arrêter le serveur de 3004 (`lsof -nP -iTCP:3004 -sTCP:LISTEN`, puis `kill` de ce PID
  seulement) ; `rm -rf .next && RADARR_API_KEY=factice npm run build` ; liens du build autonome (`public`,
  `.next/static`) comme la première fois ; vérifier `require('sharp')` depuis `.next/standalone` (`sharp ok`) ;
  relancer le serveur sur 3004 en arrière-plan avec la même commande que le PID 17640 (base et `.env` du worktree), et
  le **laisser allumé** (donner son PID). Au démarrage, la base de travail doit passer la migration de la tâche 2 sans
  erreur (journal du serveur).

- [ ] **Step 2 : le parcours** — mettre à jour les scènes, en gardant les comptes de test, l'accès à la base par
  `sqlite3` avec `.timeout 5000` et le ménage de fin. Scènes et vérifications, au téléphone (412 × 915) et au PC
  (1440 × 900) :
  1. panneau : « Le Hess Quizz : jusqu'à 3 crédits en 4 questions », « encore N parties cette semaine », « Jouer » ;
  2. question 1 : en-tête « question 1 sur 4 », la question ne contient pas le titre du film ;
  3. bonne réponse : « Bonne réponse ! », solde toujours 0, « Question suivante » ;
  4. question d'image ; 5. mauvaise réponse, image entière ;
  6. « Fermer » en pleine partie : le panneau dit « partie en cours : question N sur 4 » et « Reprendre », qui
     reprend à la question N ;
  7. fin de partie : « 3 sur 4 : +2 crédits » (ou la ligne du score joué), « Prochaine partie demain · … », et
     « Louer « X » » depuis une fiche ; solde affiché à jour ;
  8. après la partie, solde remis à 0 : « Vous avez joué aujourd'hui. Revenez demain. » ;
  9. coup de pouce, puis la location qui suit (inchangés) ;
  10. « Mon compte » : la ligne du quiz, la question précédente (avec sa première ligne) et la partie précédente
      (partie de la veille, posée par `sqlite3` sur `quiz_games.day`) ;
  11. panneau sans rien à offrir (inchangé) ;
  12. « Fermer » depuis « Mon compte » pendant la première lecture : aucune partie créée (`quiz_games` inchangée).
  Run : `E2E_URL=http://localhost:3004/ npm run test:e2e:quiz` → aucun échec.

- [ ] **Step 3 : captures** — une par scène et par appareil, mêmes noms que `captures/` avec les numéros des scènes
  ci-dessus, plus `mesures.txt` (boutons sous 48 px, texte coupé, contenu hors cadre, comme la première fois).
  Regarder chaque capture et noter dans le rapport tout ce qui cloche.

- [ ] **Step 4 : suite** — `npm run test:phase` → seulement les 9 échecs connus.

- [ ] **Step 5 : commit** — `git add tests/e2e/borne-quiz.e2e.cjs`, message `test(e2e): parcours des parties du Hess Quizz`.
