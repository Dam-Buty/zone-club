import { db } from './db';
import { parisDay } from '../src/utils/server-date';

// Registre des crédits offerts (spec 2026-12-12 « Le Hess Quizz ») : le quiz et Michel partagent un plafond de 3
// crédits par jour civil de Paris ; le coup de pouce de départ (2 crédits, une fois par compte) est hors plafond.
// Chaque don écrit sa ligne et crédite le compte dans la même transaction ; `db.transaction` s'imbrique en point de
// sauvegarde quand l'appelant a déjà la sienne.

export type GiftSource = 'quiz' | 'michel' | 'debutant';

// 3 crédits par jour civil de Paris.
export const DAILY_GIFT_CAP = 3;
export const STARTER_GIFT = 2;

export interface GiftResult {
  given: number;
  newBalance: number;
}

const balanceOf = (userId: number): number =>
  (db.prepare('SELECT credits FROM users WHERE id = ?').get(userId) as { credits: number } | undefined)?.credits ?? 0;

/** Crédits offerts ce jour de Paris par le quiz et par Michel (le coup de pouce ne compte pas). */
export function giftsToday(userId: number, nowMs: number): number {
  const row = db.prepare(
    "SELECT COALESCE(SUM(amount), 0) AS total FROM credit_gifts WHERE user_id = ? AND day = ? AND source IN ('quiz', 'michel')",
  ).get(userId, parisDay(nowMs)) as { total: number };
  return row.total;
}

export function giftRoomToday(userId: number, nowMs: number): number {
  return Math.max(0, DAILY_GIFT_CAP - giftsToday(userId, nowMs));
}

/** Donne au plus `wanted` crédits, dans la limite de la place restante aujourd'hui. */
export const grantGift = db.transaction(
  (userId: number, source: 'quiz' | 'michel', wanted: number, nowMs: number): GiftResult => {
    const given = Math.max(0, Math.min(Math.floor(wanted), giftRoomToday(userId, nowMs)));
    if (given === 0) return { given: 0, newBalance: balanceOf(userId) };
    db.prepare('INSERT INTO credit_gifts (user_id, source, amount, day) VALUES (?, ?, ?, ?)')
      .run(userId, source, given, parisDay(nowMs));
    db.prepare('UPDATE users SET credits = credits + ? WHERE id = ?').run(given, userId);
    return { given, newBalance: balanceOf(userId) };
  },
);

export function hasStarterGift(userId: number): boolean {
  return db.prepare("SELECT 1 FROM credit_gifts WHERE user_id = ? AND source = 'debutant'").get(userId) !== undefined;
}

/** Le coup de pouce, une seule fois par compte : l'index unique partiel refuse la seconde ligne (`given` = 0). */
export const grantStarterGift = db.transaction((userId: number, nowMs: number): GiftResult => {
  const inserted = db.prepare(
    "INSERT OR IGNORE INTO credit_gifts (user_id, source, amount, day) VALUES (?, 'debutant', ?, ?)",
  ).run(userId, STARTER_GIFT, parisDay(nowMs));
  if (inserted.changes === 0) return { given: 0, newBalance: balanceOf(userId) };
  db.prepare('UPDATE users SET credits = credits + ? WHERE id = ?').run(STARTER_GIFT, userId);
  return { given: STARTER_GIFT, newBalance: balanceOf(userId) };
});
