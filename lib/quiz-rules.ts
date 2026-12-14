// Les règles pures des parties du Hess Quizz : le barème et les parties encore jouables dans la semaine.
//
// Module sans import : chargé tel quel par Node dans les tests, ré-exporté par lib/quiz.ts.

/** Une partie = 4 questions. */
export const QUIZ_GAME_QUESTIONS = 4;
/** Au plus 3 parties par semaine de Paris (lundi 0 h au dimanche minuit). */
export const QUIZ_WEEKLY_GAMES = 3;

/** Les crédits d'une partie d'après ses bonnes réponses : 4 → 3, 3 → 2, 2 → 1, 1 → 1 (pour la charité), 0 → 0. */
export function gameReward(correct: number): number {
  if (correct >= 4) return 3;
  if (correct === 3) return 2;
  if (correct >= 1) return 1;
  return 0;
}

/**
 * Les parties encore jouables cette semaine, à raison d'une par jour : le reste du quota hebdomadaire, borné par le
 * nombre de jours qui restent (`weekday` 1 = lundi à 7 = dimanche, aujourd'hui compris sauf si on a déjà joué).
 */
export function playableGamesLeft(i: { startedThisWeek: number; playedToday: boolean; weekday: number }): number {
  return Math.max(0, Math.min(QUIZ_WEEKLY_GAMES - i.startedThisWeek, 8 - i.weekday - (i.playedToday ? 1 : 0)));
}
