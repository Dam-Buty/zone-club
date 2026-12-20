// La teinte des mains du visiteur (spec des mains, § 6.4) : un réglage qu'il fait lui-même à la borne, une colonne
// `users.hand_tone` (1 à 6, nulle = pas encore choisie). PATCH /api/me/hands l'écrit, GET /api/me la rend.
//
// La base arrive en paramètre (même patron que version-pref.ts) et la seule valeur importée passe par un chemin
// relatif portant l'extension `.ts` : Node charge ce module tel quel dans les tests, sur une base en mémoire.

import type { Db } from './cast-session-store';
import { parseHandTone } from '../src/utils/hand-tones.ts';
import type { HandTone } from '../src/utils/hand-tones.ts';

/** La teinte du compte, ou null. Une valeur illisible en base vaut null, sans lever : `/api/me` ne doit jamais échouer pour elle. */
export function readHandTone(db: Db, userId: number): HandTone | null {
  const row = db.prepare('SELECT hand_tone FROM users WHERE id = ?').get(userId) as { hand_tone: unknown } | undefined;
  return row ? parseHandTone(row.hand_tone) : null;
}

/** Enregistre la teinte du compte. */
export function writeHandTone(db: Db, userId: number, tone: HandTone): void {
  db.prepare('UPDATE users SET hand_tone = ? WHERE id = ?').run(tone, userId);
}

/** Le corps du PATCH : `{ tone }`, un nombre entier de 1 à 6. Tout le reste est refusé. */
export function parseHandToneBody(json: unknown): { ok: true; tone: HandTone } | { ok: false } {
  if (typeof json !== 'object' || json === null) return { ok: false };
  const tone = parseHandTone((json as { tone?: unknown }).tone);
  return tone === null ? { ok: false } : { ok: true, tone };
}
