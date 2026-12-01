import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { registerHooks } from 'node:module';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';

// Réserver un film loué (spec 2026-11-30-borne-commandes-reservations, § 8) : la file branchée sur la location, le
// retour, le nettoyage, le stock et le statut de la fiche (lib/rentals.ts exécuté sur une base en mémoire), plus les
// routes en analyse statique. La file elle-même est couverte par reservations.test.mjs. Le temps qui passe est simulé
// en écrivant des échéances dans le passé.

// Même crochet que rentals-unplayable.test.mjs : imports relatifs sans extension, lib/radarr.ts remplacé.
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === './radarr' && context.parentURL?.endsWith('/lib/films.ts')) {
      return { url: 'data:text/javascript,export const addMovie = () => { throw new Error("Radarr hors test"); };', shortCircuit: true };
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

const TMP = mkdtempSync(path.join(tmpdir(), 'zone-reservations-'));
const MEDIA = path.join(TMP, 'films');
const LINKS = path.join(TMP, 'liens');
mkdirSync(path.join(MEDIA, 'Film (2001)'), { recursive: true });
mkdirSync(LINKS);
writeFileSync(path.join(MEDIA, 'Film (2001)', 'vf.mp4'), 'vf');
writeFileSync(path.join(MEDIA, 'Film (2001)', 'vo.mp4'), 'vo');
// Lus au chargement des modules : posés avant l'import.
Object.assign(process.env, { DATABASE_PATH: ':memory:', MEDIA_FILMS_PATH: MEDIA, SYMLINKS_PATH: LINKS });
delete process.env.FORCED_RENTAL_VIDEO_URL;
delete process.env.FORCED_RENTAL_FILE_PATH;
const R = await import('../../lib/rentals.ts');
const Q = await import('../../lib/reservations.ts');
const N = await import('../../lib/notices.ts');
const F = await import('../../lib/films.ts');
const { RENTAL_COSTS } = await import('../../src/types/index.ts');
const { db } = await import('../../lib/db.ts');
after(() => rmSync(TMP, { recursive: true, force: true }));

let seq = 0;
const user = (credits = 10) => Number(db.prepare(
  "INSERT INTO users (username, password_hash, recovery_phrase_hash, credits) VALUES (?, 'x', 'y', ?)",
).run(`client-${++seq}`, credits).lastInsertRowid);
const film = ({ stock = 1 } = {}) => Number(db.prepare(`
  INSERT INTO films (tmdb_id, title, is_available, runtime, release_year, stock,
                     file_path_vf_transcoded, file_path_vo_transcoded)
  VALUES (?, ?, 1, 156, 1968, ?, 'Film (2001)/vf.mp4', 'Film (2001)/vo.mp4')
`).run(1000 + ++seq, `Film ${seq}`, stock).lastInsertRowid);
const credits = (u) => db.prepare('SELECT credits FROM users WHERE id = ?').get(u).credits;
const row = (u, f) => db.prepare(
  'SELECT * FROM reservations WHERE user_id = ? AND film_id = ? ORDER BY id DESC LIMIT 1',
).get(u, f);
const rentalsOf = (u, f) => db.prepare('SELECT COUNT(*) AS n FROM rentals WHERE user_id = ? AND film_id = ?').get(u, f).n;
/** La location en cours de `u` arrive à échéance sans que le nettoyage soit passé. */
const expire = (u, f) => db.prepare(
  "UPDATE rentals SET expires_at = datetime('now', '-1 minute') WHERE user_id = ? AND film_id = ? AND is_active = 1",
).run(u, f);
const refus = (heure) => `Réservé pour un autre membre jusqu'au ${heure}.`;
const avis = (heure) => `Votre réservation est prête : louez-le avant le ${heure}. Passé ce délai, il passera au suivant.`;
/** Un film dont tous les exemplaires sont loués (par de vraies locations), et la file qui l'attend. */
async function rentedOut({ stock = 1, queue = 1 } = {}) {
  const f = film({ stock });
  const renters = [];
  for (let i = 0; i < stock; i++) {
    const r = user();
    await R.rentFilm(r, f);
    renters.push(r);
  }
  const waiting = [];
  for (let i = 0; i < queue; i++) {
    const w = user();
    Q.reserve(w, f, false);
    waiting.push(w);
  }
  return { f, renters, waiting };
}

test('RÉSA+LOC: un passant ne loue pas l\'exemplaire d\'une location expirée quand la file attend', async () => {
  const { f, renters: [x], waiting: [a] } = await rentedOut();
  expire(x, f); // la K7 n'est plus louée, le nettoyage n'est pas encore passé
  const passant = user();
  const before = credits(passant);
  // La fiche ne la lui montre pas libre (sans rien écrire) ; le premier de la file, si.
  assert.equal(R.getFilmRentalStatus(f, passant).available_copies, 0);
  assert.equal(R.getFilmRentalStatus(f, null).is_rented, true);
  assert.equal(R.getFilmRentalStatus(f, a).available_copies, 1);
  assert.equal(row(a, f).state, 'en-file', 'le statut n\'écrit rien');
  // rentFilm avance la file d'abord : l'exemplaire va au premier de la file, et le passant est refusé.
  const err = await R.rentFilm(passant, f).then(() => null, (e) => e);
  const held = row(a, f);
  assert.equal(held.state, 'tenue');
  assert.equal(err?.message, refus(Q.heldUntilText(held.held_until)));
  assert.equal(credits(passant), before, 'aucun crédit débité');
  assert.equal(rentalsOf(passant, f), 0, 'aucune location');
  assert.equal(N.listUnseenNotices(a)[0]?.body, avis(Q.heldUntilText(held.held_until)), 'le premier est prévenu');
});

test('RÉSA+LOC: le titulaire loue → réservation utilisee, crédits débités', async () => {
  const { f, renters: [x], waiting: [a, b] } = await rentedOut({ queue: 2 });
  await R.returnFilm(x, f);
  assert.equal(row(a, f).state, 'tenue');
  assert.equal(N.listUnseenNotices(a).filter((n) => n.filmId === f).length, 1, 'prévenu');
  const before = credits(a);
  const rental = await R.rentFilm(a, f);
  assert.equal(rental.film_id, f);
  assert.equal(rental.user_id, a);
  assert.equal(row(a, f).state, 'utilisee');
  assert.deepEqual(N.listUnseenNotices(a).filter((n) => n.filmId === f), [], 'R1 : loué, l\'avis « prête » n\'est plus montré');
  assert.equal(before - credits(a), RENTAL_COSTS[F.getFilmTier(F.getFilmById(f))], 'le prix de la location, comme sans réservation');
  assert.equal(row(b, f).state, 'en-file', 'le suivant attend toujours');
  assert.equal(Q.freeCopiesFor(f, b), 0);
  assert.deepEqual(Q.filmHolds(f, null), [], 'plus de tenue');
});

test('RÉSA+LOC: un autre est refusé avec refusLocation', async () => {
  // Deux exemplaires tenus par a et c : le refus donne l'échéance la plus proche.
  const { f, renters, waiting: [a, c, b] } = await rentedOut({ stock: 2, queue: 3 });
  for (const x of renters) await R.returnFilm(x, f);
  assert.equal(row(a, f).state, 'tenue');
  assert.equal(row(c, f).state, 'tenue');
  db.prepare("UPDATE reservations SET held_until = datetime('now', '+2 hours') WHERE user_id = ? AND film_id = ?").run(c, f);
  const earliest = row(c, f).held_until;
  const before = credits(b);
  await assert.rejects(R.rentFilm(b, f), { message: refus(Q.heldUntilText(earliest)) }, '3e de la file');
  const passant = user();
  await assert.rejects(R.rentFilm(passant, f), { message: refus(Q.heldUntilText(earliest)) }, 'hors de la file');
  assert.equal(credits(b), before);
  assert.equal(rentalsOf(b, f) + rentalsOf(passant, f), 0);
  assert.equal(row(b, f).state, 'en-file', 'sa place est gardée');
  // Sans tenue, le refus du stock reste celui d'avant.
  const plein = (await rentedOut({ queue: 0 })).f;
  await assert.rejects(R.rentFilm(user(), plein), /^Error: Toutes les copies sont louées/);
});

test('RÉSA+LOC: returnFilm sert la file', async () => {
  const { f, renters: [x], waiting: [a, b] } = await rentedOut({ queue: 2 });
  const result = await R.returnFilm(x, f);
  assert.equal(typeof result.earlyReturnCredit, 'boolean');
  const held = row(a, f);
  assert.equal(held.state, 'tenue');
  assert.equal(N.listUnseenNotices(a)[0]?.body, avis(Q.heldUntilText(held.held_until)));
  assert.equal(row(b, f).state, 'en-file');
  assert.deepEqual(N.listUnseenNotices(b), []);
});

test('RÉSA+LOC: nettoyage → location expirée et tenue échue servent le suivant', async () => {
  // Une location expirée : le nettoyage la clôt et sert le premier de la file.
  const one = await rentedOut();
  expire(one.renters[0], one.f);
  await R.cleanupExpiredRentals();
  assert.equal(db.prepare('SELECT is_active FROM rentals WHERE user_id = ? AND film_id = ?').get(one.renters[0], one.f).is_active, 0);
  assert.equal(row(one.waiting[0], one.f).state, 'tenue');
  // Une tenue échue, sans aucune location expirée sur ce film : le nettoyage la fait tomber et sert le suivant.
  const two = await rentedOut({ queue: 2 });
  const [a, b] = two.waiting;
  await R.returnFilm(two.renters[0], two.f);
  db.prepare("UPDATE reservations SET held_until = datetime('now', '-1 minute') WHERE user_id = ? AND film_id = ?").run(a, two.f);
  await R.cleanupExpiredRentals();
  assert.equal(row(a, two.f).state, 'tombee');
  const held = row(b, two.f);
  assert.equal(held.state, 'tenue');
  assert.equal(N.listUnseenNotices(b)[0]?.body, avis(Q.heldUntilText(held.held_until)));
  // Un film rendu invisible : sa tenue échue tombe quand même, personne n'est servi.
  const three = await rentedOut({ queue: 2 });
  await R.returnFilm(three.renters[0], three.f);
  db.prepare("UPDATE reservations SET held_until = datetime('now', '-1 minute') WHERE user_id = ? AND film_id = ?").run(three.waiting[0], three.f);
  db.prepare('UPDATE films SET is_available = 0 WHERE id = ?').run(three.f);
  await R.cleanupExpiredRentals();
  assert.equal(row(three.waiting[0], three.f).state, 'tombee');
  assert.equal(row(three.waiting[1], three.f).state, 'en-file');
});

test('RÉSA+LOC: stock 1 → 2 sert la file ; 2 → 1 ne retire aucune tenue', async () => {
  const { f, waiting: [a, b] } = await rentedOut({ queue: 2 });
  // Ce que fait la route du stock : setFilmStock, puis advanceQueue.
  F.setFilmStock(f, 2);
  assert.deepEqual(Q.advanceQueue(f), [a]);
  assert.equal(row(a, f).state, 'tenue');
  assert.equal(row(b, f).state, 'en-file');
  F.setFilmStock(f, 1);
  assert.deepEqual(Q.advanceQueue(f), []);
  assert.equal(row(a, f).state, 'tenue', 'tenue gardée');
  assert.equal(row(b, f).state, 'en-file', 'personne de plus servi');
  assert.equal(Q.freeCopiesFor(f, b), 0);
  assert.equal(Q.freeCopiesFor(f, a), 0, 'stock 1 − 1 location : rien de libre, même pour le titulaire');
  // La nouveauté change aussi le stock (2 exemplaires) : la route avance la file après elle aussi.
  F.setFilmNouveaute(f, true);
  assert.deepEqual(Q.advanceQueue(f), [], 'stock 2 − 1 location − 1 tenue');
});

test('RÉSA+LOC: statut — holds, my_reservation, available_copies pour le titulaire et pour un autre', async () => {
  const { f, renters: [x], waiting: [a, b] } = await rentedOut({ queue: 2 });
  const enFile = R.getFilmRentalStatus(f, a);
  assert.deepEqual(enFile.my_reservation, { state: 'en-file', rank: 1 });
  assert.deepEqual(R.getFilmRentalStatus(f, b).my_reservation, { state: 'en-file', rank: 2 });
  assert.deepEqual(enFile.holds, []);
  assert.equal(enFile.available_copies, 0);
  assert.equal(enFile.is_rented, true);
  await R.returnFilm(x, f);
  const heldUntil = row(a, f).held_until;
  // Le titulaire : l'exemplaire est libre pour lui.
  const mine = R.getFilmRentalStatus(f, a);
  assert.equal(mine.available_copies, 1);
  assert.equal(mine.is_rented, false);
  assert.deepEqual(mine.holds, [{ held_until: heldUntil, mine: true }]);
  assert.deepEqual(mine.my_reservation, { state: 'tenue', held_until: heldUntil });
  assert.equal(mine.stock, 1);
  assert.equal(mine.active_rentals, 0);
  assert.deepEqual(mine.active_returns, []);
  // Un autre de la file, et un visiteur : rien de libre, la tenue est montrée sans identifiant de compte.
  for (const [who, reservation] of [[b, { state: 'en-file', rank: 1 }], [null, null], [user(), null]]) {
    const other = R.getFilmRentalStatus(f, who);
    assert.equal(other.available_copies, 0, String(who));
    assert.equal(other.is_rented, true);
    assert.deepEqual(other.holds, [{ held_until: heldUntil, mine: false }]);
    assert.deepEqual(other.my_reservation, reservation);
    assert.equal(other.earliest_return, undefined, 'aucune location en cours');
  }
});

// ── Routes et branchements (analyse statique) ─────────────────────────────────────────────────────────────────────

const root = path.resolve(import.meta.dirname, '../..');
const read = (p) => readFileSync(path.resolve(root, p), 'utf8');
const ROUTE_RESA = 'app/api/reservations/[filmId]/route.ts';
const ROUTE_MINE = 'app/api/me/reservations/route.ts';

test('RÉSA+LOC: les trois routes lisent la session et répondent 401 sans elle', () => {
  const resa = read(ROUTE_RESA);
  for (const method of ['POST', 'DELETE']) {
    const start = resa.indexOf(`export async function ${method}(`);
    assert.ok(start !== -1, `${method} absent`);
    const next = resa.indexOf('export async function', start + 1);
    const body = resa.slice(start, next === -1 ? undefined : next);
    assert.match(body, /getUserFromSession\(/, `${method} : session non lue`);
    assert.match(body, /if \(!user\)/, `${method} : pas de garde`);
    assert.match(body, /status:\s*401/, `${method} : pas de 401`);
  }
  const mine = read(ROUTE_MINE);
  assert.match(mine, /export async function GET\(/);
  assert.match(mine, /getUserFromSession\(/);
  assert.match(mine, /status:\s*401/);
  assert.match(mine, /items:\s*listReservations\(user\.id\)/);
});

test('RÉSA+LOC: isAdmin lu en base (utilisateur de la session), jamais dans le corps ; codes traduits', () => {
  const src = read(ROUTE_RESA);
  assert.match(src, /reserve\(user\.id, filmId, !!user\.is_admin\)/, 'is_admin de la ligne users (getUserById)');
  assert.doesNotMatch(src, /request\.json\(|\.json\(\)\s*\.catch|searchParams/, 'aucun corps ni paramètre lu');
  assert.doesNotMatch(src, /isAdmin/);
  assert.match(src, /instanceof ReservationError/);
  assert.match(src, /code === 'not-found' \? 404 : 400/);
  assert.match(src, /code:\s*err\.code/);
  assert.match(src, /cancelReservation\(user\.id, filmId\)/);
  assert.match(src, /ok:\s*true/);
});

test('RÉSA+LOC: le stock et la visibilité changés par l\'admin servent la file', () => {
  const aisle = read('app/api/admin/films/[filmId]/aisle/route.ts');
  assert.match(aisle, /advanceQueue\(filmId\)/);
  assert.ok(aisle.indexOf('advanceQueue(') > aisle.indexOf('setFilmStock('), 'après setFilmStock');
  assert.ok(aisle.indexOf('advanceQueue(') > aisle.indexOf('setFilmNouveaute('), 'après setFilmNouveaute (qui change le stock)');
  const avail = read('app/api/admin/films/[filmId]/availability/route.ts');
  // Deux try/catch distincts, le second pour la file : un avis des commandes qui échoue ne l'empêche pas.
  assert.match(avail,
    /try \{\s*notifyRequestersOfFilm\(filmId\);\s*\} catch \(err\) \{[^}]*\}\s*try \{\s*advanceQueue\(filmId\);\s*\} catch \(err\) \{\s*console\.warn\('\[réservations\] file non avancée'/);
});

test('RÉSA+LOC R8: la création de la table reservations n\'avale plus son erreur en silence', () => {
  const src = read('lib/db.ts');
  const start = src.indexOf('CREATE TABLE IF NOT EXISTS reservations');
  assert.ok(start !== -1);
  const block = src.slice(start, src.indexOf('export default db', start));
  // Convention du fichier pour une migration qui compte (exemplaires, demandeurs) : journalisée, sans arrêter le démarrage.
  assert.match(block, /\} catch \(e\) \{\s*console\.error\("\[réservations\] table non créée :", e\);\s*\}/);
  assert.ok(!block.includes('catch { /* idempotent'), 'plus de catch muet');
});

test('RÉSA+LOC: client — reservations.reserve / cancel / list et les champs du statut', () => {
  const src = read('src/api/index.ts');
  assert.match(src, /export const reservations = \{/);
  assert.match(src, /async reserve\(filmId: number\): Promise<\{ rank: number \}>/);
  assert.match(src, /`\/api\/reservations\/\$\{filmId\}`, \{ method: 'POST' \}/);
  assert.match(src, /`\/api\/reservations\/\$\{filmId\}`, \{ method: 'DELETE' \}/);
  assert.match(src, /async list\(\): Promise<ReservationItem\[\]>/);
  assert.match(src, /'\/api\/me\/reservations'/);
  assert.match(src, /holds: \{ held_until: string; mine: boolean \}\[\];/);
  assert.match(src, /my_reservation: \{ state: 'en-file'; rank: number \} \| \{ state: 'tenue'; held_until: string \} \| null;/);
});
