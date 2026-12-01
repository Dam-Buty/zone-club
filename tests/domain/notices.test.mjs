import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

// Avis de la borne : lib/notices.ts exécuté sur une base en mémoire. Les avis restent sur notre serveur : rien ne part ailleurs.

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
const N = await import('../../lib/notices.ts');
const { db } = await import('../../lib/db.ts');

let seq = 0;
const user = () => Number(db.prepare(
  "INSERT INTO users (username, password_hash, recovery_phrase_hash) VALUES (?, 'x', 'y')",
).run(`client-${++seq}`).lastInsertRowid);
const avis = { kind: 'commande-dispo', filmId: null, title: 'Titre', body: 'Texte' };

test('AVIS: créé, listé une fois, vu partout', () => {
  const u = user();
  const n = N.createNotice(u, avis);
  assert.deepEqual(N.listUnseenNotices(u).map((x) => x.id), [n.id]);
  assert.equal(N.markNoticeSeen(u, n.id), true);
  assert.deepEqual(N.listUnseenNotices(u), []);
  assert.equal(N.markNoticeSeen(u, n.id), false);
});

test("AVIS: un compte ne voit ni ne marque ceux d'un autre", () => {
  const a = user();
  const b = user();
  const n = N.createNotice(a, avis);
  assert.deepEqual(N.listUnseenNotices(b), []);
  assert.equal(N.markNoticeSeen(b, n.id), false);
  assert.equal(N.listUnseenNotices(a).length, 1);
});

test('AVIS: plus de 30 jours ne se montrent plus', () => {
  const u = user();
  const n = N.createNotice(u, avis);
  db.prepare("UPDATE notices SET created_at = datetime('now', '-31 days') WHERE id = ?").run(n.id);
  assert.deepEqual(N.listUnseenNotices(u), []);
});

test("AVIS: notify crée l'avis et le rend, sans rien envoyer ailleurs", async () => {
  const u = user();
  const n = await N.notify(u, { kind: 'commande-dispo', filmId: null, title: 'Alien est arrivé', body: 'Il est au catalogue.' });
  assert.equal(n.kind, 'commande-dispo');
  assert.equal(n.title, 'Alien est arrivé');
  assert.deepEqual(N.listUnseenNotices(u).map((x) => x.id), [n.id]);
});
