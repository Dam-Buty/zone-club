import test from 'node:test';
import assert from 'node:assert/strict';

// Les règles pures des parties du Hess Quizz : barème et parties encore jouables dans la semaine.
const R = await import('../../lib/quiz-rules.ts');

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
