import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';

// Le titre et le statut Discord sont calculés depuis `films.duration_sec` ; ffmpeg, lui, joue les
// vrais fichiers. Tant que la durée cachée est fausse, les deux dérivent : le 20/12/2026 la chaîne
// incrustait « Le Silence des agneaux » sur Casablanca (durée DB de The Revenant : 2259 s pour un
// fichier de 9393 s, 3 h d'écart cumulé sur un tour). `duration_sec` est un cache : il doit être
// relu sur le fichier à chaque boot, y compris quand il a déjà une valeur.

const ROOT = join(fileURLToPath(new URL('.', import.meta.url)), '..', '..');
const work = mkdtempSync(join(tmpdir(), 'cinema-playlist-'));
const filmsRoot = join(work, 'films');
mkdirSync(join(filmsRoot, 'Film A'), { recursive: true });
mkdirSync(join(filmsRoot, 'Film B'), { recursive: true });

function makeMp4(path, seconds) {
  execFileSync('ffmpeg', [
    '-v', 'error', '-y', '-f', 'lavfi', '-i', `testsrc=duration=${seconds}:size=64x64:rate=5`,
    '-c:v', 'mpeg4', path,
  ]);
}

makeMp4(join(filmsRoot, 'Film A', 'vf.mp4'), 3);
makeMp4(join(filmsRoot, 'Film B', 'vf.mp4'), 2);

const dbPath = join(work, 'zone.db');
const seed = new Database(dbPath);
seed.exec(`
  CREATE TABLE films (
    id INTEGER PRIMARY KEY,
    title TEXT,
    release_year INTEGER,
    file_path_vf_transcoded TEXT,
    duration_sec REAL
  );
`);
const insert = seed.prepare(
  'INSERT INTO films (id, title, release_year, file_path_vf_transcoded, duration_sec) VALUES (?, ?, ?, ?, ?)',
);
// 1 : durée en cache fausse (le cas The Revenant) → doit être recalée sur le fichier (3 s)
insert.run(1, 'Film A', 1991, 'Film A/vf.mp4', 1.234);
// 2 : durée juste → pas de réécriture
insert.run(2, 'Film B', 2001, 'Film B/vf.mp4', 2);
// 3 : fichier absent → ignorée de la playlist, sa ligne DB reste intacte
insert.run(3, 'Film disparu', 1999, 'Absent/vf.mp4', 5000);
// 4 : aucune durée en cache → sondée et écrite
insert.run(4, 'Film sans cache', 1980, 'Film A/vf.mp4', null);
seed.close();

process.env.DATABASE_PATH = dbPath;
process.env.FILMS_ROOT = filmsRoot;
process.env.PLAYLIST_START = '2026-01-01';

const { loadPlaylist, durationToStore, DURATION_REWRITE_EPSILON_SEC } =
  await import('../../cinema-stream/src/playlist.ts');

after(() => rmSync(work, { recursive: true, force: true }));

test('durationToStore : la durée du fichier fait foi, le bruit de ffprobe est ignoré', () => {
  // une valeur en cache fausse est remplacée (The Revenant : 2259 s en DB, 9393 s réels)
  assert.equal(durationToStore(2259.232, 9393.1), 9393.1);
  // absente : on écrit la valeur sondée
  assert.equal(durationToStore(null, 7111.557), 7111.557);
  // à quelques millisecondes : on ne touche pas à la ligne
  assert.equal(durationToStore(7111.557, 7111.557 + DURATION_REWRITE_EPSILON_SEC / 2), null);
  assert.equal(durationToStore(7111.557, 7111.557), null);
});

test('loadPlaylist re-sonde tous les fichiers et corrige les durées fausses en DB', async () => {
  const state = await loadPlaylist();

  const byId = new Map(state.films.map((f) => [f.id, f]));
  // le fichier absent est écarté, les trois autres sont là, dans l'ordre des id
  assert.deepEqual(state.films.map((f) => f.id), [1, 2, 4]);
  assert.equal(byId.get(1).durationSec, 3);
  assert.equal(byId.get(2).durationSec, 2);
  assert.equal(byId.get(4).durationSec, 3);
  assert.equal(state.totalSec, 8);

  const check = new Database(dbPath, { readonly: true });
  const durs = Object.fromEntries(
    check.prepare('SELECT id, duration_sec FROM films').all().map((r) => [r.id, r.duration_sec]),
  );
  check.close();
  assert.equal(durs[1], 3, 'la durée fausse (1,234 s) est recalée sur le fichier');
  assert.equal(durs[2], 2, 'une durée juste est laissée telle quelle');
  assert.equal(durs[4], 3, 'une durée absente est sondée puis écrite');
  assert.equal(durs[3], 5000, 'un fichier illisible ne touche pas sa ligne');
});

test('le bot relit la playlist à chaque tour au lieu de la figer au boot', () => {
  // Figée au boot, la liste du bot divergeait de celle de cinema-stream dès que celui-ci
  // redémarrait (films et durées recalées) : le statut annonçait un autre film que l'image.
  const src = readFileSync(join(ROOT, 'zone-discord-bot/src/index.ts'), 'utf8');
  const refresh = src.slice(src.indexOf('setInterval('));
  assert.ok(refresh.length > 0, 'le tour de rafraîchissement existe');
  assert.match(
    refresh,
    /loadPlaylist\(\s*\{\s*silent:\s*true\s*\}\s*\)/,
    'loadPlaylist est rappelé dans le setInterval, sans spammer le log',
  );
  // le silence est porté par playlist.ts : loadPlaylist({ silent }) n'écrit rien
  const playlistSrc = readFileSync(join(ROOT, 'zone-discord-bot/src/playlist.ts'), 'utf8');
  assert.match(playlistSrc, /if \(!silent\) \{\s*console\.log\(/);
});
