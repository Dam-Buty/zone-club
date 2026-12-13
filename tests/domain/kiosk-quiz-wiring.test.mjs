// Le Hess Quizz dans la borne : câblage du crochet et des deux écrans (lecture du source).
// Spec docs/superpowers/specs/2026-12-11-borne-quiz-credits-design.md, §§ 5.2, 7.4, 7.6 et 8.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readText } from '../helpers/repo.mjs';

const NEW = ['useHessQuiz.ts', 'KioskCreditHelp.tsx', 'KioskQuiz.tsx'].map((f) => `src/components/kiosk/${f}`);

test('QUIZ BORNE: aucun bouton éteint', () => {
  for (const p of NEW) assert.doesNotMatch(readText(p), /\bdisabled\b/);
});

test('QUIZ BORNE: l\'état se vide au changement de compte', () => {
  assert.match(readText(NEW[0]), /authUser\?\.id/);
});

test('QUIZ BORNE: le compte à rebours part des secondes envoyées', () => {
  const src = readText(NEW[0]);
  assert.match(src, /secondsLeft\s*\*\s*1000/);
  assert.doesNotMatch(src, /deadline_ms/);
});

test('QUIZ BORNE: les textes viennent de la logique testée', () => {
  for (const name of ['QUIZ_NAME', 'STARTER_TEXT', 'answerLine', 'helpQuizLine', 'creditTips'])
    assert.ok(NEW.some((p) => readText(p).includes(name)), name);
});

test('QUIZ BORNE: le solde suit le serveur sans toucher au store', () => {
  assert.match(readText(NEW[0]), /newBalance/);
});
