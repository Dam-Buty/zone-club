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

test('ADMIN BORNE: accepter — téléchargement lancé, rien à lancer, ou parti en échec avec la relance', () => {
  assert.deepEqual(A.acceptOutcome({ filmId: 4, downloadError: null, downloadStarted: true }), { text: 'Ajouté au catalogue, téléchargement lancé.', ok: true, retryFilmId: null });
  // Rien de lancé (film déjà en préparation ou prêt) : l'écran ne parle pas d'un téléchargement.
  assert.equal(A.ADMIN_TEXTS.accepteDejaPrepare, 'Ajouté au catalogue : le film était déjà en préparation ou prêt.');
  assert.deepEqual(A.acceptOutcome({ filmId: 4, downloadError: null, downloadStarted: false }), {
    text: 'Ajouté au catalogue : le film était déjà en préparation ou prêt.',
    ok: true,
    retryFilmId: null,
  });
  // Téléchargement pas parti : un échec (orange, role="alert"), avec la relance.
  assert.deepEqual(A.acceptOutcome({ filmId: 4, downloadError: 'Radarr injoignable', downloadStarted: false }), {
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

// ===== Tâche 7 : l'onglet « Films » =====

const film = (o = {}) => ({
  id: 1, tmdb_id: 10, title: 'Film', synopsis: null, release_year: 1990, poster_url: null, backdrop_url: null,
  genres: [], runtime: 100, aisle: 'action', is_nouveaute: false, is_available: true, radarr_id: null, ...o,
});
const ts = (o = {}) => ({
  id: 1, title: 'Film', transcode_status: null, transcode_progress: 0, transcode_error: null, radarr_vo_id: null,
  radarr_vf_id: null, radarr_id: 5, file_path_vo_transcoded: null, file_path_vf_transcoded: null, is_available: false, ...o,
});

test('ADMIN FILMS: état de préparation — chaque statut en toutes lettres, mot pour mot', () => {
  assert.equal(A.preparationLabel(undefined), 'Pas encore demandé', 'absent de /api/admin/films/status : jamais téléchargé');
  assert.equal(A.preparationLabel(ts({ transcode_status: 'done', transcode_progress: 100 })), 'Prêt');
  assert.equal(A.preparationLabel(ts({ transcode_status: 'pending', transcode_progress: 0 })), 'En attente du téléchargement');
  assert.equal(A.preparationLabel(ts({ transcode_status: null })), 'En attente du téléchargement', 'demandé, le relevé n\'est pas encore passé');
  assert.equal(A.preparationLabel(ts({ transcode_status: 'pending', transcode_progress: 42.6 })), 'Conversion : 43 %');
  assert.equal(A.preparationLabel(ts({ transcode_status: 'transcoding_remote', transcode_progress: 57 })), 'Conversion : 57 %');
  assert.equal(A.preparationLabel(ts({ transcode_status: 'probing', transcode_progress: 0 })), 'Conversion : 0 %', 'la conversion a commencé');
  assert.equal(A.preparationLabel(ts({ transcode_status: 'muxing', transcode_progress: 90 })), 'Conversion : 90 %');
  assert.equal(A.preparationLabel(ts({ transcode_status: 'error', transcode_error: 'ffmpeg a échoué' })), 'Erreur : ffmpeg a échoué');
  assert.equal(A.preparationLabel(ts({ transcode_status: 'qc_failed', transcode_error: '3 releases refusées, dernière: pas de VF' })),
    'Version refusée : 3 releases refusées, dernière: pas de VF');
  assert.equal(A.preparationLabel(ts({ transcode_status: 'rejected_release', transcode_error: 'manque: sous-titres FR' })), 'Version refusée : manque: sous-titres FR');
  // Sans message, la ligne reste lisible.
  assert.equal(A.preparationLabel(ts({ transcode_status: 'error', transcode_error: null })), 'Erreur : sans détail');
  assert.equal(A.preparationLabel(ts({ transcode_status: 'qc_failed', transcode_error: '  ' })), 'Version refusée : sans détail');
});

test('ADMIN FILMS: le genre d\'état — en préparation, en erreur, prêt, pas demandé', () => {
  assert.equal(A.preparationKind(undefined), 'absent');
  assert.equal(A.preparationKind(ts({ transcode_status: 'done' })), 'pret');
  assert.equal(A.preparationKind(ts({ transcode_status: 'pending' })), 'attente');
  assert.equal(A.preparationKind(ts({ transcode_status: null })), 'attente');
  assert.equal(A.preparationKind(ts({ transcode_status: 'subtitles', transcode_progress: 80 })), 'conversion');
  assert.equal(A.preparationKind(ts({ transcode_status: 'error' })), 'erreur');
  assert.equal(A.preparationKind(ts({ transcode_status: 'qc_failed' })), 'refusee');
  assert.equal(A.preparationKind(ts({ transcode_status: 'rejected_release' })), 'refusee');
});

test('ADMIN FILMS: les filtres et les rayons, mot pour mot', () => {
  assert.deepEqual(A.ADMIN_FILM_FILTERS.map((f) => f.label), ['Tous', 'Visibles', 'Invisibles', 'En préparation', 'En erreur']);
  assert.equal(A.ADMIN_FILM_FILTERS[0].id, 'tous', '« Tous » par défaut');
  assert.equal(A.ADMIN_FILMS_TEXTS.tousLesRayons, 'Tous les rayons');
  assert.equal(A.ADMIN_FILMS_TEXTS.retour, 'Retour à la liste');
  assert.equal(A.ADMIN_FILMS_TEXTS.plus, 'Afficher plus');
  assert.equal(A.ADMIN_FILMS_TEXTS.nouveaute, 'Nouveauté');
  assert.equal(A.ADMIN_FILMS_TEXTS.visible, 'Visible');
  // Les 12 rayons physiques, dans l'ordre du Minitel, sans « Nouveautés » (une bascule à part).
  const aisles = A.adminAisleOptions();
  assert.deepEqual(aisles.map((a) => a.id), ['action', 'aventure', 'bizarre', 'classiques', 'comedie', 'drame', 'horreur', 'policier', 'romance', 'sf', 'thriller', 'animation']);
  assert.equal(aisles.find((a) => a.id === 'comedie').label, 'Comédie');
  assert.equal(aisles.find((a) => a.id === 'sf').label, 'SF');
});

test('ADMIN FILMS: filtrer — titre sans casse ni accents, rayon, visibles, invisibles, en préparation, en erreur', () => {
  const films = [
    film({ id: 1, title: 'Été meurtrier', aisle: 'drame', is_available: true }),
    film({ id: 2, title: 'Alien', aisle: 'sf', is_available: false, radarr_id: 7 }),
    film({ id: 3, title: 'Aliens', aisle: 'sf', is_available: false, radarr_id: 8 }),
    film({ id: 4, title: 'Brazil', aisle: null, is_available: false }),
    film({ id: 5, title: 'Le Bon, la Brute et le Truand', title_original: 'Il buono, il brutto, il cattivo', aisle: 'classiques', radarr_id: 9 }),
  ];
  const statuses = A.indexStatuses([
    ts({ id: 2, transcode_status: 'transcoding_remote', transcode_progress: 30 }),
    ts({ id: 3, transcode_status: 'qc_failed', transcode_error: 'pas de VF' }),
    ts({ id: 5, transcode_status: 'done' }),
  ]);
  const ids = (o) => A.filterAdminFilms(films, statuses, { query: '', aisle: 'tous', filter: 'tous', ...o }).map((f) => f.id);
  // Tout, par titre (ordre alphabétique français, la casse et les accents ne comptent pas).
  assert.deepEqual(ids({}), [2, 3, 4, 1, 5]);
  assert.deepEqual(ids({ query: 'ete' }), [1], 'sans accent ni majuscule');
  assert.deepEqual(ids({ query: '  ALIEN ' }), [2, 3], 'espaces autour ignorés');
  assert.deepEqual(ids({ query: 'cattivo' }), [5], 'le titre original compte aussi');
  assert.deepEqual(ids({ aisle: 'sf' }), [2, 3]);
  assert.deepEqual(ids({ aisle: 'horreur' }), []);
  assert.deepEqual(ids({ filter: 'visibles' }), [1, 5]);
  assert.deepEqual(ids({ filter: 'invisibles' }), [2, 3, 4]);
  assert.deepEqual(ids({ filter: 'preparation' }), [2], 'en conversion');
  assert.deepEqual(ids({ filter: 'erreur' }), [3], 'version refusée');
  assert.deepEqual(ids({ aisle: 'sf', filter: 'invisibles', query: 'aliens' }), [3], 'les trois se cumulent');
  // Un film demandé que le relevé n'a pas encore vu : en préparation (en attente du téléchargement).
  const fresh = [film({ id: 6, title: 'Neuf', radarr_id: 3 })];
  assert.deepEqual(A.filterAdminFilms(fresh, A.indexStatuses([ts({ id: 6, transcode_status: 'pending' })]), { query: '', aisle: 'tous', filter: 'preparation' }).map((f) => f.id), [6]);
  assert.deepEqual(A.filterAdminFilms(fresh, new Map(), { query: '', aisle: 'tous', filter: 'preparation' }).map((f) => f.id), [6], 'hors relevé, demandé : sa ligne dit en attente');
  assert.deepEqual(A.filterAdminFilms([film({ id: 7, radarr_id: null })], new Map(), { query: '', aisle: 'tous', filter: 'preparation' }), [], 'jamais demandé : pas en préparation');
  assert.deepEqual(films.map((f) => f.id), [1, 2, 3, 4, 5], 'la liste reçue n\'est pas modifiée');
});

test('ADMIN FILMS: une page de 30 lignes, puis « Afficher plus »', () => {
  assert.equal(A.ADMIN_FILMS_PAGE, 30);
});

test('ADMIN FILMS: le bouton de téléchargement — Télécharger si jamais demandé, Relancer après un échec, rien sinon', () => {
  assert.equal(A.downloadLabel('absent'), 'Télécharger');
  assert.equal(A.downloadLabel('erreur'), 'Relancer le téléchargement');
  assert.equal(A.downloadLabel('refusee'), 'Relancer le téléchargement');
  // En cours ou prêt : relancer ferait repartir une recherche Radarr.
  for (const kind of ['attente', 'conversion', 'pret']) assert.equal(A.downloadLabel(kind), null, kind);
  // Du statut au bouton.
  const label = (f, s) => A.downloadLabel(A.preparationKind(A.effectiveStatus(f, s)));
  assert.equal(label(film({ radarr_id: null }), undefined), 'Télécharger');
  assert.equal(label(film({ radarr_id: 4 }), undefined), null, 'demandé, pas encore relevé : en attente');
  assert.equal(label(film({ radarr_id: 4 }), ts({ transcode_status: 'done' })), null);
  assert.equal(label(film({ radarr_id: 4 }), ts({ transcode_status: 'transcoding_remote', transcode_progress: 20 })), null);
  assert.equal(label(film({ radarr_id: 4 }), ts({ transcode_status: 'error' })), 'Relancer le téléchargement');
  assert.equal(label(film({ radarr_id: 4 }), ts({ transcode_status: 'qc_failed' })), 'Relancer le téléchargement');
});

test('ADMIN FILMS: hors du relevé, la ligne complète du film dit son état', () => {
  // Une version transcodée sans radarr_id (seed, import manuel) : prêt, pas « Pas encore demandé ».
  const seeded = film({ radarr_id: null, file_path_vo_transcoded: 'X (1990)/vo.mp4', transcode_status: 'done' });
  assert.equal(A.preparationLabel(A.effectiveStatus(seeded, undefined)), 'Prêt');
  assert.equal(A.preparationLabel(A.effectiveStatus(film({ file_path_vf_transcoded: 'X/vf.mp4' }), undefined)), 'Prêt', 'une VF seule suffit');
  // Demandé, le relevé ne l'a pas encore vu : sa propre ligne.
  assert.equal(A.preparationLabel(A.effectiveStatus(film({ radarr_id: 4 }), undefined)), 'En attente du téléchargement');
  assert.equal(A.preparationLabel(A.effectiveStatus(film({ radarr_id: 4, transcode_status: 'error', transcode_error: 'disque plein' }), undefined)), 'Erreur : disque plein');
  // Jamais demandé.
  assert.equal(A.effectiveStatus(film({ radarr_id: null }), undefined), undefined);
  // Le relevé l'emporte quand il connaît le film.
  const s = ts({ transcode_status: 'muxing', transcode_progress: 90 });
  assert.equal(A.effectiveStatus(seeded, s), s);
  // Les filtres suivent le même état.
  const ids = (filter) => A.filterAdminFilms([seeded, film({ id: 2, title: 'B', radarr_id: 4 })], new Map(), { query: '', aisle: 'tous', filter }).map((f) => f.id);
  assert.deepEqual(ids('preparation'), [2]);
  assert.deepEqual(ids('erreur'), []);
});

test('ADMIN FILMS: rendre visible un film pas prêt demande un second appui ; rendre invisible, jamais', () => {
  assert.equal(A.ADMIN_FILMS_TEXTS.pasPret,
    "Ce film n'est pas encore prêt : il sera visible dans les rayons mais ne pourra pas être loué. Ses demandeurs seront prévenus quand il sera prêt. Appuyez de nouveau pour confirmer.");
  for (const kind of ['absent', 'attente', 'conversion', 'erreur', 'refusee']) {
    assert.equal(A.visibilityStep(kind, false, false), 'confirm', `${kind} : premier appui`);
    assert.equal(A.visibilityStep(kind, false, true), 'send', `${kind} : second appui`);
    assert.equal(A.visibilityStep(kind, true, false), 'send', `${kind} : rendre invisible reste immédiat`);
  }
  assert.equal(A.visibilityStep('pret', false, false), 'send', 'prêt : tout de suite');
  assert.equal(A.visibilityStep('pret', true, false), 'send');
});

test('ADMIN FILMS: la visibilité du relevé l\'emporte sur celle lue à l\'ouverture', () => {
  const films = [film({ id: 1, is_available: false }), film({ id: 2, is_available: true }), film({ id: 3, is_available: false })];
  const statuses = A.indexStatuses([ts({ id: 1, is_available: true }), ts({ id: 2, is_available: true })]);
  const merged = A.withStatusVisibility(films, statuses);
  assert.deepEqual(merged.map((f) => f.is_available), [true, true, false], 'rendu visible par la fin de la préparation');
  assert.equal(merged[1], films[1], 'ligne inchangée : même objet');
  assert.equal(merged[2], films[2], 'absente du relevé : inchangée');
  assert.equal(films[0].is_available, false, 'la liste reçue n\'est pas modifiée');
  assert.deepEqual(A.filterAdminFilms(merged, statuses, { query: '', aisle: 'tous', filter: 'invisibles' }).map((f) => f.id), [3]);
});

test('ADMIN FILMS: une modification réussie s\'applique à la ligne sur place', () => {
  const films = [film({ id: 1 }), film({ id: 2 })];
  const next = A.applyFilmPatch(films, 2, { is_available: false, aisle: 'drame' });
  assert.equal(next[1].is_available, false);
  assert.equal(next[1].aisle, 'drame');
  assert.equal(next[0], films[0], 'les autres lignes ne bougent pas');
  assert.equal(films[1].is_available, true, 'la liste reçue n\'est pas modifiée');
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

test('ADMIN AJOUTER: textes mot pour mot ; une ligne présente ou ajoutée dit « Déjà au catalogue »', () => {
  assert.deepEqual({ ...A.ADMIN_ADD_TEXTS }, { ajouter: 'Ajouter et télécharger', ajouterEnCours: 'Ajout…', deja: 'Déjà au catalogue' });
  assert.equal(A.adminAddRowKind(null, false), 'ajouter');
  assert.equal(A.adminAddRowKind(12, false), 'deja');
  assert.equal(A.adminAddRowKind(null, true), 'deja');
});

test('ADMIN AJOUTER: un 400 « déjà dans le catalogue » devient la ligne ; le reste se dit tel quel', () => {
  assert.deepEqual(A.addFilmFailure({ status: 400, message: 'Ce film est déjà dans le catalogue' }), { kind: 'deja' });
  assert.deepEqual(A.addFilmFailure({ status: 400, message: 'tmdb_id invalide' }), { kind: 'erreur', text: 'tmdb_id invalide', recheck: false });
  assert.deepEqual(A.addFilmFailure({ status: 502, message: 'TMDB ne répond pas' }), { kind: 'erreur', text: 'TMDB ne répond pas', recheck: false });
  assert.deepEqual(A.addFilmFailure({ status: 403, message: 'Accès refusé' }), { kind: 'erreur', text: 'Accès refusé', recheck: true });
  assert.equal(A.addFilmFailure(new Error('')).kind, 'erreur');
});
