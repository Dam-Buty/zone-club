// L'état de chaque exemplaire d'un film, pour la fiche de la borne (spec § 7 bis.2).
import { formatUntil } from './kiosk-logic.ts';
import { RESERVATION_TEXTS } from './kiosk-reservation-logic.ts';

export type CopyLine = { n: number; available: boolean; text: string };

/**
 * Une ligne par exemplaire : les loués d'abord (dans l'ordre des retours), puis ceux tenus pour une réservation (spec
 * 2026-11-30, § 8 : « réservé pour vous » ou « réservé »), puis les disponibles. `max(stock, locations + tenues)` lignes :
 * une location ou une tenue en trop (stock réduit depuis) n'est jamais cachée. `null` tant que le détail est inconnu.
 * `timeZone` ne sert qu'aux tests.
 */
export function copyLines(
  i: {
    stock: number;
    returns: ReadonlyArray<{ atMs: number; mine: boolean }>;
    holds?: ReadonlyArray<{ atMs: number; mine: boolean }>;
  } | null,
  timeZone?: string,
): CopyLine[] | null {
  if (!i) return null;
  const holds = i.holds ?? [];
  const total = Math.max(i.stock, i.returns.length + holds.length);
  const lines: CopyLine[] = [];
  for (let k = 0; k < total; k++) {
    const r = i.returns[k];
    const h = r ? undefined : holds[k - i.returns.length];
    let text = 'disponible';
    if (r) {
      const known = Number.isFinite(r.atMs);
      text = r.mine
        ? known ? `loué par vous · jusqu'au ${formatUntil(r.atMs, timeZone)}` : 'loué par vous'
        : known ? `loué · retour prévu le ${formatUntil(r.atMs, timeZone)}` : 'loué';
    } else if (h) {
      // Tenu pour moi : sans date, la ligne d'état « Réservé pour vous jusqu'au … » la donne (R3 de la revue finale).
      text = h.mine ? RESERVATION_TEXTS.ligneMoi : RESERVATION_TEXTS.ligneAutre(h.atMs, timeZone);
    }
    lines.push({ n: k + 1, available: !r && !h, text });
  }
  return lines;
}
