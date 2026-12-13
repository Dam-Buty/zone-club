import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { readText } from '../helpers/repo.mjs';

// Les crédits de Michel passent par le registre des cadeaux (plafond commun avec le quiz), sur une base en mémoire.

// Node charge les .ts de lib/ tels quels, mais pas leurs imports relatifs sans extension : ce crochet essaie `.ts`
// puis `/index.ts`.
// `lib/radarr.ts` (tiré par lib/films.ts) utilise des propriétés de paramètre que Node ne sait pas décaper, et Michel
// n'en a pas besoin : il est remplacé par un module vide.
const RADARR_VIDE = 'data:text/javascript,export const addMovie = () => { throw new Error("radarr absent du test"); };';
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (/(^|\/)radarr$/.test(specifier)) return { url: RADARR_VIDE, shortCircuit: true };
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
const { createChatTools } = await import('../../lib/chat-tools.ts');

let seq = 0;
const user = (credits) => Number(db.prepare(
  "INSERT INTO users (username, password_hash, recovery_phrase_hash, credits) VALUES (?, 'x', 'y', ?)",
).run(`client-${++seq}`, credits).lastInsertRowid);
const run = (u, amount) => createChatTools(u).add_credits.execute({ amount, reason: 'anecdote' }, { toolCallId: 't', messages: [] });

test('MICHEL: il donne au plus ce qui reste du plafond du jour', async () => {
  const u = user(0);
  assert.deepEqual(await run(u, 3), { action: 'credits', amount: 2, newBalance: 2, reason: 'anecdote' });
  assert.deepEqual(await run(u, 1), { action: 'credits', amount: 0, newBalance: 2, reason: 'anecdote', refused: true });
});

test('MICHEL: le quiz et Michel partagent le plafond', async () => {
  const u = user(0);
  G.grantGift(u, 'quiz', 1, Date.now());
  assert.equal((await run(u, 3)).amount, 1);
});

test('MICHEL: son contexte annonce le plafond', () => {
  assert.match(readText('lib/chat.ts'), /2 credits par jour au plus, quiz de la borne compris/);
  assert.match(readText('lib/chat.ts'), /J'ai deja ete genereux aujourd'hui, reviens demain\./);
});
