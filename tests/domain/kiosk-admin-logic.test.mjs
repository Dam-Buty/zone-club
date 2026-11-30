import test from 'node:test';
import assert from 'node:assert/strict';
import * as A from '../../src/components/kiosk/kiosk-admin-logic.ts';

// Livraison 2, tâche 6 : la page « Administration » de la borne — onglets, tableau de bord, demandes.

const row = (o = {}) => ({
  id: 1, user_id: 1, tmdb_id: 10, title: 'Film', poster_url: null, status: 'pending', admin_note: null,
  created_at: '2026-11-01 10:00:00', username: 'a', requesters: 1, first_at: '2026-11-01 10:00:00', ...o,
});

test('ADMIN BORNE: les onglets, dans l\'ordre, mot pour mot', () => {
  assert.deepEqual(A.ADMIN_TABS.map((t) => t.label), ['Tableau de bord', 'Demandes', 'Films', 'Ajouter']);
  assert.deepEqual(A.ADMIN_TABS.map((t) => t.id), ['tableau', 'demandes', 'films', 'ajouter']);
});

test('ADMIN BORNE: les textes, mot pour mot', () => {
  assert.equal(A.ADMIN_TEXTS.ligne, 'Administration');
  assert.equal(A.ADMIN_TEXTS.titre, 'Administration');
  assert.equal(A.ADMIN_TEXTS.accepter, 'Accepter');
  assert.equal(A.ADMIN_TEXTS.refuser, 'Refuser');
  assert.equal(A.ADMIN_TEXTS.raison, 'Raison du refus');
  assert.equal(A.ADMIN_TEXTS.confirmer, 'Confirmer le refus');
  assert.equal(A.ADMIN_TEXTS.relancer, 'Relancer le téléchargement');
  assert.equal(A.ADMIN_TEXTS.raisonVide, 'Écrivez la raison : elle est envoyée aux demandeurs.');
  assert.equal(A.ADMIN_TEXTS.accepterEnCours, 'Ajout…');
  assert.equal(A.ADMIN_TEXTS.refuserEnCours, 'Refus…');
});

test('ADMIN BORNE: tableau de bord — Membres, Films disponibles (x / y), Locations en cours, Demandes en attente', () => {
  const stats = { totalUsers: 12, totalFilms: 300, availableFilms: 280, activeRentals: 7, pendingRequests: 3 };
  assert.deepEqual(A.adminStatsRows(stats), [
    { label: 'Membres', value: '12', hot: false },
    { label: 'Films disponibles', value: '280 / 300', hot: false },
    { label: 'Locations en cours', value: '7', hot: false },
    { label: 'Demandes en attente', value: '3', hot: true },
  ]);
  // La pastille ne vaut que pour des demandes en attente, et seulement s'il y en a.
  assert.deepEqual(A.adminStatsRows({ ...stats, pendingRequests: 0 }).map((r) => r.hot), [false, false, false, false]);
});

test('ADMIN BORNE: demandes triées — en attente, puis acceptées, puis les autres ; plus anciennes d\'abord', () => {
  const rows = [
    row({ id: 1, status: 'rejected', first_at: '2026-10-01 10:00:00' }),
    row({ id: 2, status: 'approved', first_at: '2026-11-03 10:00:00' }),
    row({ id: 3, status: 'pending', first_at: '2026-11-05 10:00:00' }),
    row({ id: 4, status: 'added', first_at: '2026-09-01 10:00:00' }),
    row({ id: 5, status: 'pending', first_at: '2026-11-02 10:00:00' }),
    row({ id: 6, status: 'approved', first_at: '2026-11-01 10:00:00' }),
  ];
  const before = rows.map((r) => r.id);
  assert.deepEqual(A.sortAdminRequests(rows).map((r) => r.id), [5, 3, 6, 2, 4, 1]);
  assert.deepEqual(rows.map((r) => r.id), before, 'la liste reçue n\'est pas modifiée');
  // À date égale, l'ordre d'arrivée (id) départage.
  const tie = [row({ id: 9 }), row({ id: 8 })];
  assert.deepEqual(A.sortAdminRequests(tie).map((r) => r.id), [8, 9]);
});

test('ADMIN BORNE: statut lisible, raison du refus, boutons seulement pour en attente et acceptée', () => {
  assert.deepEqual(A.adminRequestStatus(row({ status: 'pending' })), { label: 'En attente', reason: null, decide: true });
  assert.deepEqual(A.adminRequestStatus(row({ status: 'approved' })), { label: 'Acceptée', reason: null, decide: true });
  assert.deepEqual(A.adminRequestStatus(row({ status: 'added' })), { label: 'Ajoutée au catalogue', reason: null, decide: false });
  assert.deepEqual(A.adminRequestStatus(row({ status: 'rejected', admin_note: 'Pas de VF' })), { label: 'Refusée', reason: 'Pas de VF', decide: false });
  assert.deepEqual(A.adminRequestStatus(row({ status: 'rejected', admin_note: null })), { label: 'Refusée', reason: null, decide: false });
});

test('ADMIN BORNE: nombre de demandeurs et date de la première demande', () => {
  assert.equal(A.requestersLabel(1), '1 demandeur');
  assert.equal(A.requestersLabel(3), '3 demandeurs');
  // SQLite écrit l'heure UTC sans fuseau : 23 h 30 UTC le 30 est déjà le 1er décembre à Paris.
  assert.equal(A.firstRequestLabel('2026-11-30 23:30:00', 'Europe/Paris'), 'Première demande le 1 décembre');
  assert.equal(A.firstRequestLabel('2026-11-30 10:00:00', 'Europe/Paris'), 'Première demande le 30 novembre');
  assert.equal(A.firstRequestLabel('pas une date'), null, 'date illisible : la ligne ne s\'affiche pas');
});

test('ADMIN BORNE: accepter — téléchargement lancé, ou parti en échec avec la relance', () => {
  assert.deepEqual(A.acceptOutcome({ filmId: 4, downloadError: null }), { text: 'Ajouté au catalogue, téléchargement lancé.', ok: true, retryFilmId: null });
  // Téléchargement pas parti : un échec (orange, role="alert"), avec la relance.
  assert.deepEqual(A.acceptOutcome({ filmId: 4, downloadError: 'Radarr injoignable' }), {
    text: 'Ajouté au catalogue, mais le téléchargement n\'est pas parti : Radarr injoignable',
    ok: false,
    retryFilmId: 4,
  });
});

test('ADMIN BORNE: une décision réussie met la carte à jour sur place, sans attendre la relecture', () => {
  const rows = [row({ id: 1 }), row({ id: 2, status: 'approved' })];
  const added = A.applyDecision(rows, 1, { status: 'added' });
  assert.equal(added[0].status, 'added');
  assert.equal(A.adminRequestStatus(added[0]).decide, false, 'Accepter / Refuser disparaissent');
  assert.equal(added[1], rows[1], 'les autres cartes ne bougent pas');
  assert.equal(rows[0].status, 'pending', 'la liste reçue n\'est pas modifiée');
  const refused = A.applyDecision(rows, 2, { status: 'rejected', admin_note: 'Pas de VF' });
  assert.deepEqual(A.adminRequestStatus(refused[1]), { label: 'Refusée', reason: 'Pas de VF', decide: false });
  assert.deepEqual(A.applyDecision(rows, 9, { status: 'added' }), rows, 'carte inconnue : rien ne change');
});

test('ADMIN BORNE: refuser — raison obligatoire, 300 caractères au plus, compteur', () => {
  assert.equal(A.REJECT_REASON_MAX, 300);
  assert.equal(A.rejectReasonError(''), 'Écrivez la raison : elle est envoyée aux demandeurs.');
  assert.equal(A.rejectReasonError('   \n '), 'Écrivez la raison : elle est envoyée aux demandeurs.', 'des espaces ne sont pas une raison');
  assert.equal(A.rejectReasonError('Pas de version française'), null);
  assert.equal(A.clampReason('x'.repeat(310)).length, 300, 'un collage trop long est coupé');
  assert.equal(A.reasonCounter('abc'), '3 / 300');
  assert.equal(A.rejectOutcome(0), 'Refusé. 0 demandeur prévenu dans la borne.');
  assert.equal(A.rejectOutcome(1), 'Refusé. 1 demandeur prévenu dans la borne.');
  assert.equal(A.rejectOutcome(2), 'Refusé. 2 demandeurs prévenus dans la borne.');
});

test('ADMIN BORNE: un refus du serveur se dit ; déjà traitée ou inconnue → la liste se relit ; droits perdus → le compte se relit', () => {
  const err = (status, message, code) => Object.assign(new Error(message), { status, code });
  assert.deepEqual(A.adminFailure(err(409, 'Cette demande a déjà été traitée.', 'not-pending')), { text: 'Cette demande a déjà été traitée.', reload: true, recheck: false });
  assert.deepEqual(A.adminFailure(err(404, 'Demande non trouvée', 'not-found')), { text: 'Demande non trouvée', reload: true, recheck: false });
  assert.deepEqual(A.adminFailure(err(502, "TMDB ne répond pas : le film n'a pas été ajouté. Réessayez.")), {
    text: "TMDB ne répond pas : le film n'a pas été ajouté. Réessayez.", reload: false, recheck: false,
  });
  assert.deepEqual(A.adminFailure(err(403, 'Non autorisé')), { text: 'Non autorisé', reload: false, recheck: true });
  assert.deepEqual(A.adminFailure(new Error('Connexion au serveur impossible. Vérifiez votre connexion, puis réessayez.')), {
    text: 'Connexion au serveur impossible. Vérifiez votre connexion, puis réessayez.', reload: false, recheck: false,
  });
  assert.deepEqual(A.adminFailure(undefined), { text: A.ADMIN_TEXTS.echec, reload: false, recheck: false });
});
