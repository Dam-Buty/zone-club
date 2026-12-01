import { db } from './db';
import { createNotice } from './notices';
import { addFilmFromTmdb, triggerDownload } from './films';

// Commandes de films (spec 2026-11-30-borne-commandes-reservations, § 5). Une ligne par film dans `film_requests`
// (statut `pending | approved | rejected | added`, lu tel quel par le Minitel, la télé et `/admin`), et ses demandeurs
// dans `film_request_users` (migration `user_version` 2, lib/db.ts). L'état montré au visiteur se déduit du statut et
// de la disponibilité du film (visible et transcodé, retrouvé par `tmdb_id`) ; il n'est jamais rangé.

export interface FilmRequest {
    id: number;
    user_id: number;
    tmdb_id: number;
    title: string;
    poster_url: string | null;
    status: 'pending' | 'approved' | 'rejected' | 'added';
    admin_note: string | null;
    created_at: string;
}

export interface FilmRequestWithUser extends FilmRequest {
    username: string;
    /** Nombre de demandeurs de ce film. */
    requesters: number;
    /** Date de la première demande (celle de la ligne). */
    first_at: string;
}

export type RequestState = 'en-attente' | 'en-preparation' | 'disponible' | 'refusee';

export type RequestErrorCode = 'in-catalogue' | 'limit' | 'already-mine' | 'not-pending' | 'not-found';

const REQUEST_ERROR_MESSAGES: Record<RequestErrorCode, string> = {
    'in-catalogue': 'Ce film est déjà dans le catalogue',
    'already-mine': 'Vous avez déjà commandé ce film',
    'not-pending': 'Cette demande a déjà été traitée.',
    'not-found': 'Demande introuvable',
    limit: "Vous avez déjà 5 commandes en attente. Attendez qu'une arrive avant d'en passer une autre.",
};

export class RequestError extends Error {
    code: RequestErrorCode;
    filmId?: number;

    constructor(code: RequestErrorCode, filmId?: number) {
        super(REQUEST_ERROR_MESSAGES[code]);
        this.name = 'RequestError';
        this.code = code;
        if (filmId !== undefined) this.filmId = filmId;
    }
}

/** Commandes *en attente* ou *en préparation* au-delà desquelles un visiteur (pas un administrateur) est refusé. */
export const MAX_OPEN_REQUESTS = 5;

/** Une commande disponible ou refusée disparaît de « Mes commandes » ce nombre de jours après l'avis. */
const CLOSED_VISIBLE_DAYS = 30;

const DEFAULT_REJECT_REASON = 'Le vidéoclub ne peut pas proposer ce film.';

// Les deux avis des commandes : un seul endroit pour leurs textes.
const arrivedNotice = (filmId: number, title: string) => ({
    kind: 'commande-dispo' as const,
    filmId,
    title: `« ${title} » est arrivé au vidéoclub`,
    body: 'Votre commande vous attend dans les rayons.',
});
const refusedNotice = (filmId: number | null, title: string, reason: string) => ({
    kind: 'commande-refusee' as const,
    filmId,
    title: `« ${title} » ne viendra pas`,
    body: reason,
});

// « Disponible » a une seule définition, en SQL comme en JS : visible ET au moins une version transcodée (on peut le
// louer). Un film rendu visible avant la fin de sa préparation reste « en préparation » : personne n'en est prévenu
// (notifyRequestersOfFilm) et on peut encore le commander (requestFilm). Une chaîne vide vaut absence, comme en JS.
const HAS_FILE_SQL = `(COALESCE(f.file_path_vo_transcoded, '') != '' OR COALESCE(f.file_path_vf_transcoded, '') != '')`;
const hasFile = (f: { file_path_vo_transcoded: string | null; file_path_vf_transcoded: string | null }) =>
    !!(f.file_path_vo_transcoded || f.file_path_vf_transcoded);

/**
 * État déduit, en SQL : `r` = film_requests, `f` = films joint par tmdb_id (absent possible). Un refus prime ; puis un
 * film disponible (visible et transcodé) ; puis le statut.
 */
const STATE_SQL = `
    CASE
        WHEN r.status = 'rejected' THEN 'refusee'
        WHEN f.is_available = 1 AND ${HAS_FILE_SQL} THEN 'disponible'
        WHEN r.status = 'pending' THEN 'en-attente'
        ELSE 'en-preparation'
    END`;

/**
 * Une affiche n'est gardée que si elle passe par notre proxy, sous la forme exacte qu'il sert
 * (`/api/poster/w342/abc.jpg`, écrite par `tmdb.posterUrl` côté borne, Minitel et recherche) : la borne ne charge
 * jamais d'image hors de ce serveur, ni un chemin détourné (`/api/poster/../x`). Appliqué à l'écriture (requestFilm)
 * et à la lecture (les lignes d'avant ce filtre portent encore des adresses TMDB).
 */
const POSTER_PATH = /^\/api\/poster\/w\d+\/[\w-]+\.(jpg|jpeg|png|webp)$/;
const proxiedPoster = (url: unknown): string | null =>
    typeof url === 'string' && POSTER_PATH.test(url) ? url : null;

interface CatalogueFilm {
    id: number;
    is_available: number;
    radarr_id: number | null;
    file_path_vo_transcoded: string | null;
    file_path_vf_transcoded: string | null;
}

const filmByTmdb = (tmdbId: number) =>
    db.prepare(
        'SELECT id, is_available, radarr_id, file_path_vo_transcoded, file_path_vf_transcoded FROM films WHERE tmdb_id = ?',
    ).get(tmdbId) as CatalogueFilm | undefined;

/** Disponible : visible et louable (même règle que STATE_SQL). */
const isRentable = (film: CatalogueFilm | undefined) => !!film?.is_available && hasFile(film);

/** Quelqu'un prépare déjà ce film : son téléchargement est lancé (`radarr_id`), ou il a déjà une version transcodée. */
const isPrepared = (film: CatalogueFilm | undefined) => !!film && (film.radarr_id != null || hasFile(film));

function countOpenRequests(userId: number): number {
    return (db.prepare(`
        SELECT COUNT(*) AS n
        FROM film_request_users u
        JOIN film_requests r ON r.id = u.request_id
        LEFT JOIN films f ON f.tmdb_id = r.tmdb_id
        WHERE u.user_id = ? AND ${STATE_SQL} IN ('en-attente', 'en-preparation')
    `).get(userId) as { n: number }).n;
}

/**
 * Commander un film, ou rejoindre la commande d'un autre (« me prévenir aussi »). Contrôles dans cet ordre : film
 * déjà disponible (visible et transcodé), déjà demandeur, limite (sauf administrateur). Un film au catalogue que
 * quelqu'un prépare déjà (téléchargement lancé, ou version transcodée) ouvre une commande déjà `added` : le visiteur
 * rejoint sa préparation. Un film au catalogue que personne ne prépare ouvre une commande `pending`, comme un film
 * absent : l'administrateur l'accepte ou la refuse. Rejoindre une commande déjà refusée prévient aussitôt du refus,
 * avec sa raison : sans cela ce demandeur ne l'apprendrait jamais.
 */
export function requestFilm(
    user: { id: number; is_admin: boolean },
    f: { tmdbId: number; title: string; posterUrl: string | null },
): { requestId: number; joined: boolean } {
    const posterUrl = proxiedPoster(f.posterUrl);
    return db.transaction(() => {
        const film = filmByTmdb(f.tmdbId);
        if (film && isRentable(film)) throw new RequestError('in-catalogue', film.id);

        const existing = db.prepare('SELECT id, title, status, admin_note FROM film_requests WHERE tmdb_id = ?')
            .get(f.tmdbId) as { id: number; title: string; status: string; admin_note: string | null } | undefined;
        if (existing && db.prepare('SELECT 1 FROM film_request_users WHERE request_id = ? AND user_id = ?')
            .get(existing.id, user.id)) {
            throw new RequestError('already-mine');
        }

        if (!user.is_admin && countOpenRequests(user.id) >= MAX_OPEN_REQUESTS) throw new RequestError('limit');

        if (existing) {
            const rejected = existing.status === 'rejected';
            db.prepare(`
                INSERT INTO film_request_users (request_id, user_id, notified_at)
                VALUES (?, ?, CASE WHEN ? THEN CURRENT_TIMESTAMP END)
            `).run(existing.id, user.id, rejected ? 1 : 0);
            if (rejected) {
                createNotice(user.id, refusedNotice(film?.id ?? null, existing.title, existing.admin_note || DEFAULT_REJECT_REASON));
            }
            return { requestId: existing.id, joined: true };
        }

        const prepared = isPrepared(film);
        const requestId = Number(db.prepare(`
            INSERT INTO film_requests (user_id, tmdb_id, title, poster_url, status)
            VALUES (?, ?, ?, ?, ?)
        `).run(user.id, f.tmdbId, f.title, posterUrl, prepared ? 'added' : 'pending').lastInsertRowid);
        db.prepare('INSERT INTO film_request_users (request_id, user_id) VALUES (?, ?)').run(requestId, user.id);
        return { requestId, joined: prepared };
    })();
}

export interface MyRequest {
    id: number;
    tmdbId: number;
    title: string;
    posterUrl: string | null;
    state: RequestState;
    filmId: number | null;
    reason: string | null;
    requestedAt: string;
}

/** « Mes commandes » : les plus récentes d'abord ; disponibles et refusées disparaissent 30 jours après l'avis. */
export function getMyRequests(userId: number): MyRequest[] {
    const rows = db.prepare(`
        SELECT * FROM (
            SELECT r.id, r.tmdb_id AS tmdbId, r.title, r.poster_url AS posterUrl, ${STATE_SQL} AS state,
                   f.id AS filmId, CASE WHEN r.status = 'rejected' THEN r.admin_note END AS reason,
                   u.created_at AS requestedAt, u.notified_at AS notifiedAt, u.id AS rowId
            FROM film_request_users u
            JOIN film_requests r ON r.id = u.request_id
            LEFT JOIN films f ON f.tmdb_id = r.tmdb_id
            WHERE u.user_id = ?
        )
        WHERE state IN ('en-attente', 'en-preparation')
           OR notifiedAt IS NULL
           OR notifiedAt >= datetime('now', '-${CLOSED_VISIBLE_DAYS} days')
        ORDER BY requestedAt DESC, rowId DESC
    `).all(userId) as (MyRequest & { notifiedAt: string | null; rowId: number })[];
    return rows.map(({ id, tmdbId, title, posterUrl, state, filmId, reason, requestedAt }) =>
        ({ id, tmdbId, title, posterUrl: proxiedPoster(posterUrl), state, filmId, reason, requestedAt }));
}

export interface RequestLookup {
    filmId: number | null;
    available: boolean;
    requested: boolean;
    mine: boolean;
}

/**
 * Pour des films TMDB (résultats d'une recherche) : au catalogue ? disponible (visible et transcodé, la règle de
 * requestFilm) ? déjà commandé ? par ce compte ? Sert à griser ou orienter le bouton « Commander » avant l'appui.
 */
export function lookupRequests(userId: number, tmdbIds: number[]): Record<number, RequestLookup> {
    const out: Record<number, RequestLookup> = {};
    for (const tmdbId of tmdbIds) {
        const film = filmByTmdb(tmdbId);
        const request = db.prepare('SELECT id FROM film_requests WHERE tmdb_id = ?').get(tmdbId) as { id: number } | undefined;
        const mine = !!request && !!db.prepare('SELECT 1 FROM film_request_users WHERE request_id = ? AND user_id = ?')
            .get(request.id, userId);
        out[tmdbId] = { filmId: film?.id ?? null, available: isRentable(film), requested: !!request, mine };
    }
    return out;
}

/**
 * Un film entré au catalogue par un autre chemin qu'« Accepter » (onglet « Ajouter », `POST /api/admin/films`) : ses
 * demandes en attente ou acceptées passent `added`, leurs demandeurs le voient « en préparation » et l'administrateur
 * n'a plus à les trancher. Rend le nombre de demandes mises à jour.
 */
export function markRequestsAdded(tmdbId: number): number {
    return db.prepare(
        "UPDATE film_requests SET status = 'added' WHERE tmdb_id = ? AND status IN ('pending', 'approved')",
    ).run(tmdbId).changes;
}

/**
 * Accepter = ajouter le film au catalogue s'il n'y est pas, puis lancer son téléchargement, pour tous les demandeurs.
 * Rien n'est lancé pour un film déjà visible, déjà demandé à Radarr (`radarr_id`) ou déjà transcodé : `downloadStarted`
 * le dit (faux), pour que l'écran ne parle pas d'un téléchargement lancé. Un téléchargement qui ne part pas (Radarr
 * injoignable) laisse le film ajouté et la commande `added` : son erreur est rendue pour être dite à l'écran, pas levée.
 * Personne n'est prévenu ici : le film n'est pas encore louable (`notifyRequestersOfFilm` le fera quand il deviendra
 * visible).
 */
export async function acceptRequest(
    requestId: number,
): Promise<{ filmId: number; downloadError: string | null; downloadStarted: boolean }> {
    const request = db.prepare('SELECT tmdb_id, status FROM film_requests WHERE id = ?').get(requestId) as
        { tmdb_id: number; status: string } | undefined;
    if (!request) throw new RequestError('not-found');
    // Une demande déjà acceptée, ajoutée ou refusée ne s'accepte plus : un second appui ne relance rien.
    if (request.status !== 'pending' && request.status !== 'approved') throw new RequestError('not-pending');

    const existing = filmByTmdb(request.tmdb_id);
    const filmId = existing?.id ?? (await addFilmFromTmdb(request.tmdb_id)).id;
    db.prepare("UPDATE film_requests SET status = 'added' WHERE id = ?").run(requestId);

    // Un film déjà louable n'a rien à télécharger, ni un film dont le téléchargement est déjà lancé (`radarr_id`), ni un
    // film qui a déjà une version transcodée. Un film visible SANS fichier ni `radarr_id` en a besoin.
    if (isRentable(existing) || isPrepared(existing)) return { filmId, downloadError: null, downloadStarted: false };

    try {
        await triggerDownload(filmId);
        return { filmId, downloadError: null, downloadStarted: true };
    } catch (err) {
        return { filmId, downloadError: err instanceof Error ? err.message : String(err), downloadStarted: false };
    }
}

/**
 * Refuser, pour tous les demandeurs : même raison pour tous (par défaut si absente), un avis à chacun de ceux qui n'ont
 * pas encore été prévenus. Seule une demande en attente ou acceptée se refuse (`not-pending` sinon : un film déjà
 * ajouté ou déjà refusé ne se refuse plus par un second appui). Un film déjà louable (visible ET transcodé) ne se refuse pas
 * non plus (`not-pending`) : ses demandeurs le verraient arriver après avoir lu qu'il ne viendrait pas. Rend le nombre
 * de demandeurs prévenus.
 */
export function rejectRequest(requestId: number, reason: string | null): number {
    const note = reason?.trim() || DEFAULT_REJECT_REASON;
    return db.transaction(() => {
        const request = db.prepare('SELECT tmdb_id, title, status FROM film_requests WHERE id = ?').get(requestId) as
            { tmdb_id: number; title: string; status: string } | undefined;
        if (!request) throw new RequestError('not-found');
        if (request.status !== 'pending' && request.status !== 'approved') throw new RequestError('not-pending');
        const film = filmByTmdb(request.tmdb_id);
        if (isRentable(film)) throw new RequestError('not-pending');
        db.prepare("UPDATE film_requests SET status = 'rejected', admin_note = ? WHERE id = ?").run(note, requestId);

        const filmId = film?.id ?? null;
        const pending = db.prepare('SELECT id, user_id FROM film_request_users WHERE request_id = ? AND notified_at IS NULL')
            .all(requestId) as { id: number; user_id: number }[];
        const markNotified = db.prepare('UPDATE film_request_users SET notified_at = CURRENT_TIMESTAMP WHERE id = ?');
        for (const row of pending) {
            createNotice(row.user_id, refusedNotice(filmId, request.title, note));
            markNotified.run(row.id);
        }
        return pending.length;
    })();
}

/**
 * Prévenir les demandeurs d'un film qui vient de devenir visible : à appeler partout où `is_available` passe à 1 (fin
 * de `processFilm`, admin). Cherche par `tmdb_id`, quel que soit le chemin d'entrée du film ; seuls les demandeurs
 * jamais prévenus d'une commande non refusée reçoivent l'avis, puis « prévenu le » est rempli : un retraitement ne
 * renvoie rien. Un film absent ou pas visible ne prévient personne. Un film visible sans aucune version transcodée
 * (rendu visible par l'administrateur avant la fin de sa préparation) ne prévient personne non plus : on ne peut pas
 * encore le louer ; ses demandeurs le seront à la fin de `processFilm`. Rend le nombre de demandeurs prévenus.
 */
export function notifyRequestersOfFilm(filmId: number): number {
    return db.transaction(() => {
        const film = db.prepare(
            'SELECT tmdb_id, title, is_available, file_path_vo_transcoded, file_path_vf_transcoded FROM films WHERE id = ?',
        ).get(filmId) as
            | { tmdb_id: number; title: string; is_available: number; file_path_vo_transcoded: string | null; file_path_vf_transcoded: string | null }
            | undefined;
        if (!film?.is_available || !hasFile(film)) return 0;

        const pending = db.prepare(`
            SELECT u.id, u.user_id
            FROM film_request_users u
            JOIN film_requests r ON r.id = u.request_id
            WHERE r.tmdb_id = ? AND r.status != 'rejected' AND u.notified_at IS NULL
        `).all(film.tmdb_id) as { id: number; user_id: number }[];
        const markNotified = db.prepare('UPDATE film_request_users SET notified_at = CURRENT_TIMESTAMP WHERE id = ?');
        for (const row of pending) {
            createNotice(row.user_id, arrivedNotice(filmId, film.title));
            markNotified.run(row.id);
        }
        return pending.length;
    })();
}

// --- Fonctions d'avant la livraison 2, encore lues par la télé et `/admin` ---

export function getFilmRequests(status?: string): FilmRequestWithUser[] {
    let query = `
        SELECT r.*, u.username,
               (SELECT COUNT(*) FROM film_request_users ru WHERE ru.request_id = r.id) AS requesters,
               r.created_at AS first_at
        FROM film_requests r
        JOIN users u ON r.user_id = u.id
    `;

    if (status) query += ` WHERE r.status = ?`;
    query += ` ORDER BY r.created_at DESC`;
    const rows = (status ? db.prepare(query).all(status) : db.prepare(query).all()) as FilmRequestWithUser[];
    return rows.map((row) => ({ ...row, poster_url: proxiedPoster(row.poster_url) }));
}

export function updateRequestStatus(
    requestId: number,
    status: 'approved' | 'rejected' | 'added',
    adminNote?: string
): void {
    db.prepare(`
        UPDATE film_requests
        SET status = ?, admin_note = ?
        WHERE id = ?
    `).run(status, adminNote || null, requestId);
}

export function isFilmRequested(tmdbId: number): boolean {
    const request = db.prepare('SELECT 1 FROM film_requests WHERE tmdb_id = ?').get(tmdbId);
    return !!request;
}

export function getRequestByTmdbId(tmdbId: number): FilmRequest | null {
    return db.prepare('SELECT * FROM film_requests WHERE tmdb_id = ?').get(tmdbId) as FilmRequest | null;
}
