// Lecture des dates envoyées par le serveur, et l'écriture d'une échéance au format de la borne.
//
// SQLite les stocke en UTC, sans fuseau : « 2026-11-18 18:00:56.106 ». Passée telle quelle à
// `new Date()`, une telle chaîne est prise pour une heure LOCALE (et certains navigateurs la
// refusent) : une location qui expire à 19:00, heure de Paris, s'affichait « jusqu'à 18:00 ».
//
// Module sans import : il est chargé tel quel par Node dans les tests.

/** Le fuseau du club : une échéance se dit à l'heure de Paris, sur la fiche comme dans un avis écrit par le serveur. */
export const CLUB_TIME_ZONE = 'Europe/Paris';

/** Le jour civil à Paris, « AAAA-MM-JJ » : la borne compte « par jour » d'après lui, pas d'après l'UTC du serveur. */
export function parisDay(ms: number): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: CLUB_TIME_ZONE }).format(new Date(ms));
}

/** Le jour de la semaine à Paris : 1 (lundi) à 7 (dimanche). */
export function parisWeekday(ms: number): number {
  const name = new Intl.DateTimeFormat('en-US', { timeZone: CLUB_TIME_ZONE, weekday: 'short' }).format(new Date(ms));
  return ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].indexOf(name) + 1;
}

/** La semaine de Paris, nommée par son lundi (« AAAA-MM-JJ ») : du lundi 0 h au dimanche minuit, heure de Paris. */
export function parisWeek(ms: number): string {
  const [y, m, d] = parisDay(ms).split('-').map(Number);
  // Calcul en UTC pur sur la date civile de Paris : pas de décalage d'heure d'été à craindre.
  return new Date(Date.UTC(y, m - 1, d - (parisWeekday(ms) - 1))).toISOString().slice(0, 10);
}

const NBSP = ' ';

/**
 * « 27 novembre à 21:40 », « 1er décembre à 09:05 » : une échéance au format de la borne, partagé par `formatUntil`
 * (src/components/kiosk/kiosk-logic.ts) et `heldUntilText` (lib/reservations.ts). Espaces insécables entre le jour et
 * le mois et entre « à » et l'heure (la date ne se coupe pas en fin de ligne). Heure de Paris par défaut, quel que soit
 * le fuseau de l'appareil ; un autre fuseau ne sert qu'aux tests.
 */
export function untilText(atMs: number, timeZone: string = CLUB_TIME_ZONE): string {
  if (!Number.isFinite(atMs)) return 'Invalid Date'; // ce que disait toLocaleString : jamais d'exception à l'affichage
  const parts = new Intl.DateTimeFormat('fr-FR', {
    day: 'numeric',
    month: 'long',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    timeZone,
  }).formatToParts(new Date(atMs));
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === type)?.value ?? '';
  const day = part('day');
  return `${day === '1' ? '1er' : day}${NBSP}${part('month')} à${NBSP}${part('hour')}:${part('minute')}`;
}

const HAS_ZONE = /(?:Z|[+-]\d{2}:?\d{2})$/i;

/** Millisecondes depuis l'époque, ou NaN si la valeur est absente ou illisible. */
export function parseServerDate(value: string | null | undefined): number {
  if (!value) return NaN;
  const iso = value.trim().replace(' ', 'T');
  return Date.parse(HAS_ZONE.test(iso) ? iso : `${iso}Z`);
}
