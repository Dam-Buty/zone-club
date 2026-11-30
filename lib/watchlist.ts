import { db } from "./db";

export interface WatchItem {
  filmId: number;
  tmdbId: number;
  title: string;
  /** `films.poster_url` tel quel (URL TMDB complète) : la borne la convertit vers notre proxy /api/poster. */
  posterUrl: string | null;
  releaseYear: number | null;
  /** Faux si le film a été rendu invisible : il reste dans la liste. */
  available: boolean;
  /** Valeur brute de la colonne SQLite `added_at` (UTC, « AAAA-MM-JJ HH:MM:SS »). */
  addedAt: string;
}

interface WatchRow {
  film_id: number;
  tmdb_id: number;
  title: string;
  poster_url: string | null;
  release_year: number | null;
  is_available: number | null;
  added_at: string;
}

/** La liste du compte, le plus récemment ajouté d'abord. */
export function listWatch(userId: number): WatchItem[] {
  const rows = db
    .prepare(
      `SELECT w.film_id, f.tmdb_id, f.title, f.poster_url, f.release_year, f.is_available, w.added_at
       FROM watchlist w JOIN films f ON f.id = w.film_id
       WHERE w.user_id = ?
       ORDER BY w.added_at DESC, w.id DESC`,
    )
    .all(userId) as WatchRow[];
  return rows.map((r) => ({
    filmId: r.film_id,
    tmdbId: r.tmdb_id,
    title: r.title,
    posterUrl: r.poster_url,
    releaseYear: r.release_year,
    available: !!r.is_available,
    addedAt: r.added_at,
  }));
}

/** Idempotent. `false` si le film n'existe pas ou n'est pas visible (`is_available = 1`). */
export function addWatch(userId: number, filmId: number): boolean {
  const exists = db.prepare("SELECT 1 FROM films WHERE id = ? AND is_available = 1").get(filmId);
  if (!exists) return false;
  db.prepare(
    "INSERT OR IGNORE INTO watchlist (user_id, film_id) VALUES (?, ?)",
  ).run(userId, filmId);
  return true;
}

/** `false` si le film n'était pas dans la liste de ce compte. */
export function removeWatch(userId: number, filmId: number): boolean {
  return (
    db
      .prepare("DELETE FROM watchlist WHERE user_id = ? AND film_id = ?")
      .run(userId, filmId).changes > 0
  );
}
