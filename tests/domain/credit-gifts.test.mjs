import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

// Le registre des crédits offerts (lib/credit-gifts.ts) : plafond commun de 3 par jour de Paris pour le quiz et Michel,
// coup de pouce unique par compte, sur une base en mémoire.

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
const G = await import('../../lib/credit-gifts.ts');
const { db } = await import('../../lib/db.ts');

let seq = 0;
const user = (credits) => Number(db.prepare(
  "INSERT INTO users (username, password_hash, recovery_phrase_hash, credits) VALUES (?, 'x', 'y', ?)",
).run(`client-${++seq}`, credits).lastInsertRowid);
const T0 = Date.UTC(2026, 11, 12, 10, 0);

test('REGISTRE: un don crédite le compte et s\'inscrit', () => {
  const u = user(0);
  assert.deepEqual(G.grantGift(u, 'michel', 1, T0), { given: 1, newBalance: 1 });
  assert.equal(G.giftsToday(u, T0), 1);
});
test('REGISTRE: plafond commun de 3 par jour, quiz et Michel confondus', () => {
  const u = user(0);
  assert.deepEqual(G.grantGift(u, 'quiz', 1, T0), { given: 1, newBalance: 1 });
  assert.deepEqual(G.grantGift(u, 'michel', 3, T0), { given: 2, newBalance: 3 });
  assert.deepEqual(G.grantGift(u, 'michel', 1, T0), { given: 0, newBalance: 3 });
  assert.equal(G.giftRoomToday(u, T0), 0);
});
test('REGISTRE: le plafond repart à minuit, heure de Paris', () => {
  const u = user(0);
  G.grantGift(u, 'quiz', 3, Date.UTC(2026, 11, 12, 22, 59));
  assert.equal(G.giftRoomToday(u, Date.UTC(2026, 11, 12, 22, 59)), 0);
  assert.equal(G.giftRoomToday(u, Date.UTC(2026, 11, 12, 23, 0)), 3);
});
test('REGISTRE: le coup de pouce, une fois par compte, hors plafond', () => {
  const u = user(0);
  assert.deepEqual(G.grantStarterGift(u, T0), { given: 2, newBalance: 2 });
  assert.equal(G.hasStarterGift(u), true);
  assert.deepEqual(G.grantStarterGift(u, T0 + 86_400_000), { given: 0, newBalance: 2 });
  assert.equal(G.giftRoomToday(u, T0), 3);
});
test('REGISTRE: utilisable dans la transaction d\'un appelant', () => {
  const u = user(0);
  const out = db.transaction(() => G.grantGift(u, 'quiz', 1, T0))();
  assert.deepEqual(out, { given: 1, newBalance: 1 });
});
test('TABLES: une seule question ouverte par visiteur (index unique partiel)', () => {
  const u = user(0);
  const f = Number(db.prepare(
    'INSERT INTO films (tmdb_id, title, poster_url, is_available, stock) VALUES (?, ?, ?, 1, 1)',
  ).run(9000 + u, `Film ${u}`, 'https://image.tmdb.org/t/p/w500/p.jpg').lastInsertRowid);
  const open = () => db.prepare(
    `INSERT INTO quiz_questions (user_id, film_id, kind, prompt, choices, answer_index, day, asked_at_ms, deadline_ms)
     VALUES (?, ?, 'annee', 'En quelle année ?', '["1","2","3","4"]', 0, '2026-12-12', 1, 2)`,
  ).run(u, f);
  open();
  assert.throws(open, (e) => e.code === 'SQLITE_CONSTRAINT_UNIQUE');
});
test('TABLES: une seule partie ouverte par visiteur', () => {
  const u = user(0);
  const start = (ended) => db.prepare(
    `INSERT INTO quiz_games (user_id, day, week, started_at_ms, ended_at_ms) VALUES (?, '2026-12-14', '2026-12-14', 1, ?)`,
  ).run(u, ended);
  start(null);
  assert.throws(() => start(null), (e) => e.code === 'SQLITE_CONSTRAINT_UNIQUE');
  start(5);
});
