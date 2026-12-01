import { db } from './db';
import { createNotice, markNoticesSeenFor } from './notices';
import { COPIES_AUTRE } from '../src/utils/rental-rules';

// Réserver un film loué (spec 2026-11-30-borne-commandes-reservations, § 8). Une file par film, servie dans l'ordre :
// quand un exemplaire revient, le premier de la file le tient 6 h et la borne le prévient par un avis (lib/notices.ts,
// aucun service extérieur). Une `tenue` dont l'échéance est passée est traitée comme tombée partout, même avant que
// `advanceQueue` ne l'écrive. Les comptes de stock et de locations sont faits ici en SQL plutôt qu'importés de
// lib/rentals.ts, qui importera ce module (pas de cycle).

export type ReservationState = 'en-file' | 'tenue' | 'utilisee' | 'tombee' | 'annulee';

export type ReservationErrorCode = 'not-found' | 'unavailable' | 'own-rental' | 'already' | 'not-needed' | 'limit';

const RESERVATION_ERROR_MESSAGES: Record<ReservationErrorCode, string> = {
    'not-found': 'Film inconnu.',
    unavailable: "Ce film n'est pas disponible",
    'own-rental': 'Vous louez déjà ce film.',
    already: 'Vous avez déjà réservé ce film.',
    'not-needed': 'Un exemplaire est libre : vous pouvez le louer tout de suite.',
    limit: 'Vous avez déjà 3 réservations en cours. Annulez-en une pour réserver ce film.',
};

export class ReservationError extends Error {
    code: ReservationErrorCode;

    constructor(code: ReservationErrorCode) {
        super(RESERVATION_ERROR_MESSAGES[code]);
        this.name = 'ReservationError';
        this.code = code;
    }
}

/** Réservations en cours (`en-file` + `tenue` non échue) au-delà desquelles un visiteur (pas un administrateur) est refusé. */
export const MAX_OPEN_RESERVATIONS = 3;

/** Durée pendant laquelle un exemplaire rendu est gardé au premier de la file. */
export const HOLD_HOURS = 6;

export interface ReservationItem {
    filmId: number;
    tmdbId: number;
    title: string;
    /** `films.poster_url` tel quel (URL TMDB complète). */
    posterUrl: string | null;
    state: 'en-file' | 'tenue';
    /** Place dans la file (1 = le prochain servi) ; nul pour une `tenue`. */
    rank: number | null;
    /** Valeur brute de `held_until` (UTC, « AAAA-MM-JJ HH:MM:SS ») ; nulle pour une `en-file`. */
    heldUntil: string | null;
}

/**
 * « 27 novembre à 21:40 » : l'échéance d'une tenue, au format de la borne (`formatUntil` de
 * src/components/kiosk/kiosk-logic.ts), à l'heure de Paris — le texte part dans un avis écrit par le serveur.
 */
export function heldUntilText(utc: string): string {
    return new Date(Date.parse(utc.replace(' ', 'T') + 'Z')).toLocaleString('fr-FR', {
        day: 'numeric',
        month: 'long',
        hour: '2-digit',
        minute: '2-digit',
        timeZone: 'Europe/Paris',
    });
}

const readyText = (heure: string) =>
    `Votre réservation est prête : louez-le avant le ${heure}. Passé ce délai, il passera au suivant.`;

/**
 * La réservation du compte pour ce film vient de tomber, d'être utilisée ou annulée : son avis « prête », s'il n'a pas
 * encore été vu, ne vaut plus et n'est plus montré. Appelé dans la transaction qui écrit le nouvel état.
 */
function retireReadyNotice(userId: number, filmId: number): void {
    markNoticesSeenFor(userId, 'reservation-prete', filmId);
}

/** Une tenue encore valable. */
const HOLD_ALIVE = "state = 'tenue' AND held_until > datetime('now')";
/** Une réservation en cours : en file, ou tenue encore valable. */
const OPEN = `state = 'en-file' OR (${HOLD_ALIVE})`;
/** Une location en cours (même définition que lib/rentals.ts). */
const RENTAL_ACTIVE = "is_active = 1 AND expires_at > datetime('now')";

function filmStock(filmId: number): number | null {
    const row = db.prepare('SELECT stock FROM films WHERE id = ?').get(filmId) as { stock: number | null } | undefined;
    if (!row) return null;
    return row.stock ?? COPIES_AUTRE;
}

function activeRentalCount(filmId: number): number {
    return (db.prepare(`SELECT COUNT(*) AS n FROM rentals WHERE film_id = ? AND ${RENTAL_ACTIVE}`).get(filmId) as { n: number }).n;
}

/** Tenues valables du film, sauf celle de `exceptUserId`. */
function holdCount(filmId: number, exceptUserId: number | null): number {
    return (db.prepare(
        `SELECT COUNT(*) AS n FROM reservations WHERE film_id = ? AND ${HOLD_ALIVE} AND user_id IS NOT ?`,
    ).get(filmId, exceptUserId) as { n: number }).n;
}

/** Réservations `en-file` des autres comptes qui seraient servies avant `userId` (toutes s'il n'est pas en file). */
function queueAhead(filmId: number, userId: number | null): number {
    const mine = userId === null ? undefined : db.prepare(
        "SELECT id, created_at FROM reservations WHERE user_id = ? AND film_id = ? AND state = 'en-file' ORDER BY id DESC LIMIT 1",
    ).get(userId, filmId) as { id: number; created_at: string } | undefined;
    if (!mine) {
        return (db.prepare(
            "SELECT COUNT(*) AS n FROM reservations WHERE film_id = ? AND state = 'en-file' AND user_id IS NOT ?",
        ).get(filmId, userId) as { n: number }).n;
    }
    return rankOf(filmId, mine) - 1;
}

/**
 * Exemplaires que `userId` peut louer : stock − locations en cours − tenues valables des autres comptes (la sienne ne
 * le prive pas), moins — sans rien écrire — les copies libres pour personne que la file servirait avant lui (une
 * location expirée avant le passage du nettoyage revient au premier de la file, pas au passant). Après `advanceQueue`
 * ce dernier terme vaut 0 : s'il reste une copie libre pour personne, plus personne n'attend. Minimum 0 ; 0 pour un
 * film inconnu.
 */
export function freeCopiesFor(filmId: number, userId: number | null): number {
    const stock = filmStock(filmId);
    if (stock === null) return 0;
    const rented = activeRentalCount(filmId);
    const forMe = stock - rented - holdCount(filmId, userId);
    // Copies libres pour personne (toutes les tenues retirées, la sienne comprise : elle est à lui, pas à la file).
    const unheld = Math.max(0, stock - rented - holdCount(filmId, null));
    return Math.max(0, forMe - Math.min(unheld, queueAhead(filmId, userId)));
}

/**
 * Avance la file du film, dans une transaction pour qu'un exemplaire ne soit jamais donné à deux personnes : les
 * tenues échues tombent, puis chaque exemplaire libre pour personne va au plus ancien de la file, qui le tient 6 h à
 * partir de maintenant et reçoit un avis. Un film invisible ne sert personne (il ne se loue pas). Rend les comptes servis.
 */
export function advanceQueue(filmId: number): number[] {
    return db.transaction(() => {
        const fallen = db.prepare(
            "UPDATE reservations SET state = 'tombee' WHERE film_id = ? AND state = 'tenue' AND held_until <= datetime('now') RETURNING user_id",
        ).all(filmId) as { user_id: number }[];
        for (const { user_id } of fallen) retireReadyNotice(user_id, filmId);
        const film = db.prepare('SELECT title, stock, is_available FROM films WHERE id = ?').get(filmId) as
            { title: string; stock: number | null; is_available: number | null } | undefined;
        if (!film || !film.is_available) return [];
        let free = (film.stock ?? COPIES_AUTRE) - activeRentalCount(filmId) - holdCount(filmId, null);
        const next = db.prepare(
            "SELECT id, user_id FROM reservations WHERE film_id = ? AND state = 'en-file' ORDER BY created_at ASC, id ASC LIMIT 1",
        );
        const hold = db.prepare(
            `UPDATE reservations SET state = 'tenue', held_until = datetime('now', '+${HOLD_HOURS} hours'),
                                     notified_at = datetime('now')
             WHERE id = ? RETURNING held_until`,
        );
        const served: number[] = [];
        while (free > 0) {
            const r = next.get(filmId) as { id: number; user_id: number } | undefined;
            if (!r) break;
            const { held_until } = hold.get(r.id) as { held_until: string };
            createNotice(r.user_id, {
                kind: 'reservation-prete',
                filmId,
                title: film.title,
                body: readyText(heldUntilText(held_until)),
            });
            served.push(r.user_id);
            free--;
        }
        return served;
    }).immediate();
}

/** La réservation en cours du compte pour ce film (`en-file` ou `tenue` non échue). */
function openReservation(userId: number, filmId: number): { id: number; state: 'en-file' | 'tenue'; created_at: string; held_until: string | null } | undefined {
    return db.prepare(
        `SELECT id, state, created_at, held_until FROM reservations
         WHERE user_id = ? AND film_id = ? AND (state = 'en-file' OR (${HOLD_ALIVE}))
         ORDER BY id DESC LIMIT 1`,
    ).get(userId, filmId) as { id: number; state: 'en-file' | 'tenue'; created_at: string; held_until: string | null } | undefined;
}

/** Place dans la file : 1 + les `en-file` du film arrivées avant elle. */
function rankOf(filmId: number, reservation: { id: number; created_at: string }): number {
    const row = db.prepare(
        `SELECT COUNT(*) AS n FROM reservations
         WHERE film_id = ? AND state = 'en-file' AND (created_at < ? OR (created_at = ? AND id < ?))`,
    ).get(filmId, reservation.created_at, reservation.created_at, reservation.id) as { n: number };
    return row.n + 1;
}

/**
 * Entre en fin de file. Refus (`ReservationError`) dans cet ordre : film inconnu, invisible, loué par soi, déjà
 * réservé, un exemplaire libre pour soi, 3 réservations en cours (sauf administrateur).
 */
export function reserve(userId: number, filmId: number, isAdmin: boolean): { rank: number } {
    // La file avance d'abord, dans sa propre transaction : un refus ne la défait pas (le premier de la file qui
    // réserve de nouveau au moment où un exemplaire revient reçoit sa tenue et son avis, puis « déjà »).
    advanceQueue(filmId);
    return db.transaction(() => {
        const film = db.prepare('SELECT is_available FROM films WHERE id = ?').get(filmId) as
            { is_available: number | null } | undefined;
        if (!film) throw new ReservationError('not-found');
        if (!film.is_available) throw new ReservationError('unavailable');
        const renting = db.prepare(
            `SELECT 1 FROM rentals WHERE user_id = ? AND film_id = ? AND ${RENTAL_ACTIVE}`,
        ).get(userId, filmId);
        if (renting) throw new ReservationError('own-rental');
        if (openReservation(userId, filmId)) throw new ReservationError('already');
        if (freeCopiesFor(filmId, userId) > 0) throw new ReservationError('not-needed');
        if (!isAdmin) {
            const open = (db.prepare(
                `SELECT COUNT(*) AS n FROM reservations WHERE user_id = ? AND (state = 'en-file' OR (${HOLD_ALIVE}))`,
            ).get(userId) as { n: number }).n;
            if (open >= MAX_OPEN_RESERVATIONS) throw new ReservationError('limit');
        }
        const created = db.prepare(
            'INSERT INTO reservations (user_id, film_id) VALUES (?, ?) RETURNING id, created_at',
        ).get(userId, filmId) as { id: number; created_at: string };
        return { rank: rankOf(filmId, created) };
    }).immediate();
}

/**
 * Quitte la file, ou rend l'exemplaire tenu, qui passe au suivant. `false` s'il n'y avait rien (idempotent) — une
 * tenue échue est déjà tombée : rien à annuler.
 */
export function cancelReservation(userId: number, filmId: number): boolean {
    return db.transaction(() => {
        const changes = db.prepare(
            `UPDATE reservations SET state = 'annulee'
             WHERE user_id = ? AND film_id = ? AND (${OPEN})`,
        ).run(userId, filmId).changes;
        if (changes === 0) return false;
        retireReadyNotice(userId, filmId);
        advanceQueue(filmId);
        return true;
    }).immediate();
}

/**
 * Le compte loue le film : sa réservation en cours (tenue valable, ou encore en file) est utilisée. Appelé dans la
 * transaction de `rentFilm` (lib/rentals.ts) ; la sienne propre est alors un point de sauvegarde.
 */
export function markUsed(userId: number, filmId: number): void {
    db.transaction(() => {
        const changes = db.prepare(
            `UPDATE reservations SET state = 'utilisee'
             WHERE user_id = ? AND film_id = ? AND (${OPEN})`,
        ).run(userId, filmId).changes;
        if (changes > 0) retireReadyNotice(userId, filmId);
    })();
}

/** Ce que la fiche montre au compte : sa place dans la file, ou l'échéance de l'exemplaire qu'il tient. */
export function myReservationFor(
    filmId: number,
    userId: number | null,
): { state: 'en-file'; rank: number } | { state: 'tenue'; heldUntil: string } | null {
    if (userId === null) return null;
    const r = openReservation(userId, filmId);
    if (!r) return null;
    if (r.state === 'tenue') return { state: 'tenue', heldUntil: r.held_until as string };
    return { state: 'en-file', rank: rankOf(filmId, r) };
}

/** Les exemplaires tenus du film (tenues non échues), la plus proche échéance d'abord ; jamais d'identifiant de compte. */
export function filmHolds(filmId: number, userId: number | null): { held_until: string; mine: boolean }[] {
    const rows = db.prepare(
        `SELECT user_id, held_until FROM reservations WHERE film_id = ? AND ${HOLD_ALIVE} ORDER BY held_until ASC, id ASC`,
    ).all(filmId) as { user_id: number; held_until: string }[];
    return rows.map((r) => ({ held_until: r.held_until, mine: userId !== null && r.user_id === userId }));
}

interface ReservationRow {
    id: number;
    film_id: number;
    tmdb_id: number;
    title: string;
    poster_url: string | null;
    state: 'en-file' | 'tenue';
    created_at: string;
    held_until: string | null;
}

/** « Mes réservations » : les exemplaires tenus d'abord, puis la file, par date. */
export function listReservations(userId: number): ReservationItem[] {
    const rows = db.prepare(
        `SELECT r.id, r.film_id, f.tmdb_id, f.title, f.poster_url, r.state, r.created_at, r.held_until
         FROM reservations r JOIN films f ON f.id = r.film_id
         WHERE r.user_id = ? AND (r.state = 'en-file' OR (r.state = 'tenue' AND r.held_until > datetime('now')))
         ORDER BY CASE r.state WHEN 'tenue' THEN 0 ELSE 1 END, r.created_at ASC, r.id ASC`,
    ).all(userId) as ReservationRow[];
    return rows.map((r) => ({
        filmId: r.film_id,
        tmdbId: r.tmdb_id,
        title: r.title,
        posterUrl: r.poster_url,
        state: r.state,
        rank: r.state === 'en-file' ? rankOf(r.film_id, r) : null,
        heldUntil: r.state === 'tenue' ? r.held_until : null,
    }));
}
