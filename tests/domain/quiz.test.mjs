import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';

// Le Hess Quizz en parties de 4 questions et le coup de pouce du débutant (spec 2026-12-11-borne-quiz-credits, §§ 7, 8
// et 14) : lib/quiz.ts sur une base en mémoire. Le temps est passé en argument (`nowMs`), l'horloge qui mesure l'attente
// de TMDB (`clock`) est figée ; TMDB et sharp ne sont jamais appelés (`textlessBackdrop` et `imageDetail` toujours
// injectés).

// Node charge les .ts de lib/ tels quels, mais pas leurs imports relatifs sans extension : ce crochet essaie `.ts`
// puis `/index.ts`.
registerHooks({
  resolve(specifier, context, nextResolve) {
    try {
      return nextResolve(specifier, context);
    } catch (err) {
      if (!specifier.startsWith('.')) throw err;
      for (const suffix of ['.ts', '/index.ts']) {
        try { return nextResolve(specifier + suffix, context); } catch { /* suivant */ }
      }
      throw err;
    }
  },
});

// Lu au chargement des modules : posé avant l'import, même si le shell du développeur le définit.
process.env.DATABASE_PATH = ':memory:';
const Z = await import('../../lib/quiz.ts');
const G = await import('../../lib/credit-gifts.ts');
const { db } = await import('../../lib/db.ts');

let n = 0;
const user = (credits = 0) => Number(db.prepare(
  "INSERT INTO users (username, password_hash, recovery_phrase_hash, credits) VALUES (?, 'x', 'y', ?)",
).run(`client-${++n}`, credits).lastInsertRowid);
/** Cinq rôles distincts par film : les questions « personnage » et « acteur » sont toujours possibles. */
const castOf = (k) => ['A', 'B', 'C', 'D', 'E'].map((x) => ({ name: `Acteur ${x}${k}`, character: `Rôle ${x}${k}` }));
const film = ({ title, aisle = 'action', actors, directors, year = 1990, backdrop = null, available = 1 } = {}) => {
  const k = ++n;
  return Number(db.prepare(
    `INSERT INTO films (tmdb_id, title, poster_url, backdrop_url, aisle, is_available, stock, release_year, actors, directors)
     VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?, ?)`,
  ).run(
    5000 + k, title ?? `Film ${k}`, `https://image.tmdb.org/t/p/w500/p${k}.jpg`, backdrop, aisle, available, year,
    JSON.stringify((actors ?? castOf(k)).map((a, i) => ({ tmdb_id: k * 10 + i, ...a }))),
    JSON.stringify((directors ?? [`Réalisateur ${k}`]).map((name, i) => ({ tmdb_id: k * 10 + i, name }))),
  ).lastInsertRowid);
};
/** Une location rendue, vue à `progress` %. */
const watched = (u, f, progress = 100) => db.prepare(
  `INSERT INTO rentals (user_id, film_id, symlink_uuid, expires_at, is_active, watch_progress)
   VALUES (?, ?, 'lien', datetime('now', '-1 day'), 0, ?)`,
).run(u, f, progress);
const reviewed = (u, f) => db.prepare(
  `INSERT INTO reviews (user_id, film_id, content, rating_direction, rating_screenplay, rating_acting)
   VALUES (?, ?, 'Un grand film.', 4, 4, 4)`,
).run(u, f);
const rowOf = (id) => db.prepare('SELECT * FROM quiz_questions WHERE id = ?').get(id);
const answerOf = (id) => rowOf(id).answer_index;
const wrongOf = (id) => (answerOf(id) + 1) % 4;
const balance = (u) => db.prepare('SELECT credits FROM users WHERE id = ?').get(u).credits;
const setCredits = (u, c) => db.prepare('UPDATE users SET credits = ? WHERE id = ?').run(c, u);
const questionsOf = (u) => db.prepare('SELECT COUNT(*) AS c FROM quiz_questions WHERE user_id = ?').get(u).c;
const gamesOf = (u) => db.prepare('SELECT * FROM quiz_games WHERE user_id = ? ORDER BY id').all(u);
const giftsOf = (u) => db.prepare('SELECT source, amount FROM credit_gifts WHERE user_id = ? ORDER BY id').all(u)
  .map((r) => ({ ...r }));
/** Un visiteur à zéro crédit qui a vu un film jusqu'au bout. */
const player = () => {
  const u = user(0);
  watched(u, film(), 100);
  return u;
};
const seq = (...v) => { let i = 0; return () => v[i++ % v.length]; };
/** Un tirage pseudo-aléatoire reproductible (mulberry32) : varié d'une graine à l'autre, identique d'un essai à l'autre. */
const seeded = (seed) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
};
/** L'horloge figée et la préparation de l'image réussie : sans attente, sans réseau. */
const FIXE = { clock: () => 0, imageDetail: async () => {} };
const DEPS = { rand: seq(0.1, 0.6, 0.3), textlessBackdrop: async () => null, ...FIXE };
const T0 = Date.UTC(2026, 11, 14, 10, 0); // lundi 14/12/2026, 11 h à Paris
const DAY = 86_400_000;
const VEILLE_23H59_50 = Date.UTC(2026, 11, 14, 22, 59, 50); // lundi 14/12, 23 h 59 min 50 s à Paris
const LENDEMAIN = Date.UTC(2026, 11, 14, 23, 5); // mardi 15/12, 0 h 05 à Paris
/** Le registre des dons avec leur jour de Paris. */
const giftDaysOf = (u) => db.prepare('SELECT source, amount, day FROM credit_gifts WHERE user_id = ? ORDER BY id').all(u)
  .map((r) => ({ ...r }));
/** Pose la question suivante à `at` et y répond 1 s plus tard, juste ou faux ; rend le résultat de la réponse. */
const turn = async (u, right, at, deps = DEPS) => {
  const q = await Z.askQuestion(u, at, deps);
  return Z.answerQuestion(u, q.id, right ? answerOf(q.id) : wrongOf(q.id), at + 1_000);
};
/** Une partie entière à partir de `at` : les `n` premières réponses justes, les autres fausses ; rend le dernier résultat. */
const play = async (u, n, at = T0, deps = DEPS) => {
  let last;
  for (let i = 0; i < 4; i++) last = await turn(u, i < n, at + i * 10_000, deps);
  return last;
};

test('PARTIE: films interrogés = vus à 80 % ou critiqués', () => {
  const u = user(0);
  const f79 = film();
  const f80 = film();
  const critique = film();
  const deux = film();
  const retire = film();
  watched(u, f79, 79);
  watched(u, f80, 80);
  reviewed(u, critique);
  watched(u, deux, 95);
  watched(u, deux, 100);
  reviewed(u, deux);
  watched(u, retire, 100);
  db.prepare('UPDATE films SET is_available = 0 WHERE id = ?').run(retire);
  watched(user(0), film(), 100); // un autre visiteur : ne compte pas
  assert.deepEqual(Z.quizFilmIds(u), [f80, critique, deux, retire]);
});

test('PARTIE: fermée tant que le solde n\'est pas à zéro, aucune partie comptée', async () => {
  const u = user(1);
  watched(u, film(), 100);
  assert.deepEqual(Z.quizStatus(u, T0),
    { kind: 'ferme', reason: 'credits', gamesLeftThisWeek: 3, expired: null, finished: null });
  await assert.rejects(Z.askQuestion(u, T0, DEPS), { code: 'closed', name: 'QuizError' });
  assert.equal(questionsOf(u), 0);
  assert.equal(gamesOf(u).length, 0);
});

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
  // La partie : jour et semaine de Paris (la semaine porte le nom de son lundi), ouverte ; la question y est rattachée.
  const [g] = gamesOf(u);
  assert.deepEqual([g.day, g.week, g.started_at_ms, g.ended_at_ms, g.credited], ['2026-12-14', '2026-12-14', T0, null, 0]);
  assert.deepEqual([rowOf(q.id).game_id, rowOf(q.id).position], [g.id, 1]);
  assert.deepEqual(s.game, { id: g.id, asked: 1, correct: 0, of: 4 });
  assert.equal(s.open.id, q.id);
});

test('PARTIE: ce que reçoit le téléphone', async () => {
  const q = await Z.askQuestion(player(), T0, DEPS);
  assert.deepEqual(Object.keys(q).sort(), ['choices', 'hasImage', 'id', 'intro', 'kind', 'of', 'position', 'prompt', 'secondsLeft']);
  if (q.kind !== 'image') assert.match(q.intro, /^Vous avez regardé « .+ »\.$/);
  assert.equal(q.secondsLeft, 20);
  assert.equal(q.choices.length, 4);
  assert.equal(rowOf(q.id).deadline_ms, T0 + Z.QUIZ_ANSWER_MS);
  assert.deepEqual(
    [Z.QUIZ_GAME_QUESTIONS, Z.QUIZ_WEEKLY_GAMES, Z.QUIZ_ANSWER_MS, Z.QUIZ_GRACE_MS],
    [4, 3, 20_000, 5_000],
  );
});

test('PARTIE: pas de crédit avant la fin', async () => {
  const u = player();
  const q = await Z.askQuestion(u, T0, DEPS);
  const r = Z.answerQuestion(u, q.id, answerOf(q.id), T0 + 3_000);
  assert.deepEqual([r.outcome, r.done, r.correctSoFar, r.newBalance, r.position, r.of], ['juste', null, 1, 0, 1, 4]);
  assert.equal(r.answerIndex, answerOf(q.id));
  assert.equal(r.chosenIndex, r.answerIndex);
  assert.equal(r.answer, q.choices[r.answerIndex]);
  assert.deepEqual(giftsOf(u), []);
  assert.equal(rowOf(q.id).credited, 0);
  assert.deepEqual([r.next.kind, r.next.game, r.next.open], ['quiz', { id: gamesOf(u)[0].id, asked: 1, correct: 1, of: 4 }, null]);
  // Une mauvaise réponse ensuite : rien de perdu, la bonne réponse dite, toujours pas de crédit.
  const q2 = await Z.askQuestion(u, T0 + 10_000, DEPS);
  const r2 = Z.answerQuestion(u, q2.id, wrongOf(q2.id), T0 + 11_000);
  assert.deepEqual([r2.outcome, r2.done, r2.correctSoFar, r2.newBalance, r2.position], ['faux', null, 1, 0, 2]);
  assert.equal(r2.answer, q2.choices[answerOf(q2.id)]);
  assert.deepEqual(giftsOf(u), []);
});

test('PARTIE: 4 sur 4 → +3 crédits, une seule ligne de registre', async () => {
  const u = player();
  const last = await play(u, 4);
  assert.deepEqual(last.done, { correct: 4, of: 4, reward: 3, credited: 3 });
  assert.equal(last.newBalance, 3);
  assert.deepEqual(giftsOf(u), [{ source: 'quiz', amount: 3 }]);
  assert.deepEqual([last.next.kind, last.next.reason], ['ferme', 'credits']);
  // La partie est close et son résultat écrit ; aucune question n'a été créditée seule.
  const [g] = gamesOf(u);
  assert.deepEqual([g.correct, g.reward, g.credited, g.ended_at_ms], [4, 3, 3, T0 + 31_000]);
  assert.equal(db.prepare('SELECT SUM(credited) AS s FROM quiz_questions WHERE user_id = ?').get(u).s, 0);
});

test('PARTIE: barème 3 → 2, 2 → 1, 1 → 1, 0 → 0', async () => {
  for (const [n, gain] of [[3, 2], [2, 1], [1, 1], [0, 0]]) {
    const u = player();
    assert.equal((await play(u, n)).done.credited, gain);
    assert.equal(giftsOf(u).length, gain > 0 ? 1 : 0);
  }
});

test('PARTIE: un seul film suffit, quatre sortes différentes', async () => {
  // Un film à cinq rôles, sans image ; trois voisins de rayon pour les mauvaises réponses du réalisateur.
  const u = user(0);
  const f = film({ aisle: 'solo' });
  watched(u, f, 100);
  for (const title of ['Alien', 'Ran', 'Seven']) film({ title, aisle: 'solo' });
  const rows = [];
  for (let i = 0; i < 4; i++) {
    const q = await Z.askQuestion(u, T0 + i * 10_000, DEPS);
    rows.push(rowOf(q.id));
    Z.answerQuestion(u, q.id, wrongOf(q.id), T0 + i * 10_000 + 1_000);
  }
  assert.deepEqual(rows.map((r) => r.film_id), [f, f, f, f]);
  assert.deepEqual(rows.map((r) => r.position), [1, 2, 3, 4]);
  assert.equal(new Set(rows.map((r) => r.kind)).size, 4, rows.map((r) => r.kind).join(', '));
  assert.equal(new Set(rows.map((r) => r.game_id)).size, 1);
});

test('PARTIE: les questions se répartissent sur les films', async () => {
  const u = user(0);
  for (let i = 0; i < 4; i++) watched(u, film(), 100);
  const films = [];
  for (let i = 0; i < 4; i++) {
    const q = await Z.askQuestion(u, T0 + i * 10_000, DEPS);
    films.push(rowOf(q.id).film_id);
    Z.answerQuestion(u, q.id, wrongOf(q.id), T0 + i * 10_000 + 1_000);
  }
  assert.equal(new Set(films).size, 4);
});

test('PARTIE: une question sur un rôle ne donne pas la réponse d\'une précédente', async () => {
  // Un seul film et les deux seules sortes sur les rôles : les questions 3 et 4 viennent de la seconde passe du tirage.
  // Chaque rôle se reconnaît à sa lettre (« Acteur B12 » joue « Rôle B12 ») : la bonne réponse d'une question
  // « personnage » est l'acteur, celle d'une question « acteur » le personnage.
  for (let i = 0; i < 20; i++) {
    const u = player();
    const deps = { ...DEPS, rand: seeded(i + 1), kinds: ['personnage', 'acteur'] };
    const roles = [];
    for (let k = 0; k < 4; k++) {
      const q = await Z.askQuestion(u, T0 + k * 10_000, deps);
      const row = rowOf(q.id);
      roles.push(JSON.parse(row.choices)[row.answer_index].match(/^(?:Acteur|Rôle) ([A-E])\d+$/)[1]);
      Z.answerQuestion(u, q.id, wrongOf(q.id), T0 + k * 10_000 + 1_000);
    }
    assert.equal(new Set(roles).size, 4, `partie ${i} : ${roles.join(', ')}`);
  }
});

test('PARTIE: un film aux données pauvres repose une question plutôt que de bloquer la partie', async () => {
  // Un seul rôle unique parmi les quatre premiers (Ripley ; TMDB répète parfois une ligne de distribution), ni
  // réalisateur, ni année, ni image : seules les questions sur Ripley sont possibles. Dès la deuxième, `avoid` l'écarte
  // dans les deux premières passes du tirage ; la dernière la repose (spec § 14.4).
  const u = user(0);
  watched(u, film({
    aisle: 'maigre',
    directors: [],
    year: null,
    actors: [
      { name: 'Sigourney Weaver', character: 'Ripley' },
      { name: 'Tom Skerritt', character: 'Garde' },
      { name: 'Tom Skerritt', character: 'Garde' },
      { name: 'Bill Paxton', character: 'Soldat' },
      { name: 'Bill Paxton', character: 'Soldat' },
      { name: 'Ian Holm', character: 'Pilote' },
    ],
  }), 100);
  const results = [];
  for (let i = 0; i < 4; i++) results.push(await turn(u, true, T0 + i * 10_000));
  assert.deepEqual(results.map((r) => r.position), [1, 2, 3, 4]);
  for (const r of results) assert.ok(['Sigourney Weaver', 'Ripley'].includes(r.answer), r.answer);
  assert.deepEqual(results[3].done, { correct: 4, of: 4, reward: 3, credited: 3 });
});

test('PARTIE: une partie par jour', async () => {
  const u = player();
  await play(u, 0);
  assert.equal(balance(u), 0);
  const s = Z.quizStatus(u, T0 + 60_000);
  assert.deepEqual([s.kind, s.reason, s.gamesLeftThisWeek], ['ferme', 'jour', 2]);
  await assert.rejects(Z.askQuestion(u, T0 + 60_000, DEPS), { code: 'closed', name: 'QuizError' });
  assert.equal(gamesOf(u).length, 1);
});

test('PARTIE: trois parties par semaine, de nouveau le lundi suivant', async () => {
  const u = player();
  for (let d = 0; d < 3; d++) await play(u, 0, T0 + d * DAY);
  const jeudi = Z.quizStatus(u, T0 + 3 * DAY);
  assert.deepEqual([jeudi.kind, jeudi.reason, jeudi.gamesLeftThisWeek], ['ferme', 'semaine', 0]);
  await assert.rejects(Z.askQuestion(u, T0 + 3 * DAY, DEPS), { code: 'closed' });
  const lundi = Z.quizStatus(u, T0 + 7 * DAY);
  assert.deepEqual([lundi.kind, lundi.game, lundi.open, lundi.gamesLeftThisWeek], ['quiz', null, null, 3]);
  assert.deepEqual(gamesOf(u).map((g) => g.day), ['2026-12-14', '2026-12-15', '2026-12-16']);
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
  const u = player();
  G.grantGift(u, 'michel', 3, T0);
  setCredits(u, 0);
  assert.deepEqual(Z.quizStatus(u, T0),
    { kind: 'ferme', reason: 'plafond', gamesLeftThisWeek: 3, expired: null, finished: null });
  await assert.rejects(Z.askQuestion(u, T0, DEPS), { code: 'closed' });
  assert.equal(gamesOf(u).length, 0);
});

test('PARTIE: Michel remplit le plafond pendant la partie : barème noté, rien versé, aucune ligne du quiz', async () => {
  const u = player();
  await turn(u, true, T0);
  G.grantGift(u, 'michel', 3, T0 + 5_000);
  let last;
  for (let i = 1; i < 4; i++) last = await turn(u, true, T0 + i * 10_000);
  assert.deepEqual(last.done, { correct: 4, of: 4, reward: 3, credited: 0 });
  assert.equal(last.newBalance, 3);
  assert.deepEqual(giftsOf(u), [{ source: 'michel', amount: 3 }]);
  const [g] = gamesOf(u);
  assert.deepEqual([g.correct, g.reward, g.credited, g.ended_at_ms], [4, 3, 0, T0 + 31_000]);
});

test('PARTIE: le seuil se vérifie au début seulement', async () => {
  const u = player();
  await turn(u, true, T0);
  setCredits(u, 5);
  const s = Z.quizStatus(u, T0 + 5_000);
  assert.deepEqual([s.kind, s.game.asked, s.game.correct, s.open], ['quiz', 1, 1, null]);
  const q2 = await Z.askQuestion(u, T0 + 10_000, DEPS);
  assert.equal(q2.position, 2);
  Z.answerQuestion(u, q2.id, answerOf(q2.id), T0 + 11_000);
  await turn(u, true, T0 + 20_000);
  const last = await turn(u, true, T0 + 30_000);
  assert.deepEqual(last.done, { correct: 4, of: 4, reward: 3, credited: 3 });
  assert.equal(last.newBalance, 8);
});

test('PARTIE: double réponse à la 4ᵉ question : un seul gain, même résultat', async () => {
  const u = player();
  for (let i = 0; i < 3; i++) await turn(u, true, T0 + i * 10_000);
  const q = await Z.askQuestion(u, T0 + 30_000, DEPS);
  assert.equal(q.position, 4);
  const { next: _premier, ...a } = Z.answerQuestion(u, q.id, answerOf(q.id), T0 + 32_000);
  // Le second appui arrive après le délai (réseau perdu puis retrouvé) : le résultat reste celui du premier.
  const { next: _second, ...b } = Z.answerQuestion(u, q.id, wrongOf(q.id), T0 + 90_000);
  assert.deepEqual(b, a);
  assert.deepEqual([a.outcome, a.position, a.correctSoFar], ['juste', 4, 4]);
  assert.deepEqual(a.done, { correct: 4, of: 4, reward: 3, credited: 3 });
  assert.equal(balance(u), 3);
  assert.deepEqual(giftsOf(u), [{ source: 'quiz', amount: 3 }]);
  assert.equal(gamesOf(u)[0].ended_at_ms, T0 + 32_000);
});

test('PARTIE: deux demandes simultanées au départ : une seule partie, une seule question', async () => {
  const u = user(0);
  watched(u, film({ aisle: 'simultane' }), 100);
  for (const title of ['Alien', 'Ran', 'Seven']) film({ title, aisle: 'simultane' });
  const lent = {
    rand: seq(0.4, 0.8, 0.2),
    kinds: ['image'],
    textlessBackdrop: () => new Promise((resolve) => setTimeout(() => resolve('/lent.jpg'), 10)),
    ...FIXE,
  };
  const [a, b] = await Promise.all([Z.askQuestion(u, T0, lent), Z.askQuestion(u, T0, lent)]);
  assert.equal(a.id, b.id);
  assert.equal(questionsOf(u), 1);
  assert.equal(gamesOf(u).length, 1);
});

test('PARTIE: un tirage dépassé pendant l\'attente de TMDB n\'est pas écrit, il est refait', async () => {
  // Un seul film, la question 1 sur l'année. Pendant que la demande A attend TMDB pour l'image, une demande B fait le
  // même tirage (l'image), pose la question 2 et le visiteur y répond. Le tirage de A, fait pour une partie à une
  // question, reposerait l'image en question 3 : il n'est pas écrit, et le nouveau tirage prend la sorte qui reste.
  const u = user(0);
  watched(u, film({ title: 'Brazil', aisle: 'course' }), 100);
  for (const title of ['Alien', 'Ran', 'Seven']) film({ title, aisle: 'course' });
  await turn(u, true, T0, { ...DEPS, kinds: ['annee'] });
  const b = { rand: () => 0.99, kinds: ['image', 'realisateur'], textlessBackdrop: async () => '/course.jpg', ...FIXE };
  let interrupted = false;
  const a = {
    ...b,
    textlessBackdrop: async () => {
      if (!interrupted) {
        interrupted = true;
        await turn(u, true, T0 + 10_000, b);
      }
      return '/course.jpg';
    },
  };
  const q = await Z.askQuestion(u, T0 + 10_000, a);
  assert.ok(interrupted);
  assert.deepEqual([q.position, q.kind], [3, 'realisateur']);
  const rows = db.prepare('SELECT kind, position FROM quiz_questions WHERE user_id = ? ORDER BY position').all(u)
    .map((r) => ({ ...r }));
  assert.deepEqual(rows, [
    { kind: 'annee', position: 1 },
    { kind: 'image', position: 2 },
    { kind: 'realisateur', position: 3 },
  ]);
  assert.equal(gamesOf(u).length, 1);
});

test('PARTIE: redemander rend la même question, comptée une fois', async () => {
  const u = player();
  const q = await Z.askQuestion(u, T0, DEPS);
  const again = await Z.askQuestion(u, T0 + 5_000, DEPS);
  assert.equal(again.id, q.id);
  assert.equal(again.secondsLeft, 15);
  assert.equal(again.position, 1);
  const status = Z.quizStatus(u, T0 + 5_000);
  assert.equal(status.kind, 'quiz');
  assert.equal(status.open.id, q.id);
  assert.deepEqual([status.game.asked, status.gamesLeftThisWeek], [1, 2]);
  assert.equal(questionsOf(u), 1);
  assert.equal(gamesOf(u).length, 1);
});

test('PARTIE: après 25 s, temps écoulé', async () => {
  const a = player();
  const qa = await Z.askQuestion(a, T0, DEPS);
  assert.equal(Z.answerQuestion(a, qa.id, answerOf(qa.id), T0 + 24_999).outcome, 'juste');
  const b = player();
  const qb = await Z.askQuestion(b, T0, DEPS);
  const r = Z.answerQuestion(b, qb.id, answerOf(qb.id), T0 + 25_001);
  assert.deepEqual([r.outcome, r.correctSoFar, r.done, r.newBalance], ['temps', 0, null, 0]);
  // Le compte à rebours de la borne arrivé à zéro envoie « aucun choix » : temps écoulé aussi.
  const c = player();
  const qc = await Z.askQuestion(c, T0, DEPS);
  const rc = Z.answerQuestion(c, qc.id, null, T0 + 20_000);
  assert.equal(rc.outcome, 'temps');
  assert.equal(rc.chosenIndex, null);
});

test('PARTIE: question périmée sans réponse, close au passage suivant avec sa première ligne', async () => {
  const u = player();
  const q = await Z.askQuestion(u, T0, DEPS);
  const s = Z.quizStatus(u, T0 + 30_000);
  assert.deepEqual(s, {
    kind: 'quiz',
    game: { id: gamesOf(u)[0].id, asked: 1, correct: 0, of: 4 },
    open: null,
    gamesLeftThisWeek: 2,
    expired: { intro: q.intro, prompt: q.prompt, answer: q.choices[answerOf(q.id)] },
    finished: null,
  });
  assert.equal(rowOf(q.id).outcome, 'temps');
  assert.equal(Z.quizStatus(u, T0 + 31_000).expired, null);
  // Une réponse arrivée après la clôture rend le même « temps écoulé ».
  const late = Z.answerQuestion(u, q.id, answerOf(q.id), T0 + 32_000);
  assert.deepEqual([late.outcome, late.done], ['temps', null]);
  // Demander directement une question après la péremption clôt l'ancienne et pose la suivante de la même partie.
  const v = player();
  const old = await Z.askQuestion(v, T0, DEPS);
  const fresh = await Z.askQuestion(v, T0 + 30_000, DEPS);
  assert.notEqual(fresh.id, old.id);
  assert.equal(rowOf(old.id).outcome, 'temps');
  assert.deepEqual([fresh.secondsLeft, fresh.position], [20, 2]);
  assert.equal(gamesOf(v).length, 1);
});

test('PARTIE: question d\'image : chemin sans texte, recadrage, révélé après réponse', async () => {
  const u = user(0);
  const f = film({ title: 'Brazil', aisle: 'images' });
  watched(u, f, 100);
  for (const title of ['Alien', 'Ran', 'Seven']) film({ title, aisle: 'images' });
  const asked = [];
  const prepared = [];
  const deps = {
    rand: seq(0.2, 0.7, 0.4),
    kinds: ['image'],
    textlessBackdrop: async (tmdbId) => { asked.push(tmdbId); return '/sans-texte.jpg'; },
    clock: () => 0,
    imageDetail: async (imagePath, crop) => { prepared.push({ imagePath, crop }); },
  };
  const q = await Z.askQuestion(u, T0, deps);
  assert.equal(q.kind, 'image');
  assert.equal(q.hasImage, true);
  assert.equal(q.intro, null);
  assert.equal(q.prompt, 'De quel film est cette image ?'); // espace insécable avant « ? », comme la borne
  assert.equal(q.choices[answerOf(q.id)], 'Brazil');
  assert.ok(!JSON.stringify(q).includes('sans-texte'));
  assert.deepEqual(asked, [db.prepare('SELECT tmdb_id FROM films WHERE id = ?').get(f).tmdb_id]);
  const src = Z.questionImageSource(u, q.id);
  assert.equal(src.imagePath, '/sans-texte.jpg');
  assert.equal(src.revealed, false);
  for (const k of ['x', 'y', 'w', 'h']) assert.ok(src.crop[k] >= 0 && src.crop[k] <= 1, `${k} = ${src.crop[k]}`);
  assert.ok(src.crop.x + src.crop.w <= 1 && src.crop.y + src.crop.h <= 1);
  // Le détail a été préparé (octets TMDB et recadrage) avant de garder la question, avec le cadrage enregistré.
  assert.deepEqual(prepared, [{ imagePath: '/sans-texte.jpg', crop: src.crop }]);
  assert.equal(Z.questionImageSource(user(0), q.id), null);
  Z.answerQuestion(u, q.id, answerOf(q.id), T0 + 3_000);
  assert.equal(Z.questionImageSource(u, q.id).revealed, true);
  // Une question sans image n'a pas de source.
  const v = player();
  const plain = await Z.askQuestion(v, T0, DEPS);
  assert.equal(Z.questionImageSource(v, plain.id), null);
});

test('PARTIE: image impossible à préparer (TMDB, sharp) : une question d\'une autre sorte', async () => {
  const u = user(0);
  watched(u, film({ title: 'Brazil', aisle: 'prepa' }), 100);
  for (const title of ['Alien', 'Ran', 'Seven']) film({ title, aisle: 'prepa' });
  const prepared = [];
  const deps = {
    rand: () => 0.99, // aucun mélange : l'image est essayée d'abord, l'année ensuite
    kinds: ['image', 'annee'],
    textlessBackdrop: async () => '/prepa.jpg',
    clock: () => 0,
    imageDetail: async (imagePath) => { prepared.push(imagePath); throw new Error('Input buffer contains unsupported image format'); },
  };
  const warnings = [];
  const warn = console.warn;
  console.warn = (...args) => warnings.push(args.map(String).join(' '));
  let q;
  try {
    q = await Z.askQuestion(u, T0, deps);
  } finally {
    console.warn = warn;
  }
  assert.deepEqual(prepared, ['/prepa.jpg']);
  assert.equal(q.kind, 'annee');
  assert.equal(q.hasImage, false);
  assert.equal(rowOf(q.id).image_path, null);
  assert.equal(questionsOf(u), 1);
  // L'échec est dit au journal du serveur, sans le visiteur.
  assert.equal(warnings.length, 1);
  const username = db.prepare('SELECT username FROM users WHERE id = ?').get(u).username;
  assert.ok(!warnings[0].includes(username), warnings[0]);
});

test('PARTIE: l\'attente de TMDB décale l\'échéance d\'autant', async () => {
  const u = user(0);
  watched(u, film({ title: 'Brazil', aisle: 'attente' }), 100);
  for (const title of ['Alien', 'Ran', 'Seven']) film({ title, aisle: 'attente' });
  let t = 1_000;
  const deps = {
    rand: seq(0.2, 0.7, 0.4),
    kinds: ['image'],
    clock: () => t,
    textlessBackdrop: async () => { t += 2_500; return '/attente.jpg'; },
    imageDetail: async () => { t += 500; },
  };
  const q = await Z.askQuestion(u, T0, deps);
  const row = rowOf(q.id);
  assert.equal(row.asked_at_ms, T0 + 3_000);
  assert.equal(row.deadline_ms, T0 + 3_000 + Z.QUIZ_ANSWER_MS);
  assert.equal(gamesOf(u)[0].started_at_ms, T0 + 3_000);
  assert.equal(q.secondsLeft, 20);
  // 24 s après l'arrivée de la question au téléphone (27 s après la demande) : encore dans la marge.
  assert.equal(Z.answerQuestion(u, q.id, answerOf(q.id), T0 + 3_000 + 24_000).outcome, 'juste');
});

test('PARTIE: aucune sorte possible pour ses films : refusé, aucune partie comptée', async () => {
  const u = player();
  const sansImage = { rand: seq(0.3), kinds: ['image'], textlessBackdrop: async () => null, ...FIXE };
  await assert.rejects(Z.askQuestion(u, T0, sansImage), { code: 'closed' });
  const enPanne = { rand: seq(0.3), kinds: ['image'], textlessBackdrop: async () => { throw new Error('TMDB'); }, ...FIXE };
  await assert.rejects(Z.askQuestion(u, T0, enPanne), { code: 'closed' });
  const sharpEnPanne = {
    rand: seq(0.3),
    kinds: ['image'],
    textlessBackdrop: async () => '/illisible.jpg',
    clock: () => 0,
    imageDetail: async () => { throw new Error('sharp'); },
  };
  const warn = console.warn;
  console.warn = () => {};
  try {
    await assert.rejects(Z.askQuestion(u, T0, sharpEnPanne), { code: 'closed' });
  } finally {
    console.warn = warn;
  }
  assert.equal(questionsOf(u), 0);
  assert.equal(gamesOf(u).length, 0);
  assert.deepEqual(Z.quizStatus(u, T0),
    { kind: 'quiz', game: null, open: null, gamesLeftThisWeek: 3, expired: null, finished: null });
});

test('PARTIE: question d\'un autre visiteur ou de la première version : introuvable', async () => {
  const u = player();
  const q = await Z.askQuestion(u, T0, DEPS);
  const autre = player();
  assert.throws(() => Z.answerQuestion(autre, q.id, answerOf(q.id), T0 + 1_000), { code: 'not-found', name: 'QuizError' });
  assert.throws(() => Z.answerQuestion(u, 999_999, 0, T0 + 1_000), { code: 'not-found' });
  assert.equal(rowOf(q.id).outcome, null);
  assert.equal(balance(autre), 0);
  // Une question isolée de la première version (sans partie), close par la migration : pas de résultat de partie.
  const ancienne = Number(db.prepare(
    `INSERT INTO quiz_questions (user_id, film_id, kind, prompt, intro, choices, answer_index, day, asked_at_ms,
       deadline_ms, outcome)
     VALUES (?, ?, 'annee', 'En quelle année ?', NULL, '["1989","1990","1991","1992"]', 1, '2026-12-12', ?, ?, 'temps')`,
  ).run(autre, Z.quizFilmIds(autre)[0], T0 - 2 * DAY, T0 - 2 * DAY + 20_000).lastInsertRowid);
  assert.throws(() => Z.answerQuestion(autre, ancienne, 1, T0), { code: 'not-found' });
});

test('PARTIE: un choix hors de 0 à 3 est refusé', async () => {
  const u = player();
  const q = await Z.askQuestion(u, T0, DEPS);
  for (const bad of [-1, 4, 1.5, Number.NaN, '1', undefined]) {
    assert.throws(() => Z.answerQuestion(u, q.id, bad, T0 + 1_000), { code: 'invalid' }, String(bad));
  }
  assert.equal(rowOf(q.id).outcome, null);
});

test('REPRISE: la partie reprend où elle en était', async () => {
  const u = player();
  await turn(u, true, T0);
  const tard = T0 + 3 * 3_600_000; // 14 h à Paris, le même jour
  const s = Z.quizStatus(u, tard);
  assert.deepEqual([s.kind, s.game, s.open, s.expired, s.finished],
    ['quiz', { id: gamesOf(u)[0].id, asked: 1, correct: 1, of: 4 }, null, null, null]);
  const q2 = await Z.askQuestion(u, tard, DEPS);
  assert.equal(q2.position, 2);
  assert.equal(gamesOf(u).length, 1);
});

test('REPRISE: question laissée en plan, temps écoulé, puis la suivante le même jour', async () => {
  const u = player();
  const q = await Z.askQuestion(u, T0, DEPS);
  const s = Z.quizStatus(u, T0 + 30_000);
  assert.deepEqual(s.expired, { intro: q.intro, prompt: q.prompt, answer: q.choices[answerOf(q.id)] });
  assert.deepEqual([s.kind, s.game.asked, s.game.correct, s.open, s.finished], ['quiz', 1, 0, null, null]);
  const q2 = await Z.askQuestion(u, T0 + 60_000, DEPS);
  assert.equal(q2.position, 2);
  assert.equal(gamesOf(u).length, 1);
});

test('REPRISE: la 4ᵉ question laissée en plan termine la partie', async () => {
  const u = player();
  for (let i = 0; i < 3; i++) await turn(u, true, T0 + i * 10_000);
  const q4 = await Z.askQuestion(u, T0 + 30_000, DEPS);
  assert.equal(q4.position, 4);
  const s = Z.quizStatus(u, T0 + 60_000);
  assert.deepEqual(s.expired, { intro: q4.intro, prompt: q4.prompt, answer: q4.choices[answerOf(q4.id)] });
  assert.deepEqual(s.finished, { correct: 3, of: 4, reward: 2, credited: 2 });
  assert.deepEqual([s.kind, s.reason], ['ferme', 'credits']);
  assert.equal(balance(u), 2);
  assert.deepEqual(giftsOf(u), [{ source: 'quiz', amount: 2 }]);
  const [g] = gamesOf(u);
  assert.deepEqual([g.correct, g.reward, g.credited, g.ended_at_ms], [3, 2, 2, T0 + 60_000]);
});

test('MINUIT: une partie inachevée se termine à la première lecture du lendemain', async () => {
  const u = player();
  await turn(u, true, T0);
  await turn(u, true, T0 + 10_000);
  // Encore la veille au soir : la partie attend la suite.
  const soir = Z.quizStatus(u, Date.UTC(2026, 11, 14, 22, 59));
  assert.deepEqual([soir.kind, soir.game.asked, soir.finished], ['quiz', 2, null]);
  const s = Z.quizStatus(u, LENDEMAIN);
  assert.deepEqual(s.finished, { correct: 2, of: 4, reward: 1, credited: 1 });
  assert.equal(s.expired, null);
  assert.deepEqual([s.kind, s.reason, s.gamesLeftThisWeek], ['ferme', 'credits', 2]);
  assert.equal(balance(u), 1);
  assert.deepEqual(giftDaysOf(u), [{ source: 'quiz', amount: 1, day: '2026-12-14' }]);
  const [g] = gamesOf(u);
  assert.deepEqual([g.correct, g.reward, g.credited, g.ended_at_ms], [2, 1, 1, LENDEMAIN]);
});

test('MINUIT: une question encore ouverte à minuit, sa réponse termine la partie', async () => {
  const u = player();
  const q = await Z.askQuestion(u, VEILLE_23H59_50, DEPS);
  // 0 h 00 min 02 s : la question court encore, la partie n'est pas soldée tant qu'elle est ouverte.
  const s = Z.quizStatus(u, VEILLE_23H59_50 + 12_000);
  assert.deepEqual([s.kind, s.open?.id, s.expired, s.finished], ['quiz', q.id, null, null]);
  const r = Z.answerQuestion(u, q.id, answerOf(q.id), Date.UTC(2026, 11, 14, 23, 0, 5));
  assert.deepEqual([r.outcome, r.position, r.correctSoFar], ['juste', 1, 1]);
  assert.deepEqual(r.done, { correct: 1, of: 4, reward: 1, credited: 1 });
  assert.equal(r.newBalance, 1);
  assert.equal(r.next.finished, null); // rendu par `done`, pas une seconde fois
  assert.deepEqual(giftDaysOf(u), [{ source: 'quiz', amount: 1, day: '2026-12-14' }]);
});

test('MINUIT: le gain compte dans le plafond du jour de la partie', async () => {
  const u = player();
  G.grantGift(u, 'michel', 2, T0);
  setCredits(u, 0);
  await turn(u, true, T0);
  await turn(u, true, T0 + 10_000);
  assert.equal(Z.quizStatus(u, LENDEMAIN).finished.credited, 1);
  assert.equal(G.giftRoomToday(u, LENDEMAIN), 3);
  assert.equal(G.giftRoomToday(u, T0), 0);
});

test('MINUIT: une nouvelle partie le lendemain solde d\'abord celle de la veille', async () => {
  const u = player();
  await turn(u, false, T0);
  // Aucune lecture de l'état entre-temps : la demande de question du lendemain est la première lecture.
  const q = await Z.askQuestion(u, LENDEMAIN, DEPS);
  assert.equal(q.position, 1);
  const [veille, jour] = gamesOf(u);
  assert.deepEqual([veille.day, veille.correct, veille.reward, veille.credited, veille.ended_at_ms],
    ['2026-12-14', 0, 0, 0, LENDEMAIN]);
  assert.deepEqual([jour.day, jour.ended_at_ms, rowOf(q.id).game_id], ['2026-12-15', null, jour.id]);
  assert.deepEqual(giftsOf(u), []);
});

test('RÉSULTAT: expired et finished ne sont rendus qu\'une fois', async () => {
  // À minuit : la question 2, posée à 23 h 59 min 50 s et laissée en plan, est close et la partie soldée à 0 h 05.
  const u = player();
  await turn(u, true, T0);
  const q2 = await Z.askQuestion(u, VEILLE_23H59_50, DEPS);
  const first = Z.quizStatus(u, LENDEMAIN);
  assert.deepEqual(first.expired, { intro: q2.intro, prompt: q2.prompt, answer: q2.choices[answerOf(q2.id)] });
  assert.deepEqual(first.finished, { correct: 1, of: 4, reward: 1, credited: 1 });
  const second = Z.quizStatus(u, LENDEMAIN + 1_000);
  assert.deepEqual([second.expired, second.finished], [null, null]);
  // Une réponse tardive à la question close rend le résultat enregistré, sans rien de plus.
  const late = Z.answerQuestion(u, q2.id, answerOf(q2.id), LENDEMAIN + 2_000);
  assert.deepEqual([late.outcome, late.done, late.next.finished], ['temps', first.finished, null]);
  assert.deepEqual(giftsOf(u), [{ source: 'quiz', amount: 1 }]);
  // Le jour même, quand la 4ᵉ question laissée en plan termine une partie à 0 sur 4.
  const v = player();
  for (let i = 0; i < 3; i++) await turn(v, false, T0 + i * 10_000);
  await Z.askQuestion(v, T0 + 30_000, DEPS);
  const a = Z.quizStatus(v, T0 + 60_000);
  assert.notEqual(a.expired, null);
  assert.deepEqual(a.finished, { correct: 0, of: 4, reward: 0, credited: 0 });
  const b = Z.quizStatus(v, T0 + 61_000);
  assert.deepEqual([b.expired, b.finished, b.kind, b.reason], [null, null, 'ferme', 'jour']);
});

test('IMAGE: lib/quiz.ts ne charge sharp que pour la question d\'image', () => {
  const src = readFileSync(new URL('../../lib/quiz.ts', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /^import .* from '\.\/quiz-image'/m);
  assert.match(src, /await import\('\.\/quiz-image'\)/);
});

test('COUP DE POUCE: à zéro sans film interrogeable, 2 crédits, une seule fois', () => {
  const u = user(0);
  watched(u, film(), 50); // vu à moitié : pas interrogeable
  assert.deepEqual(Z.quizStatus(u, T0),
    { kind: 'coup-de-pouce', amount: 2, gamesLeftThisWeek: 3, expired: null, finished: null });
  assert.deepEqual(Z.claimStarterGift(u, T0), { given: 2, newBalance: 2 });
  assert.deepEqual(Z.quizStatus(u, T0),
    { kind: 'ferme', reason: 'credits', gamesLeftThisWeek: 3, expired: null, finished: null });
  setCredits(u, 0);
  assert.deepEqual(Z.quizStatus(u, T0 + DAY),
    { kind: 'ferme', reason: 'aucun-film', gamesLeftThisWeek: 3, expired: null, finished: null });
  assert.throws(() => Z.claimStarterGift(u, T0 + DAY), { code: 'closed', name: 'QuizError' });
  assert.equal(balance(u), 0);
  // Hors plafond : les 3 crédits du jour restent au quiz.
  assert.equal(G.giftRoomToday(u, T0), 3);
  // Un film vu jusqu'au bout ensuite : le quiz s'ouvre.
  watched(u, film(), 100);
  assert.deepEqual(Z.quizStatus(u, T0 + DAY),
    { kind: 'quiz', game: null, open: null, gamesLeftThisWeek: 3, expired: null, finished: null });
});

test('COUP DE POUCE: refusé avec un film interrogeable ou un solde non nul', () => {
  const avecFilm = player();
  assert.throws(() => Z.claimStarterGift(avecFilm, T0), { code: 'closed' });
  const riche = user(1);
  assert.deepEqual(Z.quizStatus(riche, T0),
    { kind: 'ferme', reason: 'credits', gamesLeftThisWeek: 3, expired: null, finished: null });
  assert.throws(() => Z.claimStarterGift(riche, T0), { code: 'closed' });
  assert.equal(G.hasStarterGift(avecFilm), false);
  assert.equal(G.hasStarterGift(riche), false);
  assert.equal(balance(avecFilm), 0);
  assert.equal(balance(riche), 1);
});
