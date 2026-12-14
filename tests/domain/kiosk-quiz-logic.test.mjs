// Le Hess Quizz dans la borne : textes, astuces, lignes, compte à rebours (logique pure).
import test from 'node:test';
import assert from 'node:assert/strict';
import * as L from '../../src/components/kiosk/kiosk-quiz-logic.ts';

test('TEXTES: le nom et la phrase de Michel, mot pour mot', () => {
  assert.equal(L.QUIZ_NAME, 'Le Hess Quizz');
  assert.equal(L.STARTER_TEXT, "T'as cramé tous tes crédits sans regarder un seul film jusqu'au bout ? Tiens, j'te file 2 crédits, va louer ton film. Tu me fais de la peine.");
  assert.equal(L.STARTER_SIGNATURE, '— Michel'); assert.equal(L.STARTER_BUTTON, 'Merci Michel (+2 crédits)');
});
test('ASTUCES: seulement ce qui rapporte tout de suite, dans l\'ordre', () => {
  const now = Date.UTC(2026, 11, 12, 13, 0);                       // 14 h à Paris
  const tips = L.creditTips({ nowMs: now, timeZone: 'Europe/Paris', reviewableFilmIds: [3],
    titleOf: (id) => ({ 1: 'Alien', 2: 'Heat', 3: 'Ran' })[id] ?? null,
    rentals: [
      { filmId: 1, rentedAt: now - 10 * 3_600_000, watchProgress: 85, rewindClaimed: false },  // rembobinable, hors délai
      { filmId: 2, rentedAt: now - 3_600_000 + 40 * 60_000, watchProgress: 10, rewindClaimed: false }, // dans les 8 h
      { filmId: 4, rentedAt: now, watchProgress: 90, rewindClaimed: false },                     // titre inconnu
    ] });
  assert.deepEqual(tips.map((t) => t.text), ['Rembobiner « Alien »', 'Rendre « Heat » avant 21 h 40', 'Écrire votre critique de « Ran »']);
});
test('ASTUCES: l\'heure s\'écrit sans zéro devant (« 9 h 05 », pas « 09 h 05 »)', () => {
  const rendre = (rentedAt, nowMs) => L.creditTips({ nowMs, timeZone: 'Europe/Paris', reviewableFilmIds: [], titleOf: () => 'Heat',
    rentals: [{ filmId: 2, rentedAt, watchProgress: 10, rewindClaimed: false }] })[0].text;
  // Louée à 1 h 05 (Paris, heure d'hiver) : à rendre avant 9 h 05 ; louée à 17 h 30 : avant 1 h 30 le lendemain.
  assert.equal(rendre(Date.UTC(2026, 11, 12, 0, 5), Date.UTC(2026, 11, 12, 2, 0)), 'Rendre « Heat » avant 9 h 05');
  assert.equal(rendre(Date.UTC(2026, 11, 12, 16, 30), Date.UTC(2026, 11, 12, 18, 0)), 'Rendre « Heat » avant 1 h 30');
});
const N = ' ';
const base = { gamesLeftThisWeek: 2, expired: null, finished: null };
const fresh = { kind: 'quiz', game: null, open: null, ...base };
const running = { kind: 'quiz', game: { id: 1, asked: 2, correct: 1, of: 4 }, open: null, ...base };
const ferme = (reason, gamesLeftThisWeek = 2) => ({ kind: 'ferme', reason, ...base, gamesLeftThisWeek });

test('QUIZ: les petits textes d\'une partie', () => {
  assert.equal(L.QUIZ_TEXTS.reprendre, 'Reprendre');
  assert.equal(L.gamesLeftText(1), 'encore 1 partie cette semaine');
  assert.equal(L.gamesLeftText(2), 'encore 2 parties cette semaine');
  assert.equal(L.progressText(3, 4), 'question 3 sur 4');
  assert.equal(L.questionsLeftText, undefined);
});
test('QUIZ: la ligne du panneau selon l\'état du serveur', () => {
  const hint = { credits: 0, cost: null };
  assert.deepEqual(L.helpQuizLine(fresh, hint),
    { kind: 'quiz', title: `Le Hess Quizz${N}: jusqu'à 3 crédits en 4 questions`, detail: 'encore 2 parties cette semaine', button: 'Jouer' });
  assert.deepEqual(L.helpQuizLine(running, hint),
    { kind: 'quiz', title: 'Le Hess Quizz', detail: `partie en cours${N}: question 3 sur 4`, button: 'Reprendre' });
  const open = { id: 9, kind: 'annee', intro: null, prompt: 'p', choices: [], secondsLeft: 10, hasImage: false, position: 2, of: 4 };
  assert.equal(L.helpQuizLine({ ...running, open }, hint).detail, `partie en cours${N}: question 2 sur 4`);
  assert.deepEqual(L.helpQuizLine({ kind: 'coup-de-pouce', amount: 2, ...base }, hint), { kind: 'coup-de-pouce' });
  assert.deepEqual(L.helpQuizLine(ferme('jour', 1), hint), { kind: 'info', text: "Vous avez joué aujourd'hui. Revenez demain." });
  assert.deepEqual(L.helpQuizLine(ferme('jour', 0), hint), { kind: 'info', text: "Vous avez joué aujourd'hui. Revenez lundi." });
  assert.deepEqual(L.helpQuizLine(ferme('semaine', 0), hint), { kind: 'info', text: 'Vos 3 parties de la semaine sont jouées. Revenez lundi.' });
  assert.deepEqual(L.helpQuizLine(ferme('plafond'), hint), { kind: 'info', text: 'Vous avez reçu vos 3 crédits offerts du jour. Revenez demain.' });
  assert.deepEqual(L.helpQuizLine(ferme('aucun-film'), hint), { kind: 'info', text: "Regardez un film jusqu'au bout pour jouer au Hess Quizz." });
  assert.deepEqual(L.helpQuizLine(ferme('credits'), { credits: 1, cost: 2 }), { kind: 'info', text: 'Un film à 1 crédit reste possible.' });
  assert.deepEqual(L.helpQuizLine(ferme('credits'), { credits: 1, cost: 1 }), { kind: 'aucun' });
  assert.deepEqual(L.helpQuizLine(ferme('credits'), { credits: 1, cost: null }), { kind: 'aucun' });
  assert.deepEqual(L.helpQuizLine(null, hint), { kind: 'aucun' });
});
test('COMPTE: la ligne de « Mon compte »', () => {
  assert.equal(L.accountQuizLine(fresh, 1), null);
  assert.deepEqual(L.accountQuizLine(fresh, 0),
    { label: 'Le Hess Quizz', detail: 'encore 2 parties cette semaine', button: { label: 'Jouer', start: 'quiz' } });
  // Une partie en cours se reprend quel que soit le solde.
  assert.deepEqual(L.accountQuizLine(running, 2),
    { label: 'Le Hess Quizz', detail: `partie en cours${N}: question 3 sur 4`, button: { label: 'Reprendre', start: 'quiz' } });
  assert.deepEqual(L.accountQuizLine({ kind: 'coup-de-pouce', amount: 2, ...base }, 0),
    { label: 'Un cadeau de Michel', detail: null, button: { label: 'Voir', start: 'panneau' } });
  assert.deepEqual(L.accountQuizLine(ferme('jour', 1), 0), { label: 'Le Hess Quizz', detail: "vous avez joué aujourd'hui, revenez demain", button: null });
  assert.deepEqual(L.accountQuizLine(ferme('jour', 0), 0), { label: 'Le Hess Quizz', detail: "vous avez joué aujourd'hui, revenez lundi", button: null });
  assert.deepEqual(L.accountQuizLine(ferme('semaine', 0), 0), { label: 'Le Hess Quizz', detail: 'vos 3 parties de la semaine sont jouées, revenez lundi', button: null });
  assert.deepEqual(L.accountQuizLine(ferme('plafond'), 0), { label: 'Le Hess Quizz', detail: 'vos 3 crédits offerts du jour sont reçus, revenez demain', button: null });
  assert.equal(L.accountQuizLine(ferme('aucun-film'), 0), null);
  assert.equal(L.accountQuizLine(ferme('credits'), 0), null);
  assert.equal(L.accountQuizLine(null, 0), null);
});
test('RÉPONSE: les phrases après une réponse', () => {
  assert.equal(L.answerLine({ outcome: 'juste', answer: 'Leonardo DiCaprio' }), `Bonne réponse${N}!`);
  assert.equal(L.answerLine({ outcome: 'faux', answer: 'Leonardo DiCaprio' }), `Raté${N}: c'était Leonardo DiCaprio.`);
  assert.equal(L.answerLine({ outcome: 'temps', answer: 'Leonardo DiCaprio' }), `Temps écoulé${N}: c'était Leonardo DiCaprio.`);
});
test('PARTIE: le résultat selon le barème et le plafond', () => {
  const g = (correct, reward, credited) => L.gameResultLine({ correct, of: 4, reward, credited });
  assert.equal(g(4, 3, 3), `4 sur 4${N}! +3 crédits`);
  assert.equal(g(3, 2, 2), `3 sur 4${N}: +2 crédits`);
  assert.equal(g(2, 1, 1), `2 sur 4${N}: +1 crédit`);
  assert.equal(g(1, 1, 1), `1 sur 4${N}: allez, 1 crédit pour la charité.`);
  assert.equal(g(0, 0, 0), `0 sur 4${N}: pas de crédit cette fois.`);
  assert.equal(g(4, 3, 1), `4 sur 4${N}: +1 crédit. Vos 3 crédits offerts du jour sont atteints.`);
  assert.equal(g(4, 3, 2), `4 sur 4${N}: +2 crédits. Vos 3 crédits offerts du jour sont atteints.`);
  assert.equal(g(3, 2, 0), '3 sur 4. Vos 3 crédits offerts du jour sont déjà atteints.');
});
test('PARTIE: la prochaine, la question et la partie précédentes', () => {
  assert.equal(L.nextGameText(0), 'Prochaine partie lundi.');
  assert.equal(L.nextGameText(1), 'Prochaine partie demain · encore 1 partie cette semaine.');
  assert.deepEqual(L.expiredLine({ intro: 'Vous avez regardé « Heat ».', prompt: `En quelle année est-il sorti${N}?`, answer: '1995' }), {
    question: `Question précédente${N}: Vous avez regardé « Heat ». En quelle année est-il sorti${N}?`,
    result: `Temps écoulé${N}: c'était 1995.`,
  });
  assert.deepEqual(L.expiredLine({ intro: null, prompt: `Qui joue Neo${N}?`, answer: 'Keanu Reeves' }), {
    question: `Question précédente${N}: Qui joue Neo${N}?`,
    result: `Temps écoulé${N}: c'était Keanu Reeves.`,
  });
  assert.equal(L.finishedLine({ correct: 0, of: 4, reward: 0, credited: 0 }), `Partie précédente${N}: 0 sur 4, pas de crédit.`);
  assert.equal(L.finishedLine({ correct: 3, of: 4, reward: 2, credited: 2 }), `Partie précédente${N}: 3 sur 4, +2 crédits.`);
  assert.equal(L.finishedLine({ correct: 2, of: 4, reward: 1, credited: 1 }), `Partie précédente${N}: 2 sur 4, +1 crédit.`);
});
test('COMPTE À REBOURS et suites', () => {
  assert.equal(L.secondsShown(10_000, 0), 10); assert.equal(L.secondsShown(10_000, 9_001), 1); assert.equal(L.secondsShown(10_000, 12_000), 0);
  const fiche = { from: 'fiche', filmTitle: 'Heat', cost: 1, resume: () => {} };
  assert.deepEqual(L.afterAnswerActions({ done: true, credits: 1, request: fiche }), ['louer', 'fermer']);
  assert.deepEqual(L.afterAnswerActions({ done: true, credits: 0, request: fiche }), ['fermer']);
  assert.deepEqual(L.afterAnswerActions({ done: false, credits: 5, request: fiche }), ['suivante', 'fermer']);
  assert.deepEqual(L.afterAnswerActions({ done: true, credits: 1, request: { from: 'compte', start: 'quiz' } }), ['fermer']);
});
test('PANNE: la réponse automatique qui échoue n\'accuse pas le visiteur de n\'avoir rien touché', () => {
  assert.equal(L.quizFailureText({ failed: false, lostChoice: false }), null);
  assert.equal(L.quizFailureText({ failed: true, lostChoice: true }), L.QUIZ_TEXTS.reponsePerdue);
  // Le « temps écoulé » envoyé de lui-même à l'échéance, ou toute autre panne : le quiz ne répond pas.
  assert.equal(L.quizFailureText({ failed: true, lostChoice: false }), L.QUIZ_TEXTS.panne);
});
