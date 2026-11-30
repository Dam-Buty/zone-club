import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';

// Liste « À voir plus tard » : lib/watchlist.ts exécuté sur une base en mémoire.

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

process.env.DATABASE_PATH = ':memory:';
const W = await import('../../lib/watchlist.ts');
const { db } = await import('../../lib/db.ts');

let seq = 0;
const user = () => Number(db.prepare(
  "INSERT INTO users (username, password_hash, recovery_phrase_hash) VALUES (?, 'x', 'y')",
).run(`client-${++seq}`).lastInsertRowid);
const film = (available = 1) => {
  const n = ++seq;
  return Number(db.prepare(
    'INSERT INTO films (tmdb_id, title, poster_url, release_year, is_available) VALUES (?, ?, ?, ?, ?)',
  ).run(1000 + n, `Film ${n}`, `https://image.tmdb.org/t/p/w500/p${n}.jpg`, 1980 + n, available).lastInsertRowid);
};

test('LISTE: ranger, relister (plus récent d\'abord), retirer', () => {
  const u = user();
  const f1 = film();
  const f2 = film();
  assert.equal(W.addWatch(u, f1), true);
  assert.equal(W.addWatch(u, f2), true);
  const items = W.listWatch(u);
  assert.deepEqual(items.map((i) => i.filmId), [f2, f1]);
  assert.equal(items[0].available, true);
  assert.match(items[0].posterUrl, /^https:\/\/image\.tmdb\.org\//);
  assert.equal(typeof items[0].releaseYear, 'number');
  assert.equal(typeof items[0].tmdbId, 'number');
  assert.equal(W.removeWatch(u, f2), true);
  assert.deepEqual(W.listWatch(u).map((i) => i.filmId), [f1]);
  assert.equal(W.removeWatch(u, f2), false);
});

test("LISTE: un compte ne voit ni ne retire la liste d'un autre", () => {
  const a = user();
  const b = user();
  const f = film();
  W.addWatch(a, f);
  assert.deepEqual(W.listWatch(b), []);
  assert.equal(W.removeWatch(b, f), false);
  assert.equal(W.listWatch(a).length, 1);
});

test('LISTE: ranger deux fois = une ligne', () => {
  const u = user();
  const f = film();
  assert.equal(W.addWatch(u, f), true);
  assert.equal(W.addWatch(u, f), true);
  assert.equal(W.listWatch(u).length, 1);
});

test('LISTE: film inexistant → false', () => {
  const u = user();
  assert.equal(W.addWatch(u, 999999), false);
  assert.deepEqual(W.listWatch(u), []);
});

test('LISTE: un film invisible ne se range pas (false), la route répond 404 « Film inconnu. »', () => {
  const u = user();
  const f = film(0);
  assert.equal(W.addWatch(u, f), false);
  assert.deepEqual(W.listWatch(u), []);
  const route = readFileSync(new URL('../../app/api/me/watchlist/route.ts', import.meta.url), 'utf8');
  assert.match(route, /Film inconnu\./);
  assert.match(route, /status: 404/);
});

test('LISTE: film rendu invisible → available false, toujours listé', () => {
  const u = user();
  const f = film();
  W.addWatch(u, f);
  db.prepare('UPDATE films SET is_available = 0 WHERE id = ?').run(f);
  const items = W.listWatch(u);
  assert.equal(items.length, 1);
  assert.equal(items[0].available, false);
});

test('LISTE: film supprimé → disparaît', () => {
  const u = user();
  const f = film();
  W.addWatch(u, f);
  db.prepare('DELETE FROM films WHERE id = ?').run(f);
  assert.deepEqual(W.listWatch(u), []);
});

test('LISTE: les trois routes exigent une session', () => {
  for (const p of ['app/api/me/watchlist/route.ts', 'app/api/me/watchlist/[filmId]/route.ts']) {
    const src = readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');
    const handlers = src.match(/export async function (GET|POST|DELETE)/g) ?? [];
    const guards = src.match(/getUserFromSession\(/g) ?? [];
    assert.ok(handlers.length > 0, p);
    assert.equal(guards.length, handlers.length, p);
    assert.match(src, /Non authentifié/);
    assert.match(src, /status: 401/);
  }
});
