import Database from "better-sqlite3";
import ffmpeg from "fluent-ffmpeg";
import { join } from "node:path";
import {
  DATABASE_PATH,
  FILMS_ROOT,
  startEpochSec,
} from "./config.ts";
import { formatDuration } from "./format.ts";

export { formatDuration };

interface FilmRow {
  id: number;
  title: string;
  release_year: number | null;
  file_path_vf_transcoded: string | null;
  duration_sec: number | null;
}

export interface PlaylistFilm {
  id: number;
  title: string;
  year: number | null;
  absolutePath: string;
  durationSec: number;
}

export interface PlaylistState {
  films: PlaylistFilm[];
  totalSec: number;
}

export interface CurrentPosition {
  film: PlaylistFilm;
  index: number;
  offsetSec: number;
}

/**
 * En deçà, la valeur déjà en DB est gardée : ffprobe rend la durée à la
 * milliseconde près et réécrire la ligne pour un écart de bruit n'apporte rien.
 */
export const DURATION_REWRITE_EPSILON_SEC = 0.05;

/**
 * Sondages simultanés. ffprobe ne lit que les en-têtes des fichiers : quatre
 * sondages parallèles suffisent à diviser le temps de boot par ~4 sans
 * concurrencer la lecture du flux.
 */
const PROBE_CONCURRENCY = 4;

function probeDuration(path: string): Promise<number> {
  return new Promise((resolve, reject) => {
    ffmpeg.ffprobe(path, (err, data) => {
      if (err) return reject(err);
      const d = data.format?.duration;
      if (typeof d !== "number" || !Number.isFinite(d) || d <= 0) {
        return reject(new Error(`No duration for ${path}`));
      }
      resolve(d);
    });
  });
}

async function runPool<T>(
  items: T[],
  limit: number,
  worker: (item: T) => Promise<void>,
): Promise<void> {
  let next = 0;
  const runners = Array.from(
    { length: Math.min(limit, items.length) },
    async () => {
      for (;;) {
        const i = next++;
        if (i >= items.length) return;
        await worker(items[i]);
      }
    },
  );
  await Promise.all(runners);
}

/**
 * Faut-il réécrire `duration_sec` en DB ? Rend la valeur à écrire, ou null si
 * celle de la DB est déjà la bonne.
 *
 * `duration_sec` n'est plus cru sur parole : c'est un cache, et il a déjà
 * menti. 133 des 372 durées en base étaient fausses (The Revenant : 2259 s en
 * DB pour un fichier de 9393 s ; 2001 : 4111 s pour 8932 s), soit 3 h d'écart
 * sur un tour de playlist. Le bot et l'incrustation calculent la position à
 * partir de ce cache quand ffmpeg joue les vrais fichiers : l'image dérive
 * donc du titre annoncé (le 20/12 : « Le Silence des agneaux » incrusté sur
 * Casablanca). La seule durée qui vaut est celle du fichier, relue à chaque
 * boot de `cinema-stream`.
 */
export function durationToStore(
  storedSec: number | null,
  probedSec: number,
): number | null {
  if (storedSec == null) return probedSec;
  if (Math.abs(storedSec - probedSec) <= DURATION_REWRITE_EPSILON_SEC) {
    return null;
  }
  return probedSec;
}

export async function loadPlaylist(): Promise<PlaylistState> {
  const db = new Database(DATABASE_PATH);

  try {
    db.exec("ALTER TABLE films ADD COLUMN duration_sec REAL DEFAULT NULL");
  } catch {}

  const rows = db
    .prepare(
      `SELECT id, title, release_year, file_path_vf_transcoded, duration_sec
       FROM films
       WHERE file_path_vf_transcoded IS NOT NULL
       ORDER BY id`,
    )
    .all() as FilmRow[];

  const updateDuration = db.prepare(
    "UPDATE films SET duration_sec = ? WHERE id = ?",
  );

  // Toutes les durées sont re-sondées, y compris celles déjà en cache : le
  // cache n'est jamais renouvelé autrement (il ne l'était que pour les NULL).
  const probed: Array<number | Error> = new Array(rows.length);
  await runPool(
    rows.map((row, index) => ({ row, index })),
    PROBE_CONCURRENCY,
    async ({ row, index }) => {
      const absolutePath = join(FILMS_ROOT, row.file_path_vf_transcoded!);
      try {
        probed[index] = await probeDuration(absolutePath);
      } catch (err) {
        probed[index] = err as Error;
      }
    },
  );

  const films: PlaylistFilm[] = [];
  let recalibrated = 0;
  let shiftSec = 0;
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const absolutePath = join(FILMS_ROOT, row.file_path_vf_transcoded!);
    const result = probed[i];
    if (result instanceof Error) {
      console.warn(
        `[playlist] skipping ${row.title}: ${result.message}`,
      );
      continue;
    }

    const durationSec = result;
    const toStore = durationToStore(row.duration_sec, durationSec);
    if (toStore != null) {
      updateDuration.run(toStore, row.id);
      recalibrated++;
      if (row.duration_sec != null) shiftSec += durationSec - row.duration_sec;
      console.log(
        `[playlist] durée recalée ${row.title}: ` +
          `${row.duration_sec == null ? "(absente)" : formatDuration(row.duration_sec)}` +
          ` → ${formatDuration(durationSec)}`,
      );
    }

    films.push({
      id: row.id,
      title: row.title,
      year: row.release_year,
      absolutePath,
      durationSec,
    });
  }

  db.close();

  const totalSec = films.reduce((acc, f) => acc + f.durationSec, 0);
  const sign = shiftSec < 0 ? "−" : "+";
  console.log(
    `[playlist] ${films.length} films loaded (${recalibrated} durées recalées, ` +
      `écart cumulé ${sign}${formatDuration(Math.abs(shiftSec))}), ` +
      `total ${formatDuration(totalSec)}`,
  );
  return { films, totalSec };
}

export function currentPosition(
  state: PlaylistState,
  atEpochSec: number = Date.now() / 1000,
): CurrentPosition {
  const total = state.totalSec;
  if (total <= 0) throw new Error("Empty playlist");
  const elapsed = atEpochSec - startEpochSec;
  const positionInLoop = ((elapsed % total) + total) % total;
  let acc = 0;
  for (let i = 0; i < state.films.length; i++) {
    const film = state.films[i];
    if (positionInLoop < acc + film.durationSec) {
      return { film, index: i, offsetSec: positionInLoop - acc };
    }
    acc += film.durationSec;
  }
  return { film: state.films[0], index: 0, offsetSec: 0 };
}
