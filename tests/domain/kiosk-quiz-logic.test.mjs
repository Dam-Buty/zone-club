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
test('QUIZ: la ligne du panneau selon l\'état du serveur', () => {
  assert.deepEqual(L.helpQuizLine({ kind: 'quiz', questionsLeft: 3, open: null, expired: null }),
    { kind: 'quiz', title: 'Le Hess Quizz : +1 crédit par bonne réponse', detail: 'encore 3 questions aujourd\'hui' });
  assert.deepEqual(L.helpQuizLine({ kind: 'coup-de-pouce', amount: 2, expired: null }), { kind: 'coup-de-pouce' });
  assert.deepEqual(L.helpQuizLine({ kind: 'ferme', reason: 'plafond', expired: null }), { kind: 'info', text: 'Vous avez gagné vos 2 crédits du jour. Revenez demain.' });
  assert.deepEqual(L.helpQuizLine({ kind: 'ferme', reason: 'questions', expired: null }), { kind: 'info', text: 'Plus de question aujourd\'hui. Revenez demain.' });
  // Le panneau ne reste jamais sans piste : ce qui reste possible quand le quiz n'est pas ouvert.
  assert.deepEqual(L.helpQuizLine({ kind: 'ferme', reason: 'aucun-film', expired: null }),
    { kind: 'info', text: 'Regardez un film jusqu\'au bout pour jouer au Hess Quizz.' });
  assert.deepEqual(L.helpQuizLine({ kind: 'ferme', reason: 'credits', expired: null }), { kind: 'info', text: 'Un film à 1 crédit reste possible.' });
  assert.deepEqual(L.helpQuizLine(null), { kind: 'aucun' });
});
test('COMPTE: la ligne de « Mon compte », seulement à zéro', () => {
  assert.equal(L.accountQuizLine({ kind: 'quiz', questionsLeft: 2, open: null, expired: null }, 1), null);
  assert.deepEqual(L.accountQuizLine({ kind: 'quiz', questionsLeft: 2, open: null, expired: null }, 0),
    { label: 'Le Hess Quizz', detail: 'encore 2 questions aujourd\'hui', button: { label: 'Jouer', start: 'quiz' } });
  assert.deepEqual(L.accountQuizLine({ kind: 'coup-de-pouce', amount: 2, expired: null }, 0),
    { label: 'Un cadeau de Michel', detail: null, button: { label: 'Voir', start: 'panneau' } });
  assert.deepEqual(L.accountQuizLine({ kind: 'ferme', reason: 'plafond', expired: null }, 0),
    { label: 'Le Hess Quizz', detail: 'vos 2 crédits du jour sont gagnés, revenez demain', button: null });
  assert.equal(L.accountQuizLine({ kind: 'ferme', reason: 'aucun-film', expired: null }, 0), null);
});
test('RÉPONSE: les phrases après une réponse', () => {
  assert.equal(L.answerLine({ outcome: 'juste', answer: 'Leonardo DiCaprio', credited: 1 }), 'Bonne réponse ! +1 crédit');
  assert.equal(L.answerLine({ outcome: 'juste', answer: 'Leonardo DiCaprio', credited: 0 }), 'Bonne réponse ! Vos 2 crédits du jour sont déjà gagnés.');
  assert.equal(L.answerLine({ outcome: 'faux', answer: 'Leonardo DiCaprio', credited: 0 }), 'Raté : c\'était Leonardo DiCaprio.');
  assert.equal(L.answerLine({ outcome: 'temps', answer: 'Leonardo DiCaprio', credited: 0 }), 'Temps écoulé : c\'était Leonardo DiCaprio.');
  // La question laissée en plan est rappelée au-dessus de son résultat : « c'était 1995 » seul ne dit pas de quoi.
  assert.deepEqual(L.expiredLine({ prompt: 'En quelle année est sorti « Heat »\u00a0?', answer: '1995' }), {
    question: 'Question précédente\u00a0: En quelle année est sorti « Heat »\u00a0?',
    result: 'Temps écoulé\u00a0: c\'était 1995.',
  });
});
test('COMPTE À REBOURS et suites', () => {
  assert.equal(L.secondsShown(10_000, 0), 10); assert.equal(L.secondsShown(10_000, 9_001), 1); assert.equal(L.secondsShown(10_000, 12_000), 0);
  const fiche = { from: 'fiche', filmTitle: 'Heat', cost: 1, resume: () => {} };
  assert.deepEqual(L.afterAnswerActions({ next: { kind: 'ferme', reason: 'credits', expired: null }, credits: 1, request: fiche }), ['louer', 'fermer']);
  assert.deepEqual(L.afterAnswerActions({ next: { kind: 'quiz', questionsLeft: 2, open: null, expired: null }, credits: 0, request: fiche }), ['suivante', 'fermer']);
  assert.deepEqual(L.afterAnswerActions({ next: { kind: 'ferme', reason: 'credits', expired: null }, credits: 1, request: { from: 'compte', start: 'quiz' } }), ['fermer']);
});
test('COMPTE: plus de question aujourd\'hui à zéro crédit', () => {
  assert.deepEqual(L.accountQuizLine({ kind: 'ferme', reason: 'questions', expired: null }, 0),
    { label: 'Le Hess Quizz', detail: "plus de question aujourd'hui, revenez demain", button: null });
});
test('PANNE: la réponse automatique qui échoue n\'accuse pas le visiteur de n\'avoir rien touché', () => {
  assert.equal(L.quizFailureText({ failed: false, lostChoice: false }), null);
  assert.equal(L.quizFailureText({ failed: true, lostChoice: true }), L.QUIZ_TEXTS.reponsePerdue);
  // Le « temps écoulé » envoyé de lui-même à l'échéance, ou toute autre panne : le quiz ne répond pas.
  assert.equal(L.quizFailureText({ failed: true, lostChoice: false }), L.QUIZ_TEXTS.panne);
});
