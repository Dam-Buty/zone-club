// Réserver un film loué depuis la borne (spec 2026-11-30-borne-commandes-reservations, § 8) : la logique pure de la
// fiche (tâche 3 de la livraison 4) et de « Mes réservations » dans « Mon compte » (tâche 4). Les refus du serveur
// (erreurLimite, erreurDeja, refusLocation…) sont écrits par lib/reservations.ts et montrés tels quels.

import { formatUntil } from './kiosk-logic.ts';
import { parseServerDate } from '../../utils/server-date.ts';
import type { ReservationItem } from '../../api';

/** « 1er », puis « 2e », « 3e »… — la place dans la file. */
export function ordinal(n: number): string {
  return n === 1 ? '1er' : `${n}e`;
}

/** Une échéance « 27 novembre à 21:40 » ; `null` si elle est illisible (la ligne se dit alors sans date). */
function until(atMs: number, timeZone?: string): string | null {
  return Number.isFinite(atMs) ? formatUntil(atMs, timeZone) : null;
}

/** Les textes de la réservation, mot pour mot. Les échéances sont des millisecondes ; `timeZone` ne sert qu'aux tests. */
export const RESERVATION_TEXTS = {
  reserver: 'Réserver',
  annuler: 'Annuler ma réservation',
  rang: (rank: number) => `Vous êtes ${ordinal(rank)} dans la file`,
  pourMoi: (atMs: number, timeZone?: string) => {
    const at = until(atMs, timeZone);
    return at ? `Réservé pour vous jusqu'au ${at}` : 'Réservé pour vous';
  },
  ligneAutre: (atMs: number, timeZone?: string) => {
    const at = until(atMs, timeZone);
    return at ? `réservé · jusqu'au ${at}` : 'réservé';
  },
  // Sans date : la ligne d'état de la fiche (`pourMoi`, au-dessus des exemplaires) la donne déjà — une seule fois.
  ligneMoi: 'réservé pour vous',
  okTitre: 'Réservation enregistrée',
  okTexte: (rank: number) =>
    `Vous êtes ${ordinal(rank)} dans la file. Quand un exemplaire reviendra, il vous sera gardé 6 heures : la borne vous le dira à votre prochaine visite.`,
  annulerTitre: 'Annuler la réservation ?',
  annulerTexte: 'Vous perdrez votre place dans la file.',
  annulerOui: 'Annuler la réservation',
  annulerNon: 'Garder',
  compteTitre: 'Mes réservations',
  compteVide: 'Aucune réservation. Quand toutes les cassettes d\'un film sont louées, « Réserver » vous place dans la file.',
  compteTenue: (atMs: number, timeZone?: string) => `À louer avant le ${until(atMs, timeZone) ?? '—'}`,
  compteAnnuler: 'Annuler',
  erreurAction: 'La réservation n\'a pas pu être enregistrée. Réessayez dans un instant.',
} as const;

/** La réservation du visiteur pour un film, telle que la fiche la connaît (échéance en millisecondes). */
export type MyReservation = { state: 'en-file'; rank: number } | { state: 'tenue'; untilMs: number } | null;

/** `my_reservation` du statut d'un film (`RentalStatus`), échéance UTC « AAAA-MM-JJ HH:MM:SS » lue en millisecondes. */
export function myReservationFrom(
  raw: { state: 'en-file'; rank: number } | { state: 'tenue'; held_until: string } | null | undefined,
): MyReservation {
  if (!raw) return null;
  return raw.state === 'en-file' ? { state: 'en-file', rank: raw.rank } : { state: 'tenue', untilMs: parseServerDate(raw.held_until) };
}

/** La ligne d'état de la fiche, au-dessus des exemplaires : le rang en file, l'échéance d'une tenue, rien sinon. */
export function reservationStatusLine(mine: MyReservation, timeZone?: string): string | null {
  if (!mine) return null;
  return mine.state === 'en-file' ? RESERVATION_TEXTS.rang(mine.rank) : RESERVATION_TEXTS.pourMoi(mine.untilMs, timeZone);
}

/**
 * Une ligne de « Mes réservations » : le rang d'une place en file, ou l'échéance d'un exemplaire tenu (`held`, que la
 * borne écrit en orange). Un rang absent ne fabrique pas de « undefinede ».
 */
export function reservationRow(item: ReservationItem, timeZone?: string): { text: string; held: boolean } {
  if (item.state === 'tenue') return { text: RESERVATION_TEXTS.compteTenue(parseServerDate(item.heldUntil), timeZone), held: true };
  return { text: item.rank === null ? 'Vous êtes dans la file' : RESERVATION_TEXTS.rang(item.rank), held: false };
}

export type ReservationCallResult<T> =
  | { status: 'ok'; value: T }
  | { status: 'busy' }
  | { status: 'error'; message: string; httpStatus: number | null };

/**
 * Un appel de réservation (réserver ou annuler). Le verrou rend l'appui suivant sans effet tant que le premier n'a pas
 * répondu. Un refus du serveur (`ApiError` 4xx) est montré avec son texte ; sans réponse du serveur, ou sur une panne
 * du serveur (5xx, statut gardé), `erreurAction`.
 */
export async function reservationCall<T>(call: () => Promise<T>, lock: { busy: boolean }): Promise<ReservationCallResult<T>> {
  if (lock.busy) return { status: 'busy' };
  lock.busy = true;
  try {
    return { status: 'ok', value: await call() };
  } catch (error) {
    const status = (error as { status?: unknown } | null)?.status;
    const httpStatus = typeof status === 'number' ? status : null;
    if (httpStatus !== null && httpStatus < 500 && error instanceof Error && error.message) {
      return { status: 'error', message: error.message, httpStatus };
    }
    return { status: 'error', message: RESERVATION_TEXTS.erreurAction, httpStatus };
  } finally {
    lock.busy = false;
  }
}
