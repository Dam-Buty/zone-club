import { db } from './db';
import { markWatchStarted } from './rental-marks';
import { createRentalSymlinks, deleteRentalSymlinks, getStreamingUrl, isDirectMediaUrl } from './symlinks';
import { getFilmById, getFilmTier, parseFilm, type Film } from './films';
import { playableVersions } from './media/file-check';
import { advanceQueue, filmHolds, freeCopiesFor, heldUntilText, markUsed, myReservationFor } from './reservations';
import { RENTAL_COSTS, RENTAL_DURATIONS } from '../src/types';
import { COPIES_AUTRE, isEarlyReturn } from '../src/utils/rental-rules';
import { access } from 'fs/promises';
import { join } from 'path';
import { randomUUID } from 'crypto';

export interface Rental {
    id: number;
    user_id: number;
    film_id: number;
    symlink_uuid: string;
    rented_at: string;
    expires_at: string;
    is_active: boolean;
    watch_progress: number;
    watch_position: number;
    watch_completed_at: string | null;
    extension_used: number; // SQLite boolean (0/1)
    rewind_claimed: number; // SQLite boolean (0/1)
    suggestion_film_id: number | null;
    viewing_mode: string | null;
}

export interface RentalWithFilm extends Rental {
    film: Film;
    streaming_urls: {
        vf: string | null;
        vo: string | null;
        subtitles: string | null;
        subtitles_en: string | null;
    };
    time_remaining: number; // minutes
}

export interface RentalStatus {
    is_rented: boolean;
    rented_by_current_user: boolean;
    rental?: RentalWithFilm;
    stock: number;
    active_rentals: number;
    /** Exemplaires que CE visiteur peut louer (lib/reservations.ts `freeCopiesFor`) : la tenue d'un autre en retire un. */
    available_copies: number;
    earliest_return?: string;
    /** Une entrée par location en cours, triées par fin croissante ; jamais d'identifiant d'utilisateur. */
    active_returns: { expires_at: string; mine: boolean }[];
    /** Exemplaires tenus pour une réservation (tenues valables), la plus proche échéance d'abord ; jamais d'identifiant. */
    holds: { held_until: string; mine: boolean }[];
    /** La réservation en cours du visiteur : sa place dans la file, ou l'échéance de l'exemplaire qu'il tient. */
    my_reservation: { state: 'en-file'; rank: number } | { state: 'tenue'; held_until: string } | null;
}

export interface ReturnRequest {
    id: number;
    film_id: number;
    requester_id: number;
    rental_id: number;
    message: string | null;
    status: string;
    created_at: string;
    film_title?: string;
    requester_name?: string;
}

export interface RentalDownloadSource {
    absolutePath: string;
    filename: string;
}

const SYMLINKS_PATH = process.env.SYMLINKS_PATH || '/media/public/symlinks';
const FORCED_RENTAL_VIDEO_URL = process.env.FORCED_RENTAL_VIDEO_URL || null;
const FORCED_RENTAL_FILE_PATH = process.env.FORCED_RENTAL_FILE_PATH || null;
const IS_FORCED_RENTAL_MODE = !!(FORCED_RENTAL_VIDEO_URL || FORCED_RENTAL_FILE_PATH);

/** Colonnes média d'un film, seul sous-ensemble dont dépend le calcul des URLs. */
type StreamableFilm = Pick<Film,
    'file_path_vf_transcoded' | 'file_path_vo_transcoded' | 'subtitle_fr_vtt' | 'subtitle_en_vtt' |
    'vf_unplayable' | 'vo_unplayable'
>;

/**
 * Une valeur reconnue comme média direct (URL de seed) part telle quelle ; sinon
 * c'est un chemin relatif à MEDIA_FILMS_PATH, servi via le symlink de location.
 */
function mediaUrl(path: string | null, symlinkUuid: string, filename: string): string | null {
    if (isDirectMediaUrl(path)) return path;
    return path ? getStreamingUrl(symlinkUuid, filename) : null;
}

/**
 * Construit les quatre URLs exposées au player. Factorisé parce que
 * getUserActiveRentals et enrichRental en tenaient chacun une copie littérale du
 * même calcul — deux endroits à corriger pour toute évolution du mode de service.
 */
export function buildStreamingUrls(film: StreamableFilm, symlinkUuid: string): RentalWithFilm['streaming_urls'] {
    if (FORCED_RENTAL_VIDEO_URL) {
        return { vf: FORCED_RENTAL_VIDEO_URL, vo: FORCED_RENTAL_VIDEO_URL, subtitles: null, subtitles_en: null };
    }
    // Une version marquée illisible (scripts/media-check.ts --mark) compte comme absente : adresse nulle.
    const playable = playableVersions(film);
    return {
        vf: playable.vf ? mediaUrl(film.file_path_vf_transcoded, symlinkUuid, 'film_vf.mp4') : null,
        vo: playable.vo ? mediaUrl(film.file_path_vo_transcoded, symlinkUuid, 'film_vo.mp4') : null,
        subtitles: mediaUrl(film.subtitle_fr_vtt, symlinkUuid, 'subs_fr.vtt'),
        subtitles_en: mediaUrl(film.subtitle_en_vtt, symlinkUuid, 'subs_en.vtt'),
    };
}

export function getActiveRentalForFilm(filmId: number): Rental | null {
    return db.prepare(`
        SELECT * FROM rentals
        WHERE film_id = ? AND is_active = 1 AND expires_at > datetime('now')
    `).get(filmId) as Rental | null;
}

export function getActiveRentalsForFilm(filmId: number): Rental[] {
    return db.prepare(`
        SELECT * FROM rentals
        WHERE film_id = ? AND is_active = 1 AND expires_at > datetime('now')
        ORDER BY expires_at ASC
    `).all(filmId) as Rental[];
}

export function getActiveRentalCountForFilm(filmId: number): number {
    const row = db.prepare(`
        SELECT COUNT(*) as count FROM rentals
        WHERE film_id = ? AND is_active = 1 AND expires_at > datetime('now')
    `).get(filmId) as { count: number };
    return row.count;
}

export function getFilmStock(filmId: number): number {
    const row = db.prepare('SELECT stock FROM films WHERE id = ?').get(filmId) as { stock: number } | undefined;
    return row?.stock ?? COPIES_AUTRE;
}

export function getUserActiveRentals(userId: number): RentalWithFilm[] {
    const rows = db.prepare(`
        SELECT r.*, f.tmdb_id as f_tmdb_id, f.title as f_title, f.title_original as f_title_original,
               f.synopsis as f_synopsis, f.release_year as f_release_year, f.poster_url as f_poster_url,
               f.backdrop_url as f_backdrop_url, f.genres as f_genres, f.directors as f_directors,
               f.actors as f_actors, f.runtime as f_runtime,
               f.radarr_vo_id as f_radarr_vo_id, f.radarr_vf_id as f_radarr_vf_id,
               f.aisle as f_aisle, f.is_nouveaute as f_is_nouveaute, f.is_available as f_is_available,
               f.transcode_status as f_transcode_status, f.transcode_progress as f_transcode_progress,
               f.transcode_error as f_transcode_error, f.file_path_vo_transcoded as f_file_path_vo_transcoded,
               f.file_path_vf_transcoded as f_file_path_vf_transcoded, f.created_at as f_created_at,
               f.subtitle_fr_vtt as f_subtitle_fr_vtt, f.subtitle_en_vtt as f_subtitle_en_vtt,
               f.vf_unplayable as f_vf_unplayable, f.vo_unplayable as f_vo_unplayable
        FROM rentals r
        JOIN films f ON r.film_id = f.id
        WHERE r.user_id = ? AND r.is_active = 1 AND r.expires_at > datetime('now')
        ORDER BY r.rented_at DESC
    `)
    // Projection JOIN à colonnes préfixées f_ : pas de type de ligne dédié tant que la forme du film
    // d'une location n'est pas unifiée avec enrichRental (voir la note sur parseFilm dans lib/films.ts).
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    .all(userId) as any[];

    return rows.map(row => {
        const film = parseFilm({
            id: row.film_id, tmdb_id: row.f_tmdb_id, title: row.f_title,
            title_original: row.f_title_original, synopsis: row.f_synopsis,
            release_year: row.f_release_year, poster_url: row.f_poster_url,
            backdrop_url: row.f_backdrop_url, genres: row.f_genres, directors: row.f_directors,
            actors: row.f_actors, runtime: row.f_runtime,
            radarr_vo_id: row.f_radarr_vo_id, radarr_vf_id: row.f_radarr_vf_id,
            aisle: row.f_aisle, is_nouveaute: row.f_is_nouveaute, is_available: row.f_is_available,
            transcode_status: row.f_transcode_status, transcode_progress: row.f_transcode_progress,
            transcode_error: row.f_transcode_error, file_path_vo_transcoded: row.f_file_path_vo_transcoded,
            file_path_vf_transcoded: row.f_file_path_vf_transcoded, created_at: row.f_created_at,
            subtitle_fr_vtt: row.f_subtitle_fr_vtt, subtitle_en_vtt: row.f_subtitle_en_vtt,
            vf_unplayable: row.f_vf_unplayable, vo_unplayable: row.f_vo_unplayable,
        });

        const expiresAt = new Date(row.expires_at + 'Z');
        const now = new Date();
        const timeRemaining = Math.max(0, Math.floor((expiresAt.getTime() - now.getTime()) / 60000));

        const streamingUrls = buildStreamingUrls(film, row.symlink_uuid);

        return { ...row, film, streaming_urls: streamingUrls, time_remaining: timeRemaining } as RentalWithFilm;
    });
}

// History rows are a SUPERSET of Rental (all rental columns are preserved, so existing callers like
// lib/chat.ts that read r.film_id / r.rented_at keep working) + the film title/poster joined in, so the
// client can render a useful list even for films no longer in the loaded 3D catalogue. LEFT JOIN so a
// deleted film still yields a row (title null).
export type RentalHistoryEntry = Rental & {
    film_title: string | null;
    film_poster_url: string | null;
};

export function getUserRentalHistory(userId: number): RentalHistoryEntry[] {
    return db.prepare(`
        SELECT r.*, f.title AS film_title, f.poster_url AS film_poster_url
        FROM rentals r
        LEFT JOIN films f ON f.id = r.film_id
        WHERE r.user_id = ?
        ORDER BY r.rented_at DESC
    `).all(userId) as RentalHistoryEntry[];
}

export function hasUserRentedFilm(userId: number, filmId: number): boolean {
    const rental = db.prepare(`
        SELECT 1 FROM rentals WHERE user_id = ? AND film_id = ?
    `).get(userId, filmId);
    return !!rental;
}

export function getFilmRentalStatus(filmId: number, userId: number | null): RentalStatus {
    const stock = getFilmStock(filmId);
    const activeRentals = getActiveRentalsForFilm(filmId);
    const activeCount = activeRentals.length;
    // Stock − locations en cours − tenues valables des AUTRES : le titulaire d'une tenue voit son exemplaire libre.
    const availableCopies = freeCopiesFor(filmId, userId);

    const userRental = userId
        ? activeRentals.find(r => r.user_id === userId)
        : undefined;

    const allRented = availableCopies <= 0;
    const earliestReturn = allRented && activeRentals.length > 0
        ? activeRentals[0].expires_at
        : undefined;

    const reservation = myReservationFor(filmId, userId);

    return {
        is_rented: allRented,
        rented_by_current_user: !!userRental,
        rental: userRental ? enrichRental(userRental) || undefined : undefined,
        stock,
        active_rentals: activeCount,
        available_copies: availableCopies,
        earliest_return: earliestReturn,
        active_returns: activeRentals.map((r) => ({ expires_at: r.expires_at, mine: r.user_id === userId })),
        holds: filmHolds(filmId, userId),
        my_reservation: reservation === null
            ? null
            : reservation.state === 'tenue'
                ? { state: 'tenue', held_until: reservation.heldUntil }
                : { state: 'en-file', rank: reservation.rank },
    };
}

/**
 * Le refus d'une location faute d'exemplaire libre pour `userId` : réservé pour un autre membre (l'échéance la plus
 * proche) quand une tenue en retire un, sinon toutes les copies sont louées.
 */
function noCopyError(filmId: number, userId: number): Error {
    const othersHold = filmHolds(filmId, userId).find((h) => !h.mine);
    if (othersHold) {
        return new Error(`Réservé pour un autre membre jusqu'au ${heldUntilText(othersHold.held_until)}.`);
    }
    const earliest = getActiveRentalsForFilm(filmId)[0]; // triées par fin croissante
    const remainingMinutes = earliest
        ? Math.max(0, Math.floor((new Date(earliest.expires_at + 'Z').getTime() - Date.now()) / 60000))
        : 0;
    return new Error(`Toutes les copies sont louées. Prochaine disponibilité dans ${Math.ceil(remainingMinutes / 60)}h.`);
}

function enrichRental(rental: Rental): RentalWithFilm | null {
    const film = getFilmById(rental.film_id);
    if (!film) return null;

    const expiresAt = new Date(rental.expires_at + 'Z');
    const now = new Date();
    const timeRemaining = Math.max(0, Math.floor((expiresAt.getTime() - now.getTime()) / 60000));

    const streamingUrls = buildStreamingUrls(film, rental.symlink_uuid);

    return {
        ...rental,
        film,
        streaming_urls: streamingUrls,
        time_remaining: timeRemaining
    };
}

export async function rentFilm(userId: number, filmId: number): Promise<RentalWithFilm> {
    const film = getFilmById(filmId);
    if (!film) {
        throw new Error('Film non trouvé');
    }

    if (!film.is_available) {
        throw new Error('Ce film n\'est pas disponible');
    }

    // Plus aucune version jouable (fichiers absents, ou marqués illisibles par scripts/media-check.ts --mark) : refus
    // avant le stock et les crédits, donc aucun crédit dépensé. Le mode FORCED_RENTAL_* sert sa propre vidéo.
    const playable = playableVersions(film);
    if (!IS_FORCED_RENTAL_MODE && !playable.vf && !playable.vo) {
        throw new Error("Ce film n'a aucune version lisible pour le moment");
    }

    // La file avance d'abord : un exemplaire revenu (location expirée que le nettoyage n'a pas encore close, tenue
    // échue) va au premier de la file avant qu'un passant ne le prenne.
    advanceQueue(filmId);

    // Check if this user already has an active rental for this film
    const userExistingRental = getActiveRentalsForFilm(filmId).find(r => r.user_id === userId);
    if (userExistingRental) {
        return enrichRental(userExistingRental)!;
    }

    // Exemplaires libres pour ce visiteur : stock − locations en cours − tenues des autres comptes.
    if (freeCopiesFor(filmId, userId) <= 0) {
        throw noCopyError(filmId, userId);
    }

    const tier = getFilmTier(film);
    const cost = RENTAL_COSTS[tier];
    const user = db.prepare('SELECT credits FROM users WHERE id = ?').get(userId) as { credits: number };
    if (user.credits < cost) {
        throw new Error(`Crédits insuffisants (${cost} requis, ${user.credits} disponibles)`);
    }

    const symlinks = IS_FORCED_RENTAL_MODE
        ? { uuid: `forced-${randomUUID()}` }
        : await createRentalSymlinks(film.tmdb_id, {
            // Tous les fichiers transcodés sont liés, version marquée comprise : son adresse est masquée par
            // buildStreamingUrls et le téléchargement ne la sert pas, tous deux relisant le drapeau à chaque appel —
            // une version démarquée pendant la location se lance donc aussitôt.
            vf: film.file_path_vf_transcoded,
            vo: film.file_path_vo_transcoded,
            subtitles: {
                fr: film.subtitle_fr_vtt,
                en: film.subtitle_en_vtt
            }
        });

    const durationMs = RENTAL_DURATIONS[tier];
    const expiresAt = new Date(Date.now() + durationMs)
        .toISOString()
        .replace('T', ' ')
        .replace('Z', '');

    try {
        db.transaction(() => {
            // Revérifié dans la transaction : pendant la création des liens, un retour a pu donner l'exemplaire au
            // premier de la file, ou un autre visiteur le louer. Jamais un exemplaire donné à deux personnes.
            if (freeCopiesFor(filmId, userId) <= 0) throw noCopyError(filmId, userId);

            db.prepare(`
                INSERT INTO rentals (user_id, film_id, symlink_uuid, expires_at)
                VALUES (?, ?, ?, ?)
            `).run(userId, filmId, symlinks.uuid, expiresAt);

            db.prepare('UPDATE users SET credits = credits - ? WHERE id = ?').run(cost, userId);

            // Sa réservation (tenue, ou encore en file) est utilisée : l'exemplaire n'est plus tenu.
            markUsed(userId, filmId);
        }).immediate();
    } catch (err) {
        if (!IS_FORCED_RENTAL_MODE) await deleteRentalSymlinks(symlinks.uuid).catch(() => {});
        throw err;
    }

    const rental = db.prepare(`
        SELECT * FROM rentals WHERE user_id = ? AND film_id = ? AND is_active = 1
    `).get(userId, filmId) as Rental;

    return enrichRental(rental)!;
}

export function updateWatchProgress(userId: number, filmId: number, progress: number, position?: number): void {
    const clampedProgress = Math.max(0, Math.min(100, Math.round(progress)));

    const rental = db.prepare(`
        SELECT * FROM rentals
        WHERE user_id = ? AND film_id = ? AND is_active = 1 AND expires_at > datetime('now')
    `).get(userId, filmId) as Rental | null;

    if (!rental) throw new Error('Location active non trouvée');

    // Premier lancement : noté avant toute écriture de position ou de progression (voir rental-marks.ts).
    markWatchStarted(db, rental.id);

    // Always update position if provided (position can go backward on rewind)
    if (position !== undefined) {
        const clampedPosition = Math.max(0, Number(position) || 0);
        db.prepare(`
            UPDATE rentals SET watch_position = ? WHERE id = ?
        `).run(clampedPosition, rental.id);
    }

    // Only update progress if it increased (no going backward)
    if (clampedProgress <= rental.watch_progress) return;

    db.prepare(`
        UPDATE rentals SET watch_progress = ? WHERE id = ?
    `).run(clampedProgress, rental.id);

    // Mark as completed when reaching 80%
    if (clampedProgress >= 80 && !rental.watch_completed_at) {
        db.prepare(`
            UPDATE rentals SET watch_completed_at = datetime('now') WHERE id = ?
        `).run(rental.id);
    }
}

const EXTENSION_HOURS = 48;
const EXTENSION_COST = 1;

export function extendRental(userId: number, filmId: number): RentalWithFilm {
    const rental = db.prepare(`
        SELECT * FROM rentals
        WHERE user_id = ? AND film_id = ? AND is_active = 1 AND expires_at > datetime('now')
    `).get(userId, filmId) as Rental | null;

    if (!rental) throw new Error('Location active non trouvée');
    if (rental.extension_used) throw new Error('Prolongation déjà utilisée');

    const user = db.prepare('SELECT credits FROM users WHERE id = ?').get(userId) as { credits: number };
    if (user.credits < EXTENSION_COST) throw new Error('Crédits insuffisants');

    const currentExpiry = new Date(rental.expires_at + 'Z');
    const newExpiry = new Date(currentExpiry.getTime() + EXTENSION_HOURS * 60 * 60 * 1000)
        .toISOString().replace('T', ' ').replace('Z', '');

    db.transaction(() => {
        db.prepare('UPDATE rentals SET expires_at = ?, extension_used = 1 WHERE id = ?')
            .run(newExpiry, rental.id);
        db.prepare('UPDATE users SET credits = credits - ? WHERE id = ?')
            .run(EXTENSION_COST, userId);
    })();

    return enrichRental(db.prepare('SELECT * FROM rentals WHERE id = ?').get(rental.id) as Rental)!;
}

export function claimRewindCredit(userId: number, filmId: number): void {
    const rental = db.prepare(`
        SELECT * FROM rentals
        WHERE user_id = ? AND film_id = ? AND is_active = 1
    `).get(userId, filmId) as Rental | null;

    if (!rental) throw new Error('Location non trouvée');
    if (rental.watch_progress < 80) throw new Error('Film non visionné (80% requis)');
    if (rental.rewind_claimed) throw new Error('Crédit rembobinage déjà réclamé');

    db.transaction(() => {
        db.prepare('UPDATE rentals SET rewind_claimed = 1 WHERE id = ?').run(rental.id);
        db.prepare('UPDATE users SET credits = credits + 1 WHERE id = ?').run(userId);
    })();
}

export function setViewingMode(userId: number, filmId: number, mode: 'sur_place'): RentalWithFilm {
    const rental = db.prepare(`
        SELECT * FROM rentals
        WHERE user_id = ? AND film_id = ? AND is_active = 1 AND expires_at > datetime('now')
    `).get(userId, filmId) as Rental | null;

    if (!rental) throw new Error('Location active non trouvée');

    db.prepare('UPDATE rentals SET viewing_mode = ? WHERE id = ?').run(mode, rental.id);

    return enrichRental(db.prepare('SELECT * FROM rentals WHERE id = ?').get(rental.id) as Rental)!;
}

function sanitizeDownloadName(name: string): string {
    return name
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-zA-Z0-9._-]+/g, '_')
        .replace(/_+/g, '_')
        .replace(/^_+|_+$/g, '') || 'film';
}

export async function getRentalDownloadSource(userId: number, filmId: number): Promise<RentalDownloadSource> {
    const rental = db.prepare(`
        SELECT * FROM rentals
        WHERE user_id = ? AND film_id = ? AND is_active = 1 AND expires_at > datetime('now')
    `).get(userId, filmId) as Rental | null;

    if (!rental) throw new Error('Location active non trouvée');

    const film = getFilmById(filmId);
    if (!film) throw new Error('Film non trouvé');

    if (FORCED_RENTAL_FILE_PATH) {
        try {
            await access(FORCED_RENTAL_FILE_PATH);
        } catch {
            throw new Error('FORCED_RENTAL_FILE_PATH est configuré mais le fichier est introuvable');
        }
        return {
            absolutePath: FORCED_RENTAL_FILE_PATH,
            filename: `${sanitizeDownloadName(film.title)}-FORCED.mp4`
        };
    }

    // La VF d'abord, sinon la VO. Le lien d'une version marquée illisible existe (rentFilm lie tous les fichiers) :
    // le drapeau, relu ici, est la seule garde qui l'empêche d'être servie.
    const playable = playableVersions(film);
    const candidates = [
        { playable: playable.vf, path: join(SYMLINKS_PATH, rental.symlink_uuid, 'film_vf.mp4'), suffix: 'VF' },
        { playable: playable.vo, path: join(SYMLINKS_PATH, rental.symlink_uuid, 'film_vo.mp4'), suffix: 'VO' },
    ];
    for (const candidate of candidates) {
        if (!candidate.playable) continue;
        try {
            await access(candidate.path);
        } catch {
            continue;
        }
        return {
            absolutePath: candidate.path,
            filename: `${sanitizeDownloadName(film.title)}-${candidate.suffix}.mp4`
        };
    }

    throw new Error('Aucun fichier vidéo disponible pour cette location');
}

const EARLY_RETURN_CREDIT = 1;

export async function returnFilm(userId: number, filmId: number): Promise<{ earlyReturnCredit: boolean }> {
    const rental = db.prepare(`
        SELECT * FROM rentals
        WHERE user_id = ? AND film_id = ? AND is_active = 1 AND expires_at > datetime('now')
    `).get(userId, filmId) as Rental | null;

    if (!rental) throw new Error('Location active non trouvée');

    const rentedAt = new Date(rental.rented_at + 'Z');
    const early = isEarlyReturn(rentedAt.getTime(), Date.now());

    await deleteRentalSymlinks(rental.symlink_uuid);

    db.transaction(() => {
        // Garde is_active = 1 : deux retours simultanés (deux onglets) passent le SELECT, un seul gagne ici et crédite.
        const updated = db.prepare("UPDATE rentals SET is_active = 0, returned_early = ?, returned_at = datetime('now') WHERE id = ? AND is_active = 1")
            .run(early ? 1 : 0, rental.id);
        if (updated.changes !== 1) throw new Error('Location active non trouvée');

        if (early) {
            db.prepare('UPDATE users SET credits = credits + ? WHERE id = ?')
                .run(EARLY_RETURN_CREDIT, userId);
        }

        // Dismiss any pending return requests for this rental
        db.prepare('UPDATE return_requests SET status = ? WHERE rental_id = ?')
            .run('dismissed', rental.id);
    })();

    // L'exemplaire rendu sert la file. Le retour est fait : un échec ici est journalisé, et le nettoyage suivant
    // (qui avance tout film ayant une file) rattrape.
    advanceQueueSafely(filmId);

    return { earlyReturnCredit: early };
}

/** Avance la file d'un film sans jamais faire échouer l'action qui l'a déclenchée. */
function advanceQueueSafely(filmId: number): void {
    try {
        advanceQueue(filmId);
    } catch (err) {
        console.warn(`[réservations] file du film ${filmId} non avancée`, (err as Error).message);
    }
}

export function createReturnRequest(filmId: number, requesterId: number): void {
    const activeRentals = getActiveRentalsForFilm(filmId);
    if (activeRentals.length === 0) throw new Error('Ce film n\'est pas loué');

    // Target the rental expiring soonest
    const targetRental = activeRentals[0];

    if (targetRental.user_id === requesterId) {
        throw new Error('Vous ne pouvez pas demander le retour de votre propre location');
    }

    // Rate limit: max 1 request per user per film per 24h
    const existing = db.prepare(`
        SELECT 1 FROM return_requests
        WHERE film_id = ? AND requester_id = ? AND created_at > datetime('now', '-24 hours')
    `).get(filmId, requesterId);
    if (existing) throw new Error('Vous avez déjà envoyé une notification pour ce film récemment');

    db.prepare(`
        INSERT INTO return_requests (film_id, requester_id, rental_id)
        VALUES (?, ?, ?)
    `).run(filmId, requesterId, targetRental.id);
}

export function getReturnRequestsForUser(userId: number): ReturnRequest[] {
    return db.prepare(`
        SELECT rr.*, f.title as film_title, u.username as requester_name
        FROM return_requests rr
        JOIN films f ON rr.film_id = f.id
        JOIN users u ON rr.requester_id = u.id
        JOIN rentals r ON rr.rental_id = r.id
        WHERE r.user_id = ? AND rr.status = 'pending'
        ORDER BY rr.created_at DESC
    `).all(userId) as ReturnRequest[];
}

export async function cleanupExpiredRentals(): Promise<number> {
    const expiredRentals = db.prepare(`
        SELECT * FROM rentals
        WHERE is_active = 1 AND expires_at <= datetime('now')
    `).all() as Rental[];

    for (const rental of expiredRentals) {
        await deleteRentalSymlinks(rental.symlink_uuid);
        db.prepare('UPDATE rentals SET is_active = 0, expired_at = expires_at WHERE id = ?').run(rental.id);
    }

    // Les files à avancer : chaque film dont une location vient d'expirer, plus (requête distincte) tout film qui a
    // quelqu'un en file ou une tenue échue — visible ou non : sur un film invisible, la tenue échue tombe quand même.
    const filmIds = new Set(expiredRentals.map((r) => r.film_id));
    const waiting = db.prepare(`
        SELECT DISTINCT film_id FROM reservations
        WHERE state = 'en-file' OR (state = 'tenue' AND held_until <= datetime('now'))
    `).all() as { film_id: number }[];
    for (const { film_id } of waiting) filmIds.add(film_id);
    for (const filmId of filmIds) advanceQueueSafely(filmId);

    return expiredRentals.length;
}
