import { db } from "./db";

export type NoticeKind =
  | "commande-dispo"
  | "commande-refusee"
  | "reservation-prete";

export interface Notice {
  id: number;
  kind: NoticeKind;
  filmId: number | null;
  title: string;
  body: string;
  /** Valeur brute de la colonne SQLite `created_at` (UTC, « AAAA-MM-JJ HH:MM:SS »). */
  createdAt: string;
}

type NewNotice = {
  kind: NoticeKind;
  filmId: number | null;
  title: string;
  body: string;
};

interface NoticeRow {
  id: number;
  kind: NoticeKind;
  film_id: number | null;
  title: string;
  body: string;
  created_at: string;
}

const toNotice = (r: NoticeRow): Notice => ({
  id: r.id,
  kind: r.kind,
  filmId: r.film_id,
  title: r.title,
  body: r.body,
  createdAt: r.created_at,
});

export function createNotice(userId: number, n: NewNotice): Notice {
  const row = db
    .prepare(
      `INSERT INTO notices (user_id, kind, film_id, title, body)
       VALUES (?, ?, ?, ?, ?)
       RETURNING id, kind, film_id, title, body, created_at`,
    )
    .get(userId, n.kind, n.filmId, n.title, n.body) as NoticeRow;
  return toNotice(row);
}

/** Avis non vus de moins de 30 jours, les plus anciens d'abord. */
export function listUnseenNotices(userId: number): Notice[] {
  const rows = db
    .prepare(
      `SELECT id, kind, film_id, title, body, created_at FROM notices
       WHERE user_id = ? AND seen_at IS NULL AND created_at >= datetime('now', '-30 days')
       ORDER BY created_at ASC, id ASC`,
    )
    .all(userId) as NoticeRow[];
  return rows.map(toNotice);
}

/** `false` si l'avis n'est pas à ce compte ou déjà vu. */
export function markNoticeSeen(userId: number, noticeId: number): boolean {
  return (
    db
      .prepare(
        `UPDATE notices SET seen_at = CURRENT_TIMESTAMP
         WHERE id = ? AND user_id = ? AND seen_at IS NULL`,
      )
      .run(noticeId, userId).changes > 0
  );
}

/**
 * Marque vus les avis non vus d'une sorte, pour un compte et un film : l'avis ne vaut plus (par exemple une
 * réservation prête qui est tombée, utilisée ou annulée). Rend le nombre d'avis retirés.
 */
export function markNoticesSeenFor(userId: number, kind: NoticeKind, filmId: number): number {
  return db
    .prepare(
      `UPDATE notices SET seen_at = CURRENT_TIMESTAMP
       WHERE user_id = ? AND kind = ? AND film_id = ? AND seen_at IS NULL`,
    )
    .run(userId, kind, filmId).changes;
}

/**
 * Prévient le visiteur : l'avis est rangé sur notre serveur et la borne le montre une fois, à sa prochaine
 * connexion. Rien ne passe par un service tiers (décision du 30/11/2026 : pas de notification push).
 */
export async function notify(userId: number, n: NewNotice): Promise<Notice> {
  return createNotice(userId, n);
}
