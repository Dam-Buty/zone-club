import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { registerHooks } from 'node:module';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';

// Réserver un film loué (spec 2026-11-30-borne-commandes-reservations, § 8.3 : jamais un exemplaire donné à deux
// personnes). `rentFilm` (lib/rentals.ts) revérifie les exemplaires libres DANS sa transaction, parce que la création
// des liens de lecture est asynchrone : pendant qu'elle tourne, un retour peut donner l'exemplaire au premier de la
// file. Ce test arrête `createRentalSymlinks` sur une promesse qu'il tient lui-même et joue ce retour pendant l'attente
// (R2 de la revue finale). Fichier à part : `./symlinks` y est remplacé pour lib/rentals.ts.

/** Le faux module des liens : `createRentalSymlinks` attend `liens.hold` s'il est posé, et le signale par `liens.reached`. */
const FAKE_SYMLINKS = `
export const isDirectMediaUrl = (v) => !!v && /^(https?:\\/\\/|\\/)/.test(v);
export const getStreamingUrl = (uuid, filename) => '/liens/' + uuid + '/' + filename;
export const createRentalSymlinks = () => globalThis.__liens.create();
export const deleteRentalSymlinks = async (uuid) => { globalThis.__liens.deleted.push(uuid); };
`;

const liens = {
  count: 0,
  /** Promesse que le prochain appel de createRentalSymlinks attendra (une seule fois). */
  hold: null,
  /** Appelée avec l'uuid quand l'appel retenu commence à attendre. */
  reached: null,
  deleted: [],
  create() {
    const uuid = `lien-${++this.count}`;
    const wait = this.hold;
    this.hold = null;
    if (!wait) return Promise.resolve({ uuid });
    this.reached?.(uuid);
    return wait.then(() => ({ uuid }));
  },
};
globalThis.__liens = liens;

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === './radarr' && context.parentURL?.endsWith('/lib/films.ts')) {
      return { url: 'data:text/javascript,export const addMovie = () => { throw new Error("Radarr hors test"); };', shortCircuit: true };
    }
    if (specifier === './symlinks' && context.parentURL?.endsWith('/lib/rentals.ts')) {
      return { url: `data:text/javascript,${encodeURIComponent(FAKE_SYMLINKS)}`, shortCircuit: true };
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

const TMP = mkdtempSync(path.join(tmpdir(), 'zone-reservations-course-'));
const MEDIA = path.join(TMP, 'films');
mkdirSync(path.join(MEDIA, 'Film (2001)'), { recursive: true });
writeFileSync(path.join(MEDIA, 'Film (2001)', 'vf.mp4'), 'vf');
writeFileSync(path.join(MEDIA, 'Film (2001)', 'vo.mp4'), 'vo');
// Lus au chargement des modules : posés avant l'import.
Object.assign(process.env, { DATABASE_PATH: ':memory:', MEDIA_FILMS_PATH: MEDIA, SYMLINKS_PATH: path.join(TMP, 'liens') });
delete process.env.FORCED_RENTAL_VIDEO_URL;
delete process.env.FORCED_RENTAL_FILE_PATH;
const R = await import('../../lib/rentals.ts');
const Q = await import('../../lib/reservations.ts');
const { db } = await import('../../lib/db.ts');
after(() => rmSync(TMP, { recursive: true, force: true }));

let seq = 0;
const user = (credits = 10) => Number(db.prepare(
  "INSERT INTO users (username, password_hash, recovery_phrase_hash, credits) VALUES (?, 'x', 'y', ?)",
).run(`client-${++seq}`, credits).lastInsertRowid);
const film = () => Number(db.prepare(`
  INSERT INTO films (tmdb_id, title, is_available, runtime, release_year, stock,
                     file_path_vf_transcoded, file_path_vo_transcoded)
  VALUES (?, ?, 1, 156, 1968, 1, 'Film (2001)/vf.mp4', 'Film (2001)/vo.mp4')
`).run(1000 + ++seq, `Film ${seq}`).lastInsertRowid);
const credits = (u) => db.prepare('SELECT credits FROM users WHERE id = ?').get(u).credits;
const row = (u, f) => db.prepare(
  'SELECT * FROM reservations WHERE user_id = ? AND film_id = ? ORDER BY id DESC LIMIT 1',
).get(u, f);
const rentalsOf = (u, f) => db.prepare('SELECT COUNT(*) AS n FROM rentals WHERE user_id = ? AND film_id = ?').get(u, f).n;

test('RÉSA+LOC R2: l\'exemplaire donné à la file pendant la création des liens → le passant est refusé dans la transaction', async () => {
  const f = film(); // un seul exemplaire, libre
  const [a, b, passant] = [user(), user(), user()];
  const before = credits(passant);

  // Le passant passe les vérifications d'avant (un exemplaire libre), puis s'arrête dans createRentalSymlinks.
  let release;
  liens.hold = new Promise((resolve) => { release = resolve; });
  const reached = new Promise((resolve) => { liens.reached = resolve; });
  const pending = R.rentFilm(passant, f).then(() => null, (err) => err);
  const passantUuid = await reached;

  // Pendant l'attente : A loue la K7, B se met en file, A la rend et la file sert B.
  await R.rentFilm(a, f);
  assert.deepEqual(Q.reserve(b, f, false), { rank: 1 });
  await R.returnFilm(a, f);
  const held = row(b, f);
  assert.equal(held.state, 'tenue', 'B tient l\'exemplaire');

  // Les liens du passant arrivent : la revérification dans la transaction le refuse.
  release();
  const err = await pending;
  assert.ok(err instanceof Error, 'le passant ne loue pas');
  assert.equal(err.message, `Réservé pour un autre membre jusqu'au ${Q.heldUntilText(held.held_until)}.`, 'refusLocation');
  assert.equal(credits(passant), before, 'crédits inchangés');
  assert.equal(rentalsOf(passant, f), 0, 'aucune location créée');
  assert.ok(liens.deleted.includes(passantUuid), 'ses liens sont supprimés (deleteRentalSymlinks)');
  assert.equal(row(b, f).state, 'tenue', 'B tient toujours l\'exemplaire');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM rentals WHERE film_id = ? AND is_active = 1').get(f).n, 0);
});
