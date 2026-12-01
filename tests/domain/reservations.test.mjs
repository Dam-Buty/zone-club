import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

// Réserver un film loué (spec 2026-11-30-borne-commandes-reservations, § 8) : la file d'attente de lib/reservations.ts
// exécutée sur une base en mémoire. Le temps qui passe est simulé en écrivant des échéances dans le passé, jamais en
// trichant sur l'horloge.

// Node charge les .ts de lib/ tels quels, mais pas leurs imports relatifs sans extension : ce crochet essaie `.ts`
// puis `/index.ts`.
registerHooks({
  resolve(specifier, context, nextResolve) {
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
const R = await import('../../lib/reservations.ts');
const N = await import('../../lib/notices.ts');
const K = await import('../../src/components/kiosk/kiosk-logic.ts');
const { db } = await import('../../lib/db.ts');

let seq = 0;
const user = (isAdmin = 0) => Number(db.prepare(
  "INSERT INTO users (username, password_hash, recovery_phrase_hash, is_admin) VALUES (?, 'x', 'y', ?)",
).run(`client-${++seq}`, isAdmin).lastInsertRowid);
const film = ({ stock = 1, available = 1 } = {}) => {
  const n = ++seq;
  return Number(db.prepare(
    'INSERT INTO films (tmdb_id, title, poster_url, is_available, stock) VALUES (?, ?, ?, ?, ?)',
  ).run(1000 + n, `Film ${n}`, `https://image.tmdb.org/t/p/w500/p${n}.jpg`, available, stock).lastInsertRowid);
};
/** Une location en cours d'un jour ; rend son id. */
const rent = (u, f) => Number(db.prepare(
  "INSERT INTO rentals (user_id, film_id, symlink_uuid, expires_at) VALUES (?, ?, 'lien', datetime('now', '+1 day'))",
).run(u, f).lastInsertRowid);
/** Le retour de la K7 (lib/rentals.ts le branchera sur la file à la tâche 2). */
const giveBack = (rentalId) => db.prepare('UPDATE rentals SET is_active = 0 WHERE id = ?').run(rentalId);
const row = (u, f) => db.prepare(
  'SELECT * FROM reservations WHERE user_id = ? AND film_id = ? ORDER BY id DESC LIMIT 1',
).get(u, f);
/** Heures restantes avant `held_until`, d'après l'horloge de SQLite. */
const hoursLeft = (heldUntil) => db.prepare("SELECT (julianday(?) - julianday('now')) * 24 AS h").get(heldUntil).h;
/** Un film dont tous les exemplaires sont loués par d'autres. */
const fullyRented = (stock = 1) => {
  const f = film({ stock });
  const rentals = Array.from({ length: stock }, () => rent(user(), f));
  return { f, rentals };
};
const avis = (heure) => `Votre réservation est prête : louez-le avant le ${heure}. Passé ce délai, il passera au suivant.`;
const codeOf = (fn) => {
  try {
    fn();
  } catch (err) {
    assert.ok(err instanceof R.ReservationError, `ReservationError attendue, reçu ${err}`);
    return { code: err.code, message: err.message };
  }
  assert.fail('aucun refus');
};

test('RÉSA: réserver un film dont tous les exemplaires sont loués → 1er', () => {
  const { f } = fullyRented();
  const a = user();
  const b = user();
  assert.deepEqual(R.reserve(a, f, false), { rank: 1 });
  assert.deepEqual(R.reserve(b, f, false), { rank: 2 });
  assert.equal(row(a, f).state, 'en-file');
  assert.equal(row(a, f).held_until, null);
  assert.deepEqual(R.myReservationFor(f, a), { state: 'en-file', rank: 1 });
  assert.deepEqual(R.myReservationFor(f, b), { state: 'en-file', rank: 2 });
  assert.equal(R.myReservationFor(f, user()), null);
  assert.equal(R.myReservationFor(f, null), null);
  // Le 1er annule : le 2e devient 1er.
  assert.equal(R.cancelReservation(a, f), true);
  assert.deepEqual(R.myReservationFor(f, b), { state: 'en-file', rank: 1 });
});

test('RÉSA: refus dans l\'ordre (inconnu, invisible, loué par soi, déjà, exemplaire libre, limite 3)', () => {
  const u = user();
  // Inconnu.
  assert.deepEqual(codeOf(() => R.reserve(u, 999_999, false)), { code: 'not-found', message: 'Film inconnu.' });
  // Invisible, même loué par soi : l'invisibilité passe avant.
  const hidden = film({ available: 0 });
  rent(u, hidden);
  assert.deepEqual(codeOf(() => R.reserve(u, hidden, false)), { code: 'unavailable', message: "Ce film n'est pas disponible" });
  // Loué par soi, même déjà réservé (ligne posée à la main) : la location passe avant.
  const mine = film();
  rent(u, mine);
  db.prepare("INSERT INTO reservations (user_id, film_id) VALUES (?, ?)").run(u, mine);
  assert.deepEqual(codeOf(() => R.reserve(u, mine, false)), { code: 'own-rental', message: 'Vous louez déjà ce film.' });
  db.prepare('DELETE FROM reservations WHERE user_id = ?').run(u);
  // Déjà réservé, même à la limite : « déjà » passe avant.
  const busy = [fullyRented().f, fullyRented().f, fullyRented().f];
  for (const f of busy) R.reserve(u, f, false);
  assert.deepEqual(codeOf(() => R.reserve(u, busy[0], false)), { code: 'already', message: 'Vous avez déjà réservé ce film.' });
  // Un exemplaire libre, même à la limite : « libre » passe avant.
  assert.deepEqual(codeOf(() => R.reserve(u, film(), false)), {
    code: 'not-needed', message: 'Un exemplaire est libre : vous pouvez le louer tout de suite.',
  });
  // La limite : 3 en cours.
  assert.deepEqual(codeOf(() => R.reserve(u, fullyRented().f, false)), {
    code: 'limit', message: 'Vous avez déjà 3 réservations en cours. Annulez-en une pour réserver ce film.',
  });
  // Une tenue compte dans les 3 ; une tenue échue, non (traitée comme tombée partout).
  R.cancelReservation(u, busy[2]);
  const { f: held, rentals } = fullyRented();
  R.reserve(u, held, false);
  giveBack(rentals[0]);
  assert.deepEqual(R.advanceQueue(held), [u]);
  assert.equal(codeOf(() => R.reserve(u, fullyRented().f, false)).code, 'limit', 'tenue comptée');
  // Le titulaire d'une tenue : l'exemplaire est libre pour lui, mais « déjà » passe avant « libre ».
  assert.equal(R.freeCopiesFor(held, u), 1);
  assert.equal(codeOf(() => R.reserve(u, held, false)).code, 'already');
  db.prepare("UPDATE reservations SET held_until = datetime('now', '-1 minute') WHERE user_id = ? AND film_id = ?").run(u, held);
  assert.deepEqual(R.reserve(u, fullyRented().f, false), { rank: 1 }, 'tenue échue : plus comptée');
});

test('RÉSA: un admin dépasse la limite', () => {
  const admin = user(1);
  for (let i = 0; i < 5; i++) assert.deepEqual(R.reserve(admin, fullyRented().f, true), { rank: 1 });
  assert.equal(R.listReservations(admin).length, 5);
});

test('RÉSA: retour → le 1er tient 6 h, avis reservation-prete créé avec avisTexte', () => {
  const { f, rentals } = fullyRented();
  const a = user();
  const b = user();
  R.reserve(a, f, false);
  R.reserve(b, f, false);
  assert.deepEqual(R.advanceQueue(f), [], 'rien de rendu : personne servi');
  assert.deepEqual(N.listUnseenNotices(a), []);
  giveBack(rentals[0]);
  assert.deepEqual(R.advanceQueue(f), [a]);
  const r = row(a, f);
  assert.equal(r.state, 'tenue');
  assert.match(r.held_until, /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/, 'format des locations');
  assert.ok(Math.abs(hoursLeft(r.held_until) - 6) < 1 / 60, `6 h pleines (${hoursLeft(r.held_until)})`);
  assert.ok(r.notified_at, 'prévenu le');
  const [notice] = N.listUnseenNotices(a);
  assert.equal(notice.kind, 'reservation-prete');
  assert.equal(notice.filmId, f);
  assert.equal(notice.title, db.prepare('SELECT title FROM films WHERE id = ?').get(f).title);
  assert.equal(notice.body, avis(R.heldUntilText(r.held_until)));
  assert.deepEqual(N.listUnseenNotices(b), [], 'le 2e attend');
  // Ce qu'on en voit.
  assert.deepEqual(R.myReservationFor(f, a), { state: 'tenue', heldUntil: r.held_until });
  assert.deepEqual(R.myReservationFor(f, b), { state: 'en-file', rank: 1 });
  assert.deepEqual(R.filmHolds(f, a), [{ held_until: r.held_until, mine: true }]);
  assert.deepEqual(R.filmHolds(f, b), [{ held_until: r.held_until, mine: false }]);
  assert.deepEqual(R.filmHolds(f, null), [{ held_until: r.held_until, mine: false }]);
  // Le titulaire loue : réservation utilisée, plus de tenue.
  R.markUsed(a, f);
  assert.equal(row(a, f).state, 'utilisee');
  assert.equal(R.myReservationFor(f, a), null);
  assert.deepEqual(R.filmHolds(f, a), []);
});

test('RÉSA: stock 1, deux en file, un seul servi', () => {
  const { f, rentals } = fullyRented();
  const a = user();
  const b = user();
  R.reserve(a, f, false);
  R.reserve(b, f, false);
  giveBack(rentals[0]);
  // Deux avancements de suite (deux retours ou deux passages du nettoyage) : l'exemplaire n'est donné qu'une fois.
  assert.deepEqual(R.advanceQueue(f), [a]);
  assert.deepEqual(R.advanceQueue(f), []);
  assert.equal(row(b, f).state, 'en-file');
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM reservations WHERE film_id = ? AND state = 'tenue'").get(f).n, 1);
  assert.equal(N.listUnseenNotices(b).length, 0);
  // Deux exemplaires rendus d'un film à 2 exemplaires : chacun des deux premiers est servi.
  const two = fullyRented(2);
  const c = user();
  const d = user();
  const e = user();
  for (const u of [c, d, e]) R.reserve(u, two.f, false);
  two.rentals.forEach(giveBack);
  assert.deepEqual(R.advanceQueue(two.f), [c, d]);
  assert.equal(row(e, two.f).state, 'en-file');
});

test('RÉSA: tenue échue (held_until passé) → comptée tombée, le suivant servi avec 6 h pleines', () => {
  const { f, rentals } = fullyRented();
  const a = user();
  const b = user();
  R.reserve(a, f, false);
  R.reserve(b, f, false);
  giveBack(rentals[0]);
  R.advanceQueue(f);
  db.prepare("UPDATE reservations SET held_until = datetime('now', '-1 minute') WHERE user_id = ? AND film_id = ?").run(a, f);
  // Échue mais pas encore passée à `tombee` : déjà traitée comme tombée partout.
  assert.equal(R.myReservationFor(f, a), null);
  assert.deepEqual(R.filmHolds(f, b), []);
  assert.equal(R.freeCopiesFor(f, b), 1, 'exemplaire libre pour le suivant');
  assert.deepEqual(R.listReservations(a), []);
  // L'avancement suivant : tombée, et le suivant reçoit ses 6 h à partir de maintenant.
  assert.deepEqual(R.advanceQueue(f), [b]);
  assert.equal(row(a, f).state, 'tombee');
  const r = row(b, f);
  assert.equal(r.state, 'tenue');
  assert.ok(Math.abs(hoursLeft(r.held_until) - 6) < 1 / 60, `6 h pleines (${hoursLeft(r.held_until)})`);
  assert.equal(N.listUnseenNotices(b)[0].body, avis(R.heldUntilText(r.held_until)));
  // La file vide : à son échéance, l'exemplaire redevient libre pour tous.
  db.prepare("UPDATE reservations SET held_until = datetime('now', '-1 minute') WHERE user_id = ? AND film_id = ?").run(b, f);
  assert.deepEqual(R.advanceQueue(f), []);
  assert.equal(row(b, f).state, 'tombee');
  assert.equal(R.freeCopiesFor(f, null), 1);
});

test('RÉSA: annulation du titulaire → le suivant servi', () => {
  const { f, rentals } = fullyRented();
  const a = user();
  const b = user();
  R.reserve(a, f, false);
  R.reserve(b, f, false);
  giveBack(rentals[0]);
  R.advanceQueue(f);
  assert.equal(R.cancelReservation(a, f), true);
  assert.equal(row(a, f).state, 'annulee');
  assert.equal(row(b, f).state, 'tenue');
  assert.equal(N.listUnseenNotices(b)[0].kind, 'reservation-prete');
  // Idempotent : rien à annuler.
  assert.equal(R.cancelReservation(a, f), false);
  assert.equal(R.cancelReservation(user(), f), false);
  // Annuler puis réserver de nouveau : fin de file, comme un nouveau venu.
  const c = user();
  R.reserve(c, f, false);
  assert.equal(R.cancelReservation(c, f), true);
  const d = user();
  R.reserve(d, f, false);
  assert.deepEqual(R.reserve(c, f, false), { rank: 2 });
});

test('RÉSA: compte supprimé → sa réservation disparaît, file avancée au prochain appel', () => {
  const { f, rentals } = fullyRented();
  const a = user();
  const b = user();
  R.reserve(a, f, false);
  R.reserve(b, f, false);
  giveBack(rentals[0]);
  R.advanceQueue(f);
  db.prepare('DELETE FROM users WHERE id = ?').run(a);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM reservations WHERE user_id = ?').get(a).n, 0);
  assert.equal(R.freeCopiesFor(f, b), 1, 'sa tenue ne bloque plus rien');
  assert.deepEqual(R.advanceQueue(f), [b]);
  assert.equal(row(b, f).state, 'tenue');
  // Un film supprimé emporte ses réservations.
  const gone = fullyRented();
  R.reserve(b, gone.f, false);
  db.prepare('DELETE FROM rentals WHERE film_id = ?').run(gone.f);
  db.prepare('DELETE FROM films WHERE id = ?').run(gone.f);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM reservations WHERE film_id = ?').get(gone.f).n, 0);
});

test('RÉSA: heldUntilText = formatUntil de la borne', () => {
  for (const utc of ['2026-11-27 20:40:00', '2026-07-14 08:05:00', '2026-03-29 00:30:00', '2026-12-31 23:59:00',
    '2026-11-30 23:30:00', '2026-12-01 20:40:00', '2026-12-02 08:05:00']) {
    const ms = Date.parse(utc.replace(' ', 'T') + 'Z');
    assert.equal(R.heldUntilText(utc), K.formatUntil(ms, 'Europe/Paris'), utc);
    assert.equal(R.heldUntilText(utc), K.formatUntil(ms), `${utc} : formatUntil sans fuseau = Paris`);
  }
  // R4 : espaces insécables entre le jour et le mois, et entre « à » et l'heure ; « 1er » le premier du mois.
  assert.equal(R.heldUntilText('2026-11-27 20:40:00'), '27 novembre à 21:40');
  assert.equal(R.heldUntilText('2026-07-14 08:05:00'), '14 juillet à 10:05', 'heure d\'été');
  assert.equal(R.heldUntilText('2026-12-01 20:40:00'), '1er décembre à 21:40');
  assert.equal(R.heldUntilText('2026-11-30 23:30:00'), '1er décembre à 00:30', 'le 1er à Paris, la veille en UTC');
  assert.equal(R.heldUntilText('2026-12-02 08:05:00'), '2 décembre à 09:05');
});

test('RÉSA: freeCopiesFor ne retire pas sa propre tenue', () => {
  const { f, rentals } = fullyRented(2);
  const a = user();
  const b = user();
  R.reserve(a, f, false);
  R.reserve(b, f, false);
  giveBack(rentals[0]);
  assert.deepEqual(R.advanceQueue(f), [a]);
  // 2 exemplaires − 1 location − la tenue de a.
  assert.equal(R.freeCopiesFor(f, a), 1, 'sa tenue ne le prive pas');
  assert.equal(R.freeCopiesFor(f, b), 0);
  assert.equal(R.freeCopiesFor(f, null), 0);
  assert.equal(R.freeCopiesFor(999_999, a), 0, 'film inconnu');
  // Stock baissé sous le nombre de tenues : jamais négatif, aucune tenue retirée.
  db.prepare('UPDATE films SET stock = 0 WHERE id = ?').run(f);
  assert.equal(R.freeCopiesFor(f, b), 0);
  assert.deepEqual(R.advanceQueue(f), []);
  assert.equal(row(a, f).state, 'tenue');
});

test('RÉSA: listReservations — tenues d\'abord, puis par date, avec le rang', () => {
  const u = user();
  const first = fullyRented();
  const second = fullyRented();
  const ready = fullyRented();
  R.reserve(user(), second.f, false); // quelqu'un devant u sur ce film
  R.reserve(u, first.f, false);
  R.reserve(u, second.f, false);
  R.reserve(u, ready.f, false);
  giveBack(ready.rentals[0]);
  R.advanceQueue(ready.f);
  const items = R.listReservations(u);
  assert.deepEqual(items.map((i) => [i.filmId, i.state, i.rank]), [
    [ready.f, 'tenue', null], [first.f, 'en-file', 1], [second.f, 'en-file', 2],
  ]);
  const film0 = db.prepare('SELECT tmdb_id, title, poster_url FROM films WHERE id = ?').get(ready.f);
  assert.deepEqual(items[0], {
    filmId: ready.f, tmdbId: film0.tmdb_id, title: film0.title, posterUrl: film0.poster_url,
    state: 'tenue', rank: null, heldUntil: row(u, ready.f).held_until,
  });
  assert.equal(items[1].heldUntil, null);
  R.cancelReservation(u, first.f);
  assert.deepEqual(R.listReservations(u).map((i) => i.filmId), [ready.f, second.f], 'annulée : retirée');
});

test('RÉSA: un film rendu invisible ne sert pas la file', () => {
  const { f, rentals } = fullyRented();
  const a = user();
  R.reserve(a, f, false);
  db.prepare('UPDATE films SET is_available = 0 WHERE id = ?').run(f);
  giveBack(rentals[0]);
  assert.deepEqual(R.advanceQueue(f), [], 'pas de tenue sur un film qu\'on ne peut pas louer');
  assert.equal(row(a, f).state, 'en-file');
  db.prepare('UPDATE films SET is_available = 1 WHERE id = ?').run(f);
  assert.deepEqual(R.advanceQueue(f), [a]);
});

test('RÉSA: le 1er qui réserve de nouveau au moment du retour → « déjà », et il tient l\'exemplaire, avis compris', () => {
  const { f, rentals } = fullyRented();
  const a = user();
  R.reserve(a, f, false);
  giveBack(rentals[0]); // rendu, file pas encore avancée
  // Le refus ne défait pas l'avancement de la file : il tourne dans sa propre transaction, avant celle de reserve.
  assert.equal(codeOf(() => R.reserve(a, f, false)).code, 'already');
  const r = row(a, f);
  assert.equal(r.state, 'tenue');
  assert.ok(Math.abs(hoursLeft(r.held_until) - 6) < 1 / 60);
  const [notice] = N.listUnseenNotices(a);
  assert.equal(notice?.kind, 'reservation-prete');
  assert.equal(notice.body, avis(R.heldUntilText(r.held_until)));
});

test('RÉSA: une tenue échue ne s\'annule plus et ne s\'utilise plus (déjà tombée)', () => {
  const { f, rentals } = fullyRented();
  const a = user();
  R.reserve(a, f, false);
  giveBack(rentals[0]);
  assert.deepEqual(R.advanceQueue(f), [a]);
  db.prepare("UPDATE reservations SET held_until = datetime('now', '-1 minute') WHERE user_id = ? AND film_id = ?").run(a, f);
  assert.equal(R.cancelReservation(a, f), false, 'rien à annuler');
  assert.equal(row(a, f).state, 'tenue', 'laissée à l\'avancement suivant, qui la fera tomber');
  R.markUsed(a, f);
  assert.equal(row(a, f).state, 'tenue', 'markUsed ne l\'attrape pas non plus');
  assert.deepEqual(R.advanceQueue(f), []);
  assert.equal(row(a, f).state, 'tombee');
});

// R1 (revue finale) : un avis « reservation-prete » ne survit pas à sa réservation. Il est marqué vu, dans la même
// transaction, quand elle tombe, est utilisée ou annulée — sinon la borne dirait « prête » pour un exemplaire perdu.
const readyNotices = (u, f) => N.listUnseenNotices(u).filter((n) => n.kind === 'reservation-prete' && n.filmId === f);
/** Un film rendu à `a`, premier de la file (et `b` derrière lui s'il est donné) : `a` tient l'exemplaire, avis compris. */
const heldBy = (a, b = null) => {
  const { f, rentals } = fullyRented();
  R.reserve(a, f, false);
  if (b !== null) R.reserve(b, f, false);
  giveBack(rentals[0]);
  assert.deepEqual(R.advanceQueue(f), [a]);
  assert.equal(readyNotices(a, f).length, 1, 'avis créé');
  return f;
};

test('RÉSA R1: tenue échue → l\'avis reservation-prete n\'est plus listé', () => {
  const a = user();
  const b = user();
  const f = heldBy(a, b);
  const other = heldBy(a); // un autre film tenu par le même compte : son avis reste
  db.prepare("UPDATE reservations SET held_until = datetime('now', '-1 minute') WHERE user_id = ? AND film_id = ?").run(a, f);
  assert.deepEqual(R.advanceQueue(f), [b]);
  assert.equal(row(a, f).state, 'tombee');
  assert.deepEqual(readyNotices(a, f), [], 'avis périmé retiré');
  assert.equal(readyNotices(a, other).length, 1, 'l\'avis d\'un autre film reste');
  assert.equal(readyNotices(b, f).length, 1, 'le suivant reçoit le sien');
});

test('RÉSA R1: location par le titulaire (markUsed) → l\'avis n\'est plus listé', () => {
  const a = user();
  const f = heldBy(a);
  R.markUsed(a, f);
  assert.equal(row(a, f).state, 'utilisee');
  assert.deepEqual(readyNotices(a, f), []);
});

test('RÉSA R1: annulation → l\'avis n\'est plus listé ; celui du suivant, servi aussitôt, l\'est', () => {
  const a = user();
  const b = user();
  const f = heldBy(a, b);
  assert.equal(R.cancelReservation(a, f), true);
  assert.equal(row(a, f).state, 'annulee');
  assert.deepEqual(readyNotices(a, f), []);
  assert.equal(readyNotices(b, f).length, 1);
});

test('RÉSA R1: une NOUVELLE tenue plus tard recrée bien un avis', () => {
  const a = user();
  const f = heldBy(a);
  db.prepare("UPDATE reservations SET held_until = datetime('now', '-1 minute') WHERE user_id = ? AND film_id = ?").run(a, f);
  assert.deepEqual(R.advanceQueue(f), []);
  assert.deepEqual(readyNotices(a, f), [], 'tombée : avis retiré');
  // L'exemplaire, libre, est loué par un autre ; a réserve de nouveau et le retrouve au retour.
  const renter = rent(user(), f);
  assert.deepEqual(R.reserve(a, f, false), { rank: 1 });
  giveBack(renter);
  assert.deepEqual(R.advanceQueue(f), [a]);
  const notices = readyNotices(a, f);
  assert.equal(notices.length, 1, 'un avis, le nouveau');
  assert.equal(notices[0].body, avis(R.heldUntilText(row(a, f).held_until)));
});

test('RÉSA: freeCopiesFor compte, sans écrire, la file qui passerait avant le visiteur', () => {
  // Une copie revenue (location close sans avancement de la file : nettoyage pas encore passé), deux en file.
  const { f, rentals } = fullyRented();
  const a = user();
  const b = user();
  R.reserve(a, f, false);
  R.reserve(b, f, false);
  giveBack(rentals[0]);
  const passant = user();
  const states = () => db.prepare('SELECT user_id, state, held_until FROM reservations WHERE film_id = ? ORDER BY id').all(f);
  const before = states();
  assert.equal(R.freeCopiesFor(f, passant), 0, 'passant : la file passe avant lui');
  assert.equal(R.freeCopiesFor(f, null), 0, 'invité : de même');
  assert.equal(R.freeCopiesFor(f, a), 1, 'le 1er de la file : la copie est pour lui');
  assert.equal(R.freeCopiesFor(f, b), 0, 'le 2e, une seule copie revenue : rien');
  assert.deepEqual(states(), before, 'aucune écriture');
  assert.deepEqual(N.listUnseenNotices(a), []);
  // Après advanceQueue : mêmes réponses (la tenue de a remplace sa place en tête de file).
  assert.deepEqual(R.advanceQueue(f), [a]);
  assert.equal(R.freeCopiesFor(f, passant), 0);
  assert.equal(R.freeCopiesFor(f, null), 0);
  assert.equal(R.freeCopiesFor(f, a), 1);
  assert.equal(R.freeCopiesFor(f, b), 0);
  // Deux copies revenues sur un film à deux exemplaires, trois en file : les deux premiers ont chacun la leur.
  const two = fullyRented(2);
  const [c, d, e] = [user(), user(), user()];
  for (const u of [c, d, e]) R.reserve(u, two.f, false);
  two.rentals.forEach(giveBack);
  assert.deepEqual([c, d, e, null].map((u) => R.freeCopiesFor(two.f, u)), [2, 1, 0, 0],
    'c : 2 copies − 0 devant ; d : 2 − 1 devant ; e : 2 − 2 devant');
  R.advanceQueue(two.f);
  assert.deepEqual([c, d, e, null].map((u) => R.freeCopiesFor(two.f, u)), [1, 1, 0, 0], 'servis : chacun sa tenue');
});
