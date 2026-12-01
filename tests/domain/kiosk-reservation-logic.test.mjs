import test from 'node:test';
import assert from 'node:assert/strict';
import * as R from '../../src/components/kiosk/kiosk-reservation-logic.ts';
import * as K from '../../src/components/kiosk/kiosk-logic.ts';

// Réserver un film loué depuis la fiche de la borne (spec 2026-11-30-borne-commandes-reservations, § 8 ; plan de la
// livraison 4, tâche 3). Textes copiés mot pour mot de textes.md.

const at = Date.UTC(2026, 10, 27, 20, 40); const tz = 'Europe/Paris';

test('RÉSERVATION: le rang se dit en français — 1er, puis 2e, 3e… 11e', () => {
  assert.equal(R.ordinal(1), '1er');
  assert.equal(R.ordinal(2), '2e');
  assert.equal(R.ordinal(3), '3e');
  assert.equal(R.ordinal(11), '11e');
  assert.equal(R.ordinal(21), '21e');
});

test('RÉSERVATION: les textes, mot pour mot', () => {
  const T = R.RESERVATION_TEXTS;
  assert.equal(T.reserver, 'Réserver');
  assert.equal(T.annuler, 'Annuler ma réservation');
  assert.equal(T.rang(1), 'Vous êtes 1er dans la file');
  assert.equal(T.rang(3), 'Vous êtes 3e dans la file');
  assert.equal(T.pourMoi(at, tz), 'Réservé pour vous jusqu\'au 27\u00A0novembre à\u00A021:40');
  assert.equal(T.ligneAutre(at, tz), 'réservé · jusqu\'au 27\u00A0novembre à\u00A021:40');
  // R3 : sans date — la ligne d'état « Réservé pour vous jusqu'au … » la donne déjà, au-dessus des exemplaires.
  assert.equal(T.ligneMoi, 'réservé pour vous');
  assert.equal(T.okTitre, 'Réservation enregistrée');
  assert.equal(T.okTexte(2), 'Vous êtes 2e dans la file. Quand un exemplaire reviendra, il vous sera gardé 6 heures : la borne vous le dira à votre prochaine visite.');
  assert.equal(T.annulerTitre, 'Annuler la réservation ?');
  assert.equal(T.annulerTexte, 'Vous perdrez votre place dans la file.');
  assert.equal(T.annulerOui, 'Annuler la réservation');
  assert.equal(T.annulerNon, 'Garder');
  assert.equal(T.compteTitre, 'Mes réservations');
  assert.equal(T.compteVide, 'Aucune réservation. Quand toutes les cassettes d\'un film sont louées, « Réserver » vous place dans la file.');
  assert.equal(T.compteTenue(at, tz), 'À louer avant le 27\u00A0novembre à\u00A021:40');
  assert.equal(T.compteAnnuler, 'Annuler');
  assert.equal(T.erreurAction, 'La réservation n\'a pas pu être enregistrée. Réessayez dans un instant.');
  // Le bouton d'action écrit ses libellés dans kiosk-logic (sans boucle d'imports) : les mêmes mots.
  assert.equal(K.actionLabel('reserve', 1, false).text, T.reserver);
  assert.equal(K.actionLabel('reserved', 1, false).text, T.annuler);
});

test('RÉSERVATION: la ligne d\'état de la fiche — le rang en file, l\'échéance d\'une tenue, rien sinon', () => {
  assert.equal(R.reservationStatusLine({ state: 'en-file', rank: 2 }, tz), 'Vous êtes 2e dans la file');
  assert.equal(R.reservationStatusLine({ state: 'tenue', untilMs: at }, tz), 'Réservé pour vous jusqu\'au 27\u00A0novembre à\u00A021:40');
  assert.equal(R.reservationStatusLine(null, tz), null);
  // Échéance illisible : la tenue se dit quand même, sans date inventée.
  assert.equal(R.reservationStatusLine({ state: 'tenue', untilMs: NaN }, tz), 'Réservé pour vous');
});

test('RÉSERVATION: un seul appel à la fois ; le refus du serveur est montré tel quel, une panne dit erreurAction', async () => {
  const lock = { busy: false };
  let release; let calls = 0;
  const first = R.reservationCall(() => { calls++; return new Promise((r) => { release = r; }); }, lock);
  assert.equal(lock.busy, true);
  assert.deepEqual(await R.reservationCall(async () => { calls++; return { rank: 9 }; }, lock), { status: 'busy' }, 'appui suivant ignoré');
  release({ rank: 2 });
  assert.deepEqual(await first, { status: 'ok', value: { rank: 2 } });
  assert.equal(calls, 1);
  assert.equal(lock.busy, false, 'le verrou se relâche');

  const refused = Object.assign(new Error('Vous avez déjà 3 réservations en cours. Annulez-en une pour réserver ce film.'), { status: 400, code: 'limit' });
  assert.deepEqual(await R.reservationCall(async () => { throw refused; }, lock), {
    status: 'error', message: 'Vous avez déjà 3 réservations en cours. Annulez-en une pour réserver ce film.', httpStatus: 400,
  });
  assert.deepEqual(await R.reservationCall(async () => { throw new Error('Connexion au serveur impossible.'); }, lock), {
    status: 'error', message: R.RESERVATION_TEXTS.erreurAction, httpStatus: null,
  }, 'sans réponse du serveur : erreurAction');
  assert.equal(lock.busy, false, 'le verrou se relâche aussi après un échec');
});

test('RÉSERVATION R5: une erreur 5xx dit erreurAction, pas le message générique du serveur', async () => {
  const lock = { busy: false };
  for (const status of [500, 502, 503]) {
    const broken = Object.assign(new Error('Le serveur ne répond pas correctement. Réessayez dans un instant.'), { status });
    assert.deepEqual(await R.reservationCall(async () => { throw broken; }, lock), {
      status: 'error', message: R.RESERVATION_TEXTS.erreurAction, httpStatus: status,
    }, `${status} : erreurAction`);
  }
  // Un refus (4xx) reste montré tel quel, une session expirée (401) garde son statut pour « Se reconnecter ».
  const expired = Object.assign(new Error('Non authentifié'), { status: 401 });
  assert.deepEqual(await R.reservationCall(async () => { throw expired; }, lock), { status: 'error', message: 'Non authentifié', httpStatus: 401 });
});

test('RÉSERVATION: la réservation du serveur devient celle de la fiche — échéance UTC lue en millisecondes', () => {
  assert.deepEqual(R.myReservationFrom({ state: 'en-file', rank: 3 }), { state: 'en-file', rank: 3 });
  assert.deepEqual(R.myReservationFrom({ state: 'tenue', held_until: '2026-11-27 20:40:00' }), { state: 'tenue', untilMs: at });
  assert.equal(R.myReservationFrom(null), null);
  assert.equal(R.myReservationFrom(undefined), null, 'un serveur d\'avant les réservations');
});

// ===== Tâche 4 : « Mes réservations » dans « Mon compte » =====
test('RÉSERVATION: une ligne de « Mon compte » — le rang en file, l\'échéance en orange pour une tenue', () => {
  const base = { filmId: 4, tmdbId: 9, title: 'Alien', posterUrl: null };
  assert.deepEqual(R.reservationRow({ ...base, state: 'en-file', rank: 1, heldUntil: null }), { text: 'Vous êtes 1er dans la file', held: false });
  assert.deepEqual(R.reservationRow({ ...base, state: 'en-file', rank: 3, heldUntil: null }), { text: 'Vous êtes 3e dans la file', held: false });
  // L'échéance du serveur est en UTC (21:40 à Paris = 20:40 UTC en novembre).
  const tenue = R.reservationRow({ ...base, state: 'tenue', rank: null, heldUntil: '2026-11-27 20:40:00' }, tz);
  assert.deepEqual(tenue, { text: 'À louer avant le 27\u00A0novembre à\u00A021:40', held: true });
  // Échéance illisible : la tenue se dit quand même, sans date inventée.
  assert.equal(R.reservationRow({ ...base, state: 'tenue', rank: null, heldUntil: null }, tz).held, true);
  // R6 : son texte exact — un tiret à la place de la date, jamais « Invalid Date ».
  assert.deepEqual(R.reservationRow({ ...base, state: 'tenue', rank: null, heldUntil: null }, tz), { text: 'À louer avant le —', held: true });
  assert.deepEqual(R.reservationRow({ ...base, state: 'tenue', rank: null, heldUntil: 'pas une date' }), { text: 'À louer avant le —', held: true });
  assert.equal(R.RESERVATION_TEXTS.compteTenue(NaN), 'À louer avant le —');
  // Rang absent d'une file : pas de « undefinede ».
  assert.equal(R.reservationRow({ ...base, state: 'en-file', rank: null, heldUntil: null }).text, 'Vous êtes dans la file');
});
