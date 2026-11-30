import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import Database from 'better-sqlite3';

// Commandes de films (livraison 2, spec 2026-11-30-borne-commandes-reservations, § 5) : lib/requests.ts exécuté sur une
// base en mémoire. Plusieurs demandeurs par film, états déduits, accepter, refuser, prévenir par un avis dans la borne.

// Node charge les .ts de lib/ tels quels, mais pas leurs imports relatifs sans extension : ce crochet essaie `.ts` puis
// `/index.ts`. Deux modules de lib/films.ts sont remplacés : ./radarr (le téléchargement échoue toujours, comme un
// Radarr injoignable) et ./tmdb (fiche fabriquée, rien ne sort de la machine).
// `globalThis.radarrOk` : le temps d'un test, le faux Radarr accepte et rend un identifiant (téléchargement lancé).
const FAKE_RADARR = 'export const addMovie = async () => { if (globalThis.radarrOk) return { id: 4242 }; throw new Error("Radarr injoignable"); };';
const FAKE_TMDB = `export const fetchFullMovieData = async (id) => ({
  tmdb_id: id, title: 'Film ' + id, title_original: null, original_language: 'en', synopsis: null, release_year: 1999,
  poster_url: null, backdrop_url: null, genres: [], directors: [], actors: [], runtime: 100,
});`;
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (context.parentURL?.endsWith('/lib/films.ts')) {
      if (specifier === './radarr') return { url: `data:text/javascript,${encodeURIComponent(FAKE_RADARR)}`, shortCircuit: true };
      if (specifier === './tmdb') return { url: `data:text/javascript,${encodeURIComponent(FAKE_TMDB)}`, shortCircuit: true };
    }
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
const Q = await import('../../lib/requests.ts');
const { db, migrateFilmRequestUsers } = await import('../../lib/db.ts');

let seq = 0;
const user = (admin = 0) => Number(db.prepare(
  "INSERT INTO users (username, password_hash, recovery_phrase_hash, is_admin) VALUES (?, 'x', 'y', ?)",
).run(`client-${++seq}`, admin).lastInsertRowid);
const visitor = () => ({ id: user(), is_admin: false });
let tmdbSeq = 5000;
const movie = () => { const tmdbId = ++tmdbSeq; return { tmdbId, title: `Film ${tmdbId}`, posterUrl: '/api/poster/w342/p.jpg' }; };
// Un film visible a, par défaut, sa version transcodée (il se loue) ; `transcoded` force l'un ou l'autre.
const addFilm = (tmdbId, available, transcoded = available) => Number(db.prepare(
  'INSERT INTO films (tmdb_id, title, is_available, file_path_vo_transcoded) VALUES (?, ?, ?, ?)',
).run(tmdbId, `Film ${tmdbId}`, available ? 1 : 0, transcoded ? `Film ${tmdbId}/vo.mp4` : null).lastInsertRowid);
const requesters = (requestId) => db.prepare(
  'SELECT user_id, notified_at FROM film_request_users WHERE request_id = ? ORDER BY id',
).all(requestId);
const statusOf = (requestId) => db.prepare('SELECT status FROM film_requests WHERE id = ?').get(requestId).status;
const noticesOf = (userId) => db.prepare('SELECT kind, film_id, title, body FROM notices WHERE user_id = ? ORDER BY id').all(userId);
const stateOf = (userId, requestId) => Q.getMyRequests(userId).find((r) => r.id === requestId)?.state;
const rejectsWith = (fn, code) => assert.throws(fn, (e) => e instanceof Q.RequestError && e.code === code);

test('COMMANDES: une demande, puis un second demandeur la rejoint', () => {
  const a = visitor();
  const b = visitor();
  const m = movie();
  const first = Q.requestFilm(a, m);
  assert.equal(first.joined, false);
  assert.equal(statusOf(first.requestId), 'pending');
  const second = Q.requestFilm(b, m);
  assert.deepEqual(second, { requestId: first.requestId, joined: true });
  assert.deepEqual(requesters(first.requestId).map((r) => r.user_id), [a.id, b.id]);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM film_requests WHERE tmdb_id = ?').get(m.tmdbId).n, 1);
  // Le Minitel (GET /api/requests) voit aussi la commande du second demandeur.
  assert.deepEqual(Q.getMyRequests(b.id).map((r) => r.id), [first.requestId]);
});

test('COMMANDES: déjà demandeur → already-mine ; film disponible → in-catalogue avec filmId', () => {
  const a = visitor();
  const m = movie();
  Q.requestFilm(a, m);
  rejectsWith(() => Q.requestFilm(a, m), 'already-mine');

  const dispo = movie();
  const filmId = addFilm(dispo.tmdbId, true);
  assert.throws(() => Q.requestFilm(visitor(), dispo), (e) => e instanceof Q.RequestError && e.code === 'in-catalogue' && e.filmId === filmId);
  assert.throws(() => Q.requestFilm(visitor(), dispo), { message: 'Ce film est déjà dans le catalogue' });
});

test('COMMANDES: film au catalogue dont le téléchargement est lancé (radarr_id) → la commande le rejoint (statut added)', () => {
  const m = movie();
  const filmId = addFilm(m.tmdbId, false);
  db.prepare('UPDATE films SET radarr_id = 41 WHERE id = ?').run(filmId);
  const a = visitor();
  const r = Q.requestFilm(a, m);
  assert.equal(r.joined, true);
  assert.equal(statusOf(r.requestId), 'added');
  const [mine] = Q.getMyRequests(a.id);
  assert.equal(mine.state, 'en-preparation');
  assert.equal(mine.filmId, filmId);
});

test('COMMANDES: film au catalogue que personne ne prépare (ni radarr_id ni fichier) → en attente, à trancher', async () => {
  const m = movie();
  const filmId = addFilm(m.tmdbId, false, false);
  const a = visitor();
  const r = Q.requestFilm(a, m);
  assert.equal(r.joined, false);
  assert.equal(statusOf(r.requestId), 'pending', 'pas « Acceptée, en préparation » : rien ne le prépare');
  const [mine] = Q.getMyRequests(a.id);
  assert.equal(mine.state, 'en-attente');
  assert.equal(mine.filmId, filmId);
  // L'administrateur peut l'accepter : le film existant est gardé et son téléchargement est tenté.
  const res = await Q.acceptRequest(r.requestId);
  assert.deepEqual(res, { filmId, downloadError: 'Radarr injoignable', downloadStarted: false });
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM films WHERE tmdb_id = ?').get(m.tmdbId).n, 1);
});

test('COMMANDES: film au catalogue déjà transcodé mais invisible → la commande le rejoint (added)', () => {
  const m = movie();
  addFilm(m.tmdbId, false, true);
  const r = Q.requestFilm(visitor(), m);
  assert.equal(r.joined, true);
  assert.equal(statusOf(r.requestId), 'added');
});

test('COMMANDES: 5 en attente → limit pour un visiteur, pas pour un administrateur ; une commande disponible ne compte pas', () => {
  const v = visitor();
  const admin = { id: user(1), is_admin: true };
  const five = Array.from({ length: 5 }, () => movie());
  for (const m of five) { Q.requestFilm(v, m); Q.requestFilm(admin, m); }
  rejectsWith(() => Q.requestFilm(v, movie()), 'limit');
  assert.equal(Q.requestFilm(admin, movie()).joined, false, "l'administrateur n'a pas de limite");

  // Une commande acceptée et en préparation compte encore ; une fois le film disponible, elle ne compte plus.
  const req = db.prepare('SELECT id FROM film_requests WHERE tmdb_id = ?').get(five[0].tmdbId).id;
  db.prepare("UPDATE film_requests SET status = 'added' WHERE id = ?").run(req);
  const filmId = addFilm(five[0].tmdbId, false, true);
  rejectsWith(() => Q.requestFilm(v, movie()), 'limit');
  db.prepare('UPDATE films SET is_available = 1 WHERE id = ?').run(filmId);
  assert.equal(Q.requestFilm(v, movie()).joined, false);
  rejectsWith(() => Q.requestFilm(v, movie()), 'limit');
  // Une commande refusée ne compte pas non plus.
  const other = db.prepare('SELECT id FROM film_requests WHERE tmdb_id = ?').get(five[1].tmdbId).id;
  Q.rejectRequest(other, 'Introuvable');
  assert.equal(Q.requestFilm(v, movie()).joined, false);
});

test('COMMANDES: états déduits (en-attente, en-preparation, disponible, refusee) et disparition après 30 jours', () => {
  const u = visitor();
  const [m1, m2, m3, m4] = [movie(), movie(), movie(), movie()];
  const r1 = Q.requestFilm(u, m1).requestId;
  const r2 = Q.requestFilm(u, m2).requestId;
  const r3 = Q.requestFilm(u, m3).requestId;
  const r4 = Q.requestFilm(u, m4).requestId;
  db.prepare("UPDATE film_requests SET status = 'approved' WHERE id = ?").run(r2);
  db.prepare("UPDATE film_requests SET status = 'added' WHERE id = ?").run(r3);
  const f3 = addFilm(m3.tmdbId, true);
  Q.rejectRequest(r4, 'Pas de copie en français');

  assert.equal(stateOf(u.id, r1), 'en-attente');
  assert.equal(stateOf(u.id, r2), 'en-preparation');
  assert.equal(stateOf(u.id, r3), 'disponible');
  assert.equal(stateOf(u.id, r4), 'refusee');
  const mine = Q.getMyRequests(u.id);
  assert.deepEqual(mine.map((r) => r.id), [r4, r3, r2, r1], 'plus récentes d\'abord');
  const refused = mine.find((r) => r.id === r4);
  assert.equal(refused.reason, 'Pas de copie en français');
  assert.equal(refused.tmdbId, m4.tmdbId);
  assert.equal(refused.title, m4.title);
  assert.equal(refused.posterUrl, '/api/poster/w342/p.jpg');
  assert.equal(typeof refused.requestedAt, 'string');
  assert.equal(mine.find((r) => r.id === r3).filmId, f3);
  assert.equal(mine.find((r) => r.id === r1).reason, null);

  // Disponible prévenue, puis 31 jours plus tard : disparues, la refusée comme la disponible.
  assert.equal(Q.notifyRequestersOfFilm(f3), 1);
  db.prepare("UPDATE film_request_users SET notified_at = datetime('now', '-29 days') WHERE request_id = ?").run(r3);
  assert.equal(stateOf(u.id, r3), 'disponible', 'encore là à 29 jours');
  db.prepare("UPDATE film_request_users SET notified_at = datetime('now', '-31 days') WHERE request_id IN (?, ?)").run(r3, r4);
  assert.deepEqual(Q.getMyRequests(u.id).map((r) => r.id), [r2, r1]);
});

test('COMMANDES: refuser prévient tous les demandeurs une fois, raison par défaut si absente', () => {
  const [a, b] = [visitor(), visitor()];
  const m = movie();
  const r = Q.requestFilm(a, m).requestId;
  Q.requestFilm(b, m);
  assert.equal(Q.rejectRequest(r, null), 2);
  assert.equal(statusOf(r), 'rejected');
  const note = db.prepare('SELECT admin_note FROM film_requests WHERE id = ?').get(r).admin_note;
  assert.equal(note, 'Le vidéoclub ne peut pas proposer ce film.');
  for (const u of [a, b]) {
    assert.deepEqual(noticesOf(u.id), [{
      kind: 'commande-refusee', film_id: null, title: `« ${m.title} » ne viendra pas`, body: 'Le vidéoclub ne peut pas proposer ce film.',
    }]);
  }
  assert.ok(requesters(r).every((x) => x.notified_at));
  // Un second refus est refusé : personne n'est prévenu de nouveau.
  rejectsWith(() => Q.rejectRequest(r, 'Hors catalogue'), 'not-pending');
  assert.equal(noticesOf(a.id).length, 1);
  // Une raison donnée est le texte de l'avis.
  const c = visitor();
  const m2 = movie();
  const r2 = Q.requestFilm(c, m2).requestId;
  assert.equal(Q.rejectRequest(r2, '  Pas de version française  '), 1);
  assert.equal(noticesOf(c.id)[0].body, 'Pas de version française');
});

test('COMMANDES: rejoindre une commande déjà refusée prévient aussitôt du refus, avec sa raison', () => {
  const a = visitor();
  const m = movie();
  const r = Q.requestFilm(a, m).requestId;
  Q.rejectRequest(r, 'Pas de version française');
  const b = visitor();
  assert.deepEqual(Q.requestFilm(b, m), { requestId: r, joined: true });
  assert.deepEqual(noticesOf(b.id), [{
    kind: 'commande-refusee', film_id: null, title: `« ${m.title} » ne viendra pas`, body: 'Pas de version française',
  }]);
  assert.equal(stateOf(b.id, r), 'refusee');
  assert.equal(noticesOf(a.id).length, 1, 'le premier demandeur n\'est pas prévenu deux fois');
});

test('COMMANDES: le film devient disponible → un avis par demandeur, rien au second appel', () => {
  const [a, b] = [visitor(), visitor()];
  const m = movie();
  const r = Q.requestFilm(a, m).requestId;
  Q.requestFilm(b, m);
  const filmId = addFilm(m.tmdbId, false, true);
  assert.equal(Q.notifyRequestersOfFilm(filmId), 0, 'pas encore visible : personne');
  db.prepare('UPDATE films SET is_available = 1 WHERE id = ?').run(filmId);
  assert.equal(Q.notifyRequestersOfFilm(filmId), 2);
  for (const u of [a, b]) {
    assert.deepEqual(noticesOf(u.id), [{
      kind: 'commande-dispo', film_id: filmId, title: `« ${m.title} » est arrivé au vidéoclub`, body: 'Votre commande vous attend dans les rayons.',
    }]);
  }
  assert.ok(requesters(r).every((x) => x.notified_at));
  // Retraitement du film : rien n'est renvoyé.
  assert.equal(Q.notifyRequestersOfFilm(filmId), 0);
  assert.equal(noticesOf(a.id).length, 1);
  // Les demandeurs d'une commande refusée ne reçoivent pas « arrivé ».
  const c = visitor();
  const m2 = movie();
  const r2 = Q.requestFilm(c, m2).requestId;
  db.prepare("UPDATE film_requests SET status = 'rejected' WHERE id = ?").run(r2);
  assert.equal(Q.notifyRequestersOfFilm(addFilm(m2.tmdbId, true)), 0);
  assert.equal(Q.notifyRequestersOfFilm(999999), 0, 'film inconnu');
});

test('COMMANDES: accepter avec un téléchargement en échec rend downloadError et garde le film', async () => {
  const a = visitor();
  const m = movie();
  const r = Q.requestFilm(a, m).requestId;
  const res = await Q.acceptRequest(r);
  const film = db.prepare('SELECT id, title FROM films WHERE tmdb_id = ?').get(m.tmdbId);
  assert.ok(film, 'le film est ajouté au catalogue');
  assert.equal(res.filmId, film.id);
  assert.equal(res.downloadError, 'Radarr injoignable');
  assert.equal(res.downloadStarted, false);
  assert.equal(statusOf(r), 'added');
  assert.equal(stateOf(a.id, r), 'en-preparation');
  assert.deepEqual(noticesOf(a.id), [], 'accepter ne prévient pas : le film n\'est pas louable');
  // Une seconde fois : la demande est déjà traitée, rien n'est relancé ni recréé.
  await assert.rejects(Q.acceptRequest(r), (e) => e instanceof Q.RequestError && e.code === 'not-pending');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM films WHERE tmdb_id = ?').get(m.tmdbId).n, 1);
  await assert.rejects(Q.acceptRequest(999999));
});

test('COMMANDES: accepter une demande refusée est refusé (not-pending)', async () => {
  const r = Q.requestFilm(visitor(), movie()).requestId;
  Q.rejectRequest(r, null);
  await assert.rejects(Q.acceptRequest(r), (e) => e instanceof Q.RequestError && e.code === 'not-pending');
  assert.equal(statusOf(r), 'rejected');
});

test('COMMANDES: accepter un film déjà visible ne relance pas le téléchargement', async () => {
  const m = movie();
  const r = Q.requestFilm(visitor(), m).requestId;
  const filmId = addFilm(m.tmdbId, true); // le film devient visible après la commande
  const res = await Q.acceptRequest(r);
  assert.equal(res.filmId, filmId);
  assert.equal(res.downloadError, null, 'pas de téléchargement tenté (le faux Radarr échouerait)');
  assert.equal(res.downloadStarted, false, 'l\'écran ne dira pas « téléchargement lancé »');
  assert.equal(statusOf(r), 'added');
});

test('COMMANDES: accepter un film qui a déjà un fichier transcodé ne lance aucun téléchargement', async () => {
  const m = movie();
  const r = Q.requestFilm(visitor(), m).requestId;
  const filmId = addFilm(m.tmdbId, false, true); // invisible, mais sa version est prête (sans radarr_id)
  globalThis.radarrOk = true;
  try {
    assert.deepEqual(await Q.acceptRequest(r), { filmId, downloadError: null, downloadStarted: false });
  } finally {
    globalThis.radarrOk = false;
  }
  assert.equal(db.prepare('SELECT radarr_id FROM films WHERE id = ?').get(filmId).radarr_id, null, 'Radarr jamais appelé');
  assert.equal(statusOf(r), 'added');
});

test('COMMANDES: accepter un film absent dont le téléchargement part → downloadStarted', async () => {
  const m = movie();
  const r = Q.requestFilm(visitor(), m).requestId;
  globalThis.radarrOk = true;
  let res;
  try {
    res = await Q.acceptRequest(r);
  } finally {
    globalThis.radarrOk = false;
  }
  const film = db.prepare('SELECT id, radarr_id FROM films WHERE tmdb_id = ?').get(m.tmdbId);
  assert.deepEqual(res, { filmId: film.id, downloadError: null, downloadStarted: true });
  assert.equal(film.radarr_id, 4242);
});

test('COMMANDES: accepter un film visible sans fichier ni radarr_id lance le téléchargement', async () => {
  const m = movie();
  const r = Q.requestFilm(visitor(), m).requestId;
  const filmId = addFilm(m.tmdbId, true, false); // visible, mais rien de louable ni de préparé
  globalThis.radarrOk = true;
  let res;
  try {
    res = await Q.acceptRequest(r);
  } finally {
    globalThis.radarrOk = false;
  }
  assert.deepEqual(res, { filmId, downloadError: null, downloadStarted: true });
  assert.equal(db.prepare('SELECT radarr_id FROM films WHERE id = ?').get(filmId).radarr_id, 4242, 'Radarr appelé');
});

test('COMMANDES: refuser un film visible sans fichier fonctionne et prévient', () => {
  const a = visitor();
  const m = movie();
  const r = Q.requestFilm(a, m).requestId;
  addFilm(m.tmdbId, true, false);
  assert.equal(Q.rejectRequest(r, 'Hors catalogue'), 1);
  assert.equal(statusOf(r), 'rejected');
  assert.equal(noticesOf(a.id).length, 1);
});

test('COMMANDES: refuser une demande déjà ajoutée ou inconnue est refusé et ne prévient personne', () => {
  const a = visitor();
  const r = Q.requestFilm(a, movie()).requestId;
  db.prepare("UPDATE film_requests SET status = 'added' WHERE id = ?").run(r);
  rejectsWith(() => Q.rejectRequest(r, 'Trop tard'), 'not-pending');
  assert.equal(statusOf(r), 'added');
  assert.deepEqual(noticesOf(a.id), []);
  // Une demande acceptée (approved) peut encore être refusée.
  const r2 = Q.requestFilm(a, movie()).requestId;
  db.prepare("UPDATE film_requests SET status = 'approved' WHERE id = ?").run(r2);
  assert.equal(Q.rejectRequest(r2, null), 1);
  rejectsWith(() => Q.rejectRequest(999999, null), 'not-found');
});

test('COMMANDES: refuser une demande dont le film est déjà visible est refusé (not-pending), personne n\'est prévenu', () => {
  const a = visitor();
  const m = movie();
  const r = Q.requestFilm(a, m).requestId;
  addFilm(m.tmdbId, true, true); // louable : la demande est encore « en attente »
  assert.equal(statusOf(r), 'pending');
  rejectsWith(() => Q.rejectRequest(r, 'Hors catalogue'), 'not-pending');
  assert.equal(statusOf(r), 'pending');
  assert.deepEqual(noticesOf(a.id), []);
  assert.ok(requesters(r).every((x) => x.notified_at === null));
});

test('COMMANDES: markRequestsAdded — un film ajouté par un autre chemin passe ses demandes en attente ou acceptées à added', () => {
  const a = visitor();
  const [m1, m2, m3] = [movie(), movie(), movie()];
  const r1 = Q.requestFilm(a, m1).requestId;
  const r2 = Q.requestFilm(a, m2).requestId;
  const r3 = Q.requestFilm(a, m3).requestId;
  db.prepare("UPDATE film_requests SET status = 'approved' WHERE id = ?").run(r2);
  Q.rejectRequest(r3, 'Non');
  assert.equal(Q.markRequestsAdded(m1.tmdbId), 1);
  assert.equal(Q.markRequestsAdded(m2.tmdbId), 1);
  assert.equal(Q.markRequestsAdded(m3.tmdbId), 0, 'une demande refusée le reste');
  assert.equal(Q.markRequestsAdded(movie().tmdbId), 0, 'aucune demande : rien');
  assert.deepEqual([statusOf(r1), statusOf(r2), statusOf(r3)], ['added', 'added', 'rejected']);
  assert.equal(stateOf(a.id, r1), 'en-preparation');
  assert.equal(Q.markRequestsAdded(m1.tmdbId), 0, 'rejoué : rien');
});

test('COMMANDES: disponible = visible ET transcodé — visible sans fichier reste en préparation, se commande encore, ne prévient personne', () => {
  const a = visitor();
  const m = movie();
  const r = Q.requestFilm(a, m).requestId;
  db.prepare("UPDATE film_requests SET status = 'added' WHERE id = ?").run(r);
  const filmId = addFilm(m.tmdbId, true, false);
  assert.equal(stateOf(a.id, r), 'en-preparation', 'visible sans fichier');
  assert.equal(Q.notifyRequestersOfFilm(filmId), 0);
  assert.deepEqual(noticesOf(a.id), []);
  assert.equal(Q.lookupRequests(a.id, [m.tmdbId])[m.tmdbId].available, false, 'le suivi suit la même règle');
  // Un second visiteur rejoint la commande au lieu de « déjà dans le catalogue ».
  const b = visitor();
  assert.deepEqual(Q.requestFilm(b, m), { requestId: r, joined: true });
  // Le fichier arrive : disponible, les deux demandeurs prévenus.
  db.prepare("UPDATE films SET file_path_vo_transcoded = 'x/vo.mp4' WHERE id = ?").run(filmId);
  assert.equal(stateOf(a.id, r), 'disponible');
  assert.equal(Q.lookupRequests(a.id, [m.tmdbId])[m.tmdbId].available, true);
  assert.equal(Q.notifyRequestersOfFilm(filmId), 2);
  rejectsWith(() => Q.requestFilm(visitor(), m), 'in-catalogue');
  // Un film visible sans fichier ni demande ouvre une commande, pas « déjà dans le catalogue ».
  const m2 = movie();
  addFilm(m2.tmdbId, true, false);
  assert.equal(Q.requestFilm(visitor(), m2).joined, false);
});

test('COMMANDES: accepter un film dont le téléchargement est déjà lancé ne le relance pas', async () => {
  const m = movie();
  const r = Q.requestFilm(visitor(), m).requestId;
  const filmId = addFilm(m.tmdbId, false);
  db.prepare('UPDATE films SET radarr_id = 42 WHERE id = ?').run(filmId);
  const res = await Q.acceptRequest(r);
  assert.deepEqual(res, { filmId, downloadError: null, downloadStarted: false }, 'pas de triggerDownload (le faux Radarr échouerait)');
  assert.equal(statusOf(r), 'added');
});

test('COMMANDES: getFilmRequests ajoute requesters et first_at sans toucher aux champs existants', () => {
  const m = movie();
  const r = Q.requestFilm(visitor(), m).requestId;
  Q.requestFilm(visitor(), m);
  const row = Q.getFilmRequests().find((x) => x.id === r);
  assert.equal(row.requesters, 2);
  assert.equal(typeof row.first_at, 'string');
  for (const k of ['user_id', 'tmdb_id', 'title', 'poster_url', 'status', 'admin_note', 'created_at', 'username']) {
    assert.ok(k in row, k);
  }
});

test('COMMANDES: migration — demandes existantes inscrites, refusées et disponibles déjà prévenues, user_version 2', () => {
  // La base du module est neuve : la migration y est passée, la table existe.
  assert.equal(db.pragma('user_version', { simple: true }), 2);

  // Une base d'avant la livraison 2 : user_version 1, des demandes à un seul demandeur.
  const old = new Database(':memory:');
  old.pragma('foreign_keys = ON');
  old.exec(readFileSync(path.join(process.cwd(), 'lib', 'schema.sql'), 'utf-8'));
  old.exec('DROP TABLE IF EXISTS film_request_users');
  old.pragma('user_version = 1');
  const u = (name) => Number(old.prepare("INSERT INTO users (username, password_hash, recovery_phrase_hash) VALUES (?, 'x', 'y')").run(name).lastInsertRowid);
  const [u1, u2, u3, u4] = [u('a'), u('b'), u('c'), u('d')];
  const req = (userId, tmdbId, status) => Number(old.prepare(
    "INSERT INTO film_requests (user_id, tmdb_id, title, status, created_at) VALUES (?, ?, 'T', ?, '2026-11-01 10:00:00')",
  ).run(userId, tmdbId, status).lastInsertRowid);
  const pending = req(u1, 1, 'pending');
  const rejected = req(u2, 2, 'rejected');
  const available = req(u3, 3, 'added');
  const preparing = req(u4, 4, 'added');
  const u5 = u('e');
  const visibleNoFile = req(u5, 5, 'added');
  old.prepare("INSERT INTO films (tmdb_id, title, is_available, file_path_vo_transcoded) VALUES (3, 'T', 1, 'T/vo.mp4'), (4, 'T', 0, NULL), (5, 'T', 1, NULL)").run();

  migrateFilmRequestUsers(old);
  migrateFilmRequestUsers(old); // une seule fois, même rejouée
  const rows = old.prepare('SELECT request_id, user_id, created_at, notified_at FROM film_request_users ORDER BY request_id').all();
  assert.deepEqual(rows, [
    { request_id: pending, user_id: u1, created_at: '2026-11-01 10:00:00', notified_at: null },
    { request_id: rejected, user_id: u2, created_at: '2026-11-01 10:00:00', notified_at: '2026-11-01 10:00:00' },
    { request_id: available, user_id: u3, created_at: '2026-11-01 10:00:00', notified_at: '2026-11-01 10:00:00' },
    { request_id: preparing, user_id: u4, created_at: '2026-11-01 10:00:00', notified_at: null },
    // Visible mais sans fichier : pas prévenu d'office, il le sera quand le fichier arrivera.
    { request_id: visibleNoFile, user_id: u5, created_at: '2026-11-01 10:00:00', notified_at: null },
  ]);
  assert.equal(old.pragma('user_version', { simple: true }), 2);

  // Une base dont la migration 1 n'est pas passée ne saute pas à 2 : elle sera rejouée au démarrage suivant.
  const stale = new Database(':memory:');
  stale.exec(readFileSync(path.join(process.cwd(), 'lib', 'schema.sql'), 'utf-8'));
  migrateFilmRequestUsers(stale);
  assert.equal(stale.pragma('user_version', { simple: true }), 0);
});

test('COMMANDES: lookupRequests dit catalogue, disponible, commandé, à moi', () => {
  const a = visitor();
  const free = movie();
  const ordered = movie();
  const inShop = movie();
  Q.requestFilm(a, ordered);
  Q.requestFilm(visitor(), free); // commandé par un autre
  const filmId = addFilm(inShop.tmdbId, true);
  const none = movie();
  const res = Q.lookupRequests(a.id, [free.tmdbId, ordered.tmdbId, inShop.tmdbId, none.tmdbId]);
  assert.deepEqual(res[free.tmdbId], { filmId: null, available: false, requested: true, mine: false });
  assert.deepEqual(res[ordered.tmdbId], { filmId: null, available: false, requested: true, mine: true });
  assert.deepEqual(res[inShop.tmdbId], { filmId, available: true, requested: false, mine: false });
  assert.deepEqual(res[none.tmdbId], { filmId: null, available: false, requested: false, mine: false });
});

test('COMMANDES: une affiche hors de notre proxy n\'est jamais enregistrée', () => {
  const u = { id: user(1), is_admin: true }; // plus de 5 commandes : sans limite
  const ids = [
    ['https://image.tmdb.org/t/p/w342/x.jpg', null],
    ['//evil.example/x.jpg', null],
    ['/p.jpg', null],
    [null, null],
    ['/api/poster/../x', null],
    ['/api/poster/w342/../../etc/x.jpg', null],
    ['/api/poster/w342/x.jpg?u=https://evil.example', null],
    ['/api/poster/original/x.svg', null],
    ['/api/poster/w342/ok.jpg', '/api/poster/w342/ok.jpg'],
    // La forme réelle écrite par tmdb.posterUrl (borne, Minitel, recherche).
    ['/api/poster/w342/csKNmbZuo8aqPF6hejO3rmaFEqx.jpg', '/api/poster/w342/csKNmbZuo8aqPF6hejO3rmaFEqx.jpg'],
  ].map(([posterUrl, want]) => ({ id: Q.requestFilm(u, { ...movie(), posterUrl }).requestId, want }));
  const mine = Q.getMyRequests(u.id);
  for (const { id, want } of ids) assert.equal(mine.find((r) => r.id === id).posterUrl, want);
});

test('COMMANDES: plus de file d\'administration morte (getAdminRequests) : la borne lit getFilmRequests', () => {
  assert.equal(Q.getAdminRequests, undefined);
  assert.equal(typeof Q.getFilmRequests, 'function');
});

test('COMMANDES: une ancienne ligne dont l\'affiche sort de notre proxy est lue sans affiche', () => {
  // Lignes d'avant le filtre à l'écriture : l'affiche TMDB directe est restée dans la base.
  const u = visitor();
  const old = movie();
  const good = movie();
  const rOld = Q.requestFilm(u, old).requestId;
  const rGood = Q.requestFilm(u, good).requestId;
  db.prepare('UPDATE film_requests SET poster_url = ? WHERE id = ?').run('https://image.tmdb.org/t/p/w342/x.jpg', rOld);
  const mine = Q.getMyRequests(u.id);
  assert.equal(mine.find((r) => r.id === rOld).posterUrl, null, 'Mes commandes : pas d\'image hors de notre serveur');
  assert.equal(mine.find((r) => r.id === rGood).posterUrl, '/api/poster/w342/p.jpg');
  const all = Q.getFilmRequests();
  assert.equal(all.find((r) => r.id === rOld).poster_url, null, 'file d\'administration : pas d\'image hors de notre serveur');
  assert.equal(all.find((r) => r.id === rGood).poster_url, '/api/poster/w342/p.jpg');
  assert.equal(Q.getFilmRequests('pending').find((r) => r.id === rOld).poster_url, null, 'filtre par statut aussi');
});

test('COMMANDES: un film rendu visible avant d\'être prêt ne prévient personne ; la fin de la préparation, si', () => {
  const a = visitor();
  const m = movie();
  const r = Q.requestFilm(a, m).requestId;
  // L'administrateur rend le film visible pendant sa préparation : aucune version transcodée, on ne peut pas le louer.
  const filmId = addFilm(m.tmdbId, true, false);
  assert.equal(Q.notifyRequestersOfFilm(filmId), 0, 'visible mais pas prêt : personne');
  assert.deepEqual(noticesOf(a.id), []);
  assert.ok(requesters(r).every((x) => x.notified_at === null), 'personne n\'est marqué prévenu');
  // Fin de processFilm : la version arrive (VF seule suffit), les demandeurs sont prévenus une fois.
  db.prepare("UPDATE films SET file_path_vf_transcoded = 'x/vf.mp4' WHERE id = ?").run(filmId);
  assert.equal(Q.notifyRequestersOfFilm(filmId), 1);
  assert.equal(noticesOf(a.id).length, 1);
  assert.equal(noticesOf(a.id)[0].kind, 'commande-dispo');
});
