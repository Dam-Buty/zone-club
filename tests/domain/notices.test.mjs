import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

// Avis de la borne : lib/notices.ts et lib/push.ts exécutés sur une base en mémoire. Aucune clé VAPID : rien ne part.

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

// Lus au chargement des modules : posés / retirés avant l'import, même si le shell du développeur les définit.
process.env.DATABASE_PATH = ':memory:';
delete process.env.VAPID_PUBLIC_KEY;
delete process.env.VAPID_PRIVATE_KEY;
const N = await import('../../lib/notices.ts');
const P = await import('../../lib/push.ts');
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

test("AVIS: notify sans clés VAPID crée l'avis et ne lève rien", async () => {
  const u = user();
  const { notice: n, sent } = await N.notify(u, { kind: 'essai', filmId: null, title: 'Essai', body: 'Ça marche' });
  assert.deepEqual(N.listUnseenNotices(u).map((x) => x.id), [n.id]);
  assert.equal(sent, 0, 'sans clés VAPID, rien ne part');
});

test('PUSH: désabonnement limité au compte', () => {
  const a = user();
  const b = user();
  const s = { endpoint: 'https://push.example/abc', keys: { p256dh: 'p', auth: 'a' } };
  P.savePushSubscription(a, s);
  assert.equal(P.removePushSubscription(b, s.endpoint), false);
  assert.equal(P.getUserPushSubscriptions(a).length, 1);
  assert.equal(P.removePushSubscription(a, s.endpoint), true);
  assert.deepEqual(P.getUserPushSubscriptions(a), []);
});
