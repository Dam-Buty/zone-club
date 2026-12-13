import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

// Le Hess Quizz et le coup de pouce du débutant (spec 2026-12-11-borne-quiz-credits, §§ 5.1, 7, 8) : lib/quiz.ts sur une
// base en mémoire. Le temps est passé en argument (`nowMs`), l'horloge qui mesure l'attente de TMDB (`clock`) est figée ;
// TMDB et sharp ne sont jamais appelés (`textlessBackdrop` et `imageDetail` toujours injectés).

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
const giftsOf = (u) => db.prepare('SELECT source, amount FROM credit_gifts WHERE user_id = ? ORDER BY id').all(u)
  .map((r) => ({ ...r }));
/** Un visiteur à zéro crédit qui a vu un film jusqu'au bout. */
const player = () => {
  const u = user(0);
  watched(u, film(), 100);
  return u;
};
const seq = (...v) => { let i = 0; return () => v[i++ % v.length]; };
/** L'horloge figée et la préparation de l'image réussie : sans attente, sans réseau. */
const FIXE = { clock: () => 0, imageDetail: async () => {} };
const DEPS = { rand: seq(0.1, 0.6, 0.3), textlessBackdrop: async () => null, ...FIXE };
const T0 = Date.UTC(2026, 11, 12, 10, 0);
const DAY = 86_400_000;

test('QUIZ: fermé tant que le solde n\'est pas à zéro', async () => {
  const u = user(1);
  watched(u, film(), 100);
  assert.deepEqual(Z.quizStatus(u, T0), { kind: 'ferme', reason: 'credits', expired: null });
  await assert.rejects(Z.askQuestion(u, T0, DEPS), { code: 'closed', name: 'QuizError' });
  assert.equal(questionsOf(u), 0);
});

test('QUIZ: films interrogés = vus à 80 % ou critiqués', () => {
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

test('QUIZ: à zéro avec un film vu, 3 questions', () => {
  const u = player();
  assert.deepEqual(Z.quizStatus(u, T0), { kind: 'quiz', questionsLeft: 3, open: null, expired: null });
});

test('QUIZ: la question envoyée ne contient pas la réponse', async () => {
  const u = user(0);
  watched(u, film({ title: 'Heat' }), 100);
  const q = await Z.askQuestion(u, T0, DEPS);
  assert.deepEqual(Object.keys(q).sort(), ['choices', 'hasImage', 'id', 'intro', 'kind', 'prompt', 'secondsLeft']);
  assert.equal(q.secondsLeft, 20);
  assert.equal(q.intro, 'Vous avez regardé « Heat ».');
  assert.equal(q.hasImage, false);
  assert.equal(q.choices.length, 4);
  const row = rowOf(q.id);
  assert.equal(row.deadline_ms, T0 + Z.QUIZ_ANSWER_MS);
  assert.equal(row.day, '2026-12-12');
  assert.deepEqual([Z.QUIZ_DAILY_QUESTIONS, Z.QUIZ_ANSWER_MS, Z.QUIZ_GRACE_MS], [3, 20_000, 5_000]);
});

test('QUIZ: redemander rend la même question, comptée une fois', async () => {
  const u = player();
  const q = await Z.askQuestion(u, T0, DEPS);
  const again = await Z.askQuestion(u, T0 + 5_000, DEPS);
  assert.equal(again.id, q.id);
  assert.equal(again.secondsLeft, 15);
  const status = Z.quizStatus(u, T0 + 5_000);
  assert.equal(status.kind, 'quiz');
  assert.equal(status.questionsLeft, 2);
  assert.equal(status.open.id, q.id);
  assert.equal(questionsOf(u), 1);
});

test('QUIZ: deux demandes simultanées : une seule question ouverte', async () => {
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
});

test('QUIZ: bonne réponse : +1 crédit, puis fermé car le solde a quitté zéro', async () => {
  const u = player();
  const q = await Z.askQuestion(u, T0, DEPS);
  const r = Z.answerQuestion(u, q.id, answerOf(q.id), T0 + 3_000);
  assert.equal(r.outcome, 'juste');
  assert.equal(r.credited, 1);
  assert.equal(r.newBalance, 1);
  assert.equal(r.answerIndex, answerOf(q.id));
  assert.equal(r.chosenIndex, r.answerIndex);
  assert.equal(r.answer, q.choices[r.answerIndex]);
  assert.equal(r.next.kind, 'ferme');
  assert.equal(r.next.reason, 'credits');
  assert.deepEqual(giftsOf(u), [{ source: 'quiz', amount: 1 }]);
  assert.equal(rowOf(q.id).credited, 1);
});

test('QUIZ: double réponse : un seul crédit, même résultat', async () => {
  const u = player();
  const q = await Z.askQuestion(u, T0, DEPS);
  const { next: _premier, ...a } = Z.answerQuestion(u, q.id, answerOf(q.id), T0 + 2_000);
  // Le second appui arrive après le délai (réseau perdu puis retrouvé) : le résultat reste celui du premier.
  const { next: _second, ...b } = Z.answerQuestion(u, q.id, answerOf(q.id), T0 + 60_000);
  assert.deepEqual(b, a);
  assert.equal(a.outcome, 'juste');
  assert.equal(balance(u), 1);
  assert.deepEqual(giftsOf(u), [{ source: 'quiz', amount: 1 }]);
});

test('QUIZ: mauvaise réponse : rien perdu, la bonne réponse dite, la suivante possible', async () => {
  const u = player();
  const q = await Z.askQuestion(u, T0, DEPS);
  const wrong = wrongOf(q.id);
  const r = Z.answerQuestion(u, q.id, wrong, T0 + 4_000);
  assert.equal(r.outcome, 'faux');
  assert.equal(r.answerIndex, answerOf(q.id));
  assert.equal(r.answer, q.choices[r.answerIndex]);
  assert.equal(r.chosenIndex, wrong);
  assert.equal(r.credited, 0);
  assert.equal(r.newBalance, 0);
  assert.deepEqual(r.next, { kind: 'quiz', questionsLeft: 2, open: null, expired: null });
  assert.deepEqual(giftsOf(u), []);
});

test('QUIZ: après 25 s, temps écoulé', async () => {
  const a = player();
  const qa = await Z.askQuestion(a, T0, DEPS);
  assert.equal(Z.answerQuestion(a, qa.id, answerOf(qa.id), T0 + 24_999).outcome, 'juste');
  const b = player();
  const qb = await Z.askQuestion(b, T0, DEPS);
  const r = Z.answerQuestion(b, qb.id, answerOf(qb.id), T0 + 25_001);
  assert.equal(r.outcome, 'temps');
  assert.equal(r.credited, 0);
  assert.equal(r.newBalance, 0);
  // Le compte à rebours de la borne arrivé à zéro envoie « aucun choix » : temps écoulé aussi.
  const c = player();
  const qc = await Z.askQuestion(c, T0, DEPS);
  const rc = Z.answerQuestion(c, qc.id, null, T0 + 20_000);
  assert.equal(rc.outcome, 'temps');
  assert.equal(rc.chosenIndex, null);
});

test('QUIZ: question périmée sans réponse, close au passage suivant', async () => {
  const u = player();
  const q = await Z.askQuestion(u, T0, DEPS);
  const s = Z.quizStatus(u, T0 + 30_000);
  assert.notEqual(s.expired, null);
  assert.deepEqual(s, {
    kind: 'quiz',
    questionsLeft: 2,
    open: null,
    expired: { prompt: q.prompt, answer: q.choices[answerOf(q.id)] },
  });
  assert.equal(rowOf(q.id).outcome, 'temps');
  assert.equal(Z.quizStatus(u, T0 + 31_000).expired, null);
  // Une réponse arrivée après la clôture rend le même « temps écoulé », sans crédit.
  const late = Z.answerQuestion(u, q.id, answerOf(q.id), T0 + 32_000);
  assert.equal(late.outcome, 'temps');
  assert.equal(late.credited, 0);
  // Demander directement une question après la péremption clôt l'ancienne et en pose une nouvelle.
  const v = player();
  const old = await Z.askQuestion(v, T0, DEPS);
  const fresh = await Z.askQuestion(v, T0 + 30_000, DEPS);
  assert.notEqual(fresh.id, old.id);
  assert.equal(rowOf(old.id).outcome, 'temps');
  assert.equal(fresh.secondsLeft, 20);
});

test('QUIZ: 3 questions par jour, de nouveau le lendemain', async () => {
  const u = player();
  for (let i = 0; i < 3; i++) {
    const q = await Z.askQuestion(u, T0 + i * 60_000, DEPS);
    Z.answerQuestion(u, q.id, wrongOf(q.id), T0 + i * 60_000 + 1_000);
  }
  assert.deepEqual(Z.quizStatus(u, T0 + 300_000), { kind: 'ferme', reason: 'questions', expired: null });
  await assert.rejects(Z.askQuestion(u, T0 + 300_000, DEPS), { code: 'closed' });
  assert.equal(questionsOf(u), 3);
  assert.deepEqual(Z.quizStatus(u, T0 + DAY), { kind: 'quiz', questionsLeft: 3, open: null, expired: null });
});

test('QUIZ: plafond commun atteint par Michel → fermé « plafond »', async () => {
  const u = player();
  G.grantGift(u, 'michel', 2, T0);
  setCredits(u, 0);
  assert.deepEqual(Z.quizStatus(u, T0), { kind: 'ferme', reason: 'plafond', expired: null });
  await assert.rejects(Z.askQuestion(u, T0, DEPS), { code: 'closed' });
});

test('QUIZ: plafond atteint entre la question et la réponse : bonne réponse sans crédit', async () => {
  const u = player();
  const q = await Z.askQuestion(u, T0, DEPS);
  G.grantGift(u, 'michel', 2, T0 + 1_000);
  const r = Z.answerQuestion(u, q.id, answerOf(q.id), T0 + 2_000);
  assert.equal(r.outcome, 'juste');
  assert.equal(r.credited, 0);
  assert.equal(r.newBalance, 2);
  assert.equal(rowOf(q.id).credited, 0);
  assert.deepEqual(giftsOf(u), [{ source: 'michel', amount: 2 }]);
});

test('QUIZ: le solde a quitté zéro entre la question et la réponse : crédité quand même', async () => {
  const u = player();
  const q = await Z.askQuestion(u, T0, DEPS);
  setCredits(u, 3);
  const r = Z.answerQuestion(u, q.id, answerOf(q.id), T0 + 2_000);
  assert.equal(r.outcome, 'juste');
  assert.equal(r.credited, 1);
  assert.equal(r.newBalance, 4);
});

test('QUIZ: pas deux fois de suite le même film, sauf s\'il est le seul', async () => {
  // Un tirage constant prend toujours le même film en tête : seule l'exclusion du précédent le fait changer.
  const fige = { rand: () => 0, textlessBackdrop: async () => null, ...FIXE };
  const u = user(0);
  for (let i = 0; i < 3; i++) watched(u, film(), 100);
  let previous = null;
  for (let i = 0; i < 3; i++) {
    const q = await Z.askQuestion(u, T0 + i * 60_000, fige);
    const f = rowOf(q.id).film_id;
    assert.notEqual(f, previous);
    previous = f;
    Z.answerQuestion(u, q.id, wrongOf(q.id), T0 + i * 60_000 + 1_000);
  }
  const seul = user(0);
  const s = film();
  reviewed(seul, s);
  for (let i = 0; i < 2; i++) {
    const q = await Z.askQuestion(seul, T0 + i * 60_000, fige);
    assert.equal(rowOf(q.id).film_id, s);
    Z.answerQuestion(seul, q.id, wrongOf(q.id), T0 + i * 60_000 + 1_000);
  }
});

test('QUIZ: question d\'image : chemin sans texte, recadrage, révélé après réponse', async () => {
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

test('QUIZ: image impossible à préparer (TMDB, sharp) : une question d\'une autre sorte', async () => {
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

test('QUIZ: l\'attente de TMDB décale l\'échéance d\'autant', async () => {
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
  assert.equal(q.secondsLeft, 20);
  // 24 s après l'arrivée de la question au téléphone (27 s après la demande) : encore dans la marge.
  assert.equal(Z.answerQuestion(u, q.id, answerOf(q.id), T0 + 3_000 + 24_000).outcome, 'juste');
});

test('QUIZ: aucune sorte possible pour ses films : refusé, aucune question comptée', async () => {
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
  assert.deepEqual(Z.quizStatus(u, T0), { kind: 'quiz', questionsLeft: 3, open: null, expired: null });
});

test('QUIZ: question d\'un autre visiteur : introuvable', async () => {
  const u = player();
  const q = await Z.askQuestion(u, T0, DEPS);
  const autre = player();
  assert.throws(() => Z.answerQuestion(autre, q.id, answerOf(q.id), T0 + 1_000), { code: 'not-found', name: 'QuizError' });
  assert.throws(() => Z.answerQuestion(u, 999_999, 0, T0 + 1_000), { code: 'not-found' });
  assert.equal(rowOf(q.id).outcome, null);
  assert.equal(balance(autre), 0);
});

test('QUIZ: un choix hors de 0 à 3 est refusé', async () => {
  const u = player();
  const q = await Z.askQuestion(u, T0, DEPS);
  for (const bad of [-1, 4, 1.5, Number.NaN, '1', undefined]) {
    assert.throws(() => Z.answerQuestion(u, q.id, bad, T0 + 1_000), { code: 'invalid' }, String(bad));
  }
  assert.equal(rowOf(q.id).outcome, null);
});

test('COUP DE POUCE: à zéro sans film interrogeable, 2 crédits, une seule fois', () => {
  const u = user(0);
  watched(u, film(), 50); // vu à moitié : pas interrogeable
  assert.deepEqual(Z.quizStatus(u, T0), { kind: 'coup-de-pouce', amount: 2, expired: null });
  assert.deepEqual(Z.claimStarterGift(u, T0), { given: 2, newBalance: 2 });
  assert.deepEqual(Z.quizStatus(u, T0), { kind: 'ferme', reason: 'credits', expired: null });
  setCredits(u, 0);
  assert.deepEqual(Z.quizStatus(u, T0 + DAY), { kind: 'ferme', reason: 'aucun-film', expired: null });
  assert.throws(() => Z.claimStarterGift(u, T0 + DAY), { code: 'closed', name: 'QuizError' });
  assert.equal(balance(u), 0);
  // Hors plafond : les 2 crédits du jour restent au quiz.
  assert.equal(G.giftRoomToday(u, T0), 2);
  // Un film vu jusqu'au bout ensuite : le quiz s'ouvre.
  watched(u, film(), 100);
  assert.deepEqual(Z.quizStatus(u, T0 + DAY), { kind: 'quiz', questionsLeft: 3, open: null, expired: null });
});

test('COUP DE POUCE: refusé avec un film interrogeable ou un solde non nul', () => {
  const avecFilm = player();
  assert.throws(() => Z.claimStarterGift(avecFilm, T0), { code: 'closed' });
  const riche = user(1);
  assert.deepEqual(Z.quizStatus(riche, T0), { kind: 'ferme', reason: 'credits', expired: null });
  assert.throws(() => Z.claimStarterGift(riche, T0), { code: 'closed' });
  assert.equal(G.hasStarterGift(avecFilm), false);
  assert.equal(G.hasStarterGift(riche), false);
  assert.equal(balance(avecFilm), 0);
  assert.equal(balance(riche), 1);
});
