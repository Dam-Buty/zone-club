// Le Hess Quizz : les quatre routes de la borne et le groupe `quiz` du client.
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';

import { readText } from '../helpers/repo.mjs';
import { quiz } from '../../src/api/index.ts';

const root = path.resolve(import.meta.dirname, '../..');
const read = (p) => readText(path.join(root, p));

const ROUTES = [
  'app/api/me/quiz/route.ts',
  'app/api/me/quiz/[id]/answer/route.ts',
  'app/api/me/quiz/[id]/image/route.ts',
  'app/api/me/quiz/coup-de-pouce/route.ts',
];

const withFetch = async (fake, run) => {
  const real = globalThis.fetch;
  globalThis.fetch = fake;
  try { return await run(); } finally { globalThis.fetch = real; }
};

test('ROUTES QUIZ: chaque route vérifie la session', () => {
  for (const p of ROUTES) {
    const src = read(p);
    assert.match(src, /getUserFromSession\(/, `${p} : session non lue`);
    assert.match(src, /status:\s*401/, `${p} : pas de 401`);
  }
});

test('ROUTES QUIZ: les erreurs du quiz ont leur statut', () => {
  for (const p of ROUTES) assert.match(read(p), /instanceof QuizError/, `${p} : QuizError non traitée`);
  const src = read('lib/quiz-http.ts'); // le tableau commun des statuts, utilisé par les quatre routes
  assert.match(src, /'not-found'.*404/s);
  assert.match(src, /409/);
  assert.match(src, /400/);
});

test('ROUTES QUIZ: état et image jamais en cache', () => {
  assert.match(read('app/api/me/quiz/route.ts'), /no-store/);
  assert.match(read('app/api/me/quiz/[id]/image/route.ts'), /no-store/);
});

test("ROUTES QUIZ: l'image passe par cropDetail tant que la question est ouverte", () => {
  const src = read('app/api/me/quiz/[id]/image/route.ts');
  assert.match(src, /cropDetail\(/);
  assert.match(src, /revealImage\(/);
  assert.match(src, /questionImageSource\(/);
  assert.doesNotMatch(src, /imagePath\s*[,}]\s*\)?\s*$/m, "le chemin ne doit pas sortir dans la réponse");
});

test('CLIENT QUIZ: la réponse part en POST avec le choix', async () => {
  let vu = null;
  await withFetch(async (url, init) => {
    vu = { url, init };
    return new Response(JSON.stringify({ outcome: 'juste' }), { status: 200 });
  }, () => quiz.answer(7, 2));
  assert.equal(vu.url, '/api/me/quiz/7/answer');
  assert.equal(vu.init.method, 'POST');
  assert.deepEqual(JSON.parse(vu.init.body), { choice: 2 });
});

test("CLIENT QUIZ: adresse de l'image", () => {
  assert.equal(quiz.imageUrl(7, false), '/api/me/quiz/7/image');
  assert.equal(quiz.imageUrl(7, true), '/api/me/quiz/7/image?revele=1');
});
