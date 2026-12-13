// Le Hess Quizz dans la borne : textes, astuces de crédits, lignes du panneau et de « Mon compte »,
// compte à rebours, suites d'une réponse (logique pure, chargée telle quelle par Node dans les tests).
import type { QuizStatusResponse } from '../../api';
import { canRewind } from './kiosk-account-logic.ts';
import { EARLY_RETURN_MS, isEarlyReturn } from '../../utils/rental-rules.ts';
import { CLUB_TIME_ZONE } from '../../utils/server-date.ts';

const NBSP = '\u00a0';

export const QUIZ_NAME = 'Le Hess Quizz';
export const STARTER_TEXT =
  "T'as cramé tous tes crédits sans regarder un seul film jusqu'au bout ? Tiens, j'te file 2 crédits, va louer ton film. Tu me fais de la peine.";
export const STARTER_SIGNATURE = '— Michel';
export const STARTER_BUTTON = 'Merci Michel (+2 crédits)';
export const TIPS_TITLE = `Pour en regagner tout de suite${NBSP}:`;

export const QUIZ_TEXTS = {
  jouer: 'Jouer',
  suivante: 'Question suivante',
  fermer: 'Fermer',
  imageAlt: "Un détail d'une image du film",
  panne: 'Le Hess Quizz ne répond pas. Réessayez dans un instant.',
  reponsePerdue: "Votre réponse n'est pas partie. Touchez-la à nouveau.",
  cadeauPerdu: "Le cadeau n'a pas pu être reçu. Réessayez dans un instant.",
};

/** Pourquoi le panneau « Crédits insuffisants » s'ouvre : depuis une fiche (avec de quoi reprendre) ou depuis « Mon compte ». */
export type CreditHelpRequest =
  | { from: 'fiche'; filmTitle: string; cost: number; resume: () => void }
  | { from: 'compte'; start: 'quiz' | 'panneau' };

export type CreditTip = { kind: 'rembobiner' | 'rendre' | 'critique'; filmId: number; text: string };

/** « 21 h 40 », « 9 h 05 » : l'heure sur 24 h sans zéro devant, les minutes sur deux chiffres, deux espaces insécables autour du « h ». */
function hourText(atMs: number, timeZone: string): string {
  const parts = new Intl.DateTimeFormat('fr-FR', {
    hour: 'numeric',
    minute: '2-digit',
    hourCycle: 'h23',
    timeZone,
  }).formatToParts(new Date(atMs));
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === type)?.value ?? '';
  // `Number` retire un zéro de tête que certaines versions d'ICU gardent en français (« 0 h 15 » reste juste).
  return `${Number(part('hour'))}${NBSP}h${NBSP}${part('minute')}`;
}

/** Ce qui rapporte un crédit tout de suite : rembobiner, puis rendre dans les 8 h, puis écrire une critique. */
export function creditTips(i: {
  rentals: ReadonlyArray<{ filmId: number; rentedAt: number; watchProgress: number; rewindClaimed: boolean }>;
  reviewableFilmIds: readonly number[];
  titleOf: (filmId: number) => string | null;
  nowMs: number;
  timeZone?: string;
}): CreditTip[] {
  const zone = i.timeZone ?? CLUB_TIME_ZONE;
  const tips: CreditTip[] = [];
  for (const r of i.rentals) {
    const title = i.titleOf(r.filmId);
    if (title !== null && canRewind(r)) tips.push({ kind: 'rembobiner', filmId: r.filmId, text: `Rembobiner « ${title} »` });
  }
  for (const r of i.rentals) {
    const title = i.titleOf(r.filmId);
    if (title !== null && isEarlyReturn(r.rentedAt, i.nowMs)) {
      tips.push({ kind: 'rendre', filmId: r.filmId, text: `Rendre « ${title} » avant ${hourText(r.rentedAt + EARLY_RETURN_MS, zone)}` });
    }
  }
  for (const filmId of i.reviewableFilmIds) {
    const title = i.titleOf(filmId);
    if (title !== null) tips.push({ kind: 'critique', filmId, text: `Écrire votre critique de « ${title} »` });
  }
  return tips;
}

export function questionsLeftText(n: number): string {
  return `encore ${n} question${n > 1 ? 's' : ''} aujourd'hui`;
}

export type HelpQuizLine =
  | { kind: 'quiz'; title: string; detail: string }
  | { kind: 'coup-de-pouce' }
  | { kind: 'info'; text: string }
  | { kind: 'aucun' };

export function helpQuizLine(status: QuizStatusResponse | null): HelpQuizLine {
  if (!status) return { kind: 'aucun' };
  if (status.kind === 'quiz') {
    return { kind: 'quiz', title: `${QUIZ_NAME}${NBSP}: +1 crédit par bonne réponse`, detail: questionsLeftText(status.questionsLeft) };
  }
  if (status.kind === 'coup-de-pouce') return { kind: 'coup-de-pouce' };
  if (status.reason === 'plafond') return { kind: 'info', text: 'Vous avez gagné vos 2 crédits du jour. Revenez demain.' };
  if (status.reason === 'questions') return { kind: 'info', text: "Plus de question aujourd'hui. Revenez demain." };
  // Coup de pouce déjà reçu, aucun film vu jusqu'au bout : le chemin vers le quiz.
  if (status.reason === 'aucun-film') return { kind: 'info', text: "Regardez un film jusqu'au bout pour jouer au Hess Quizz." };
  // Le solde n'est pas à zéro (1 crédit devant un film à 2, ou un crédit tout juste gagné).
  return { kind: 'info', text: 'Un film à 1 crédit reste possible.' };
}

export function accountQuizLine(
  status: QuizStatusResponse | null,
  credits: number,
): { label: string; detail: string | null; button: { label: string; start: 'quiz' | 'panneau' } | null } | null {
  if (!status || credits !== 0) return null;
  if (status.kind === 'quiz') {
    return { label: QUIZ_NAME, detail: questionsLeftText(status.questionsLeft), button: { label: QUIZ_TEXTS.jouer, start: 'quiz' } };
  }
  if (status.kind === 'coup-de-pouce') {
    return { label: 'Un cadeau de Michel', detail: null, button: { label: 'Voir', start: 'panneau' } };
  }
  if (status.reason === 'plafond') {
    return { label: QUIZ_NAME, detail: 'vos 2 crédits du jour sont gagnés, revenez demain', button: null };
  }
  if (status.reason === 'questions') {
    return { label: QUIZ_NAME, detail: "plus de question aujourd'hui, revenez demain", button: null };
  }
  return null;
}

export function answerLine(r: { outcome: 'juste' | 'faux' | 'temps'; answer: string; credited: number }): string {
  if (r.outcome === 'juste') {
    return r.credited > 0 ? `Bonne réponse${NBSP}! +${r.credited} crédit${r.credited > 1 ? 's' : ''}` : `Bonne réponse${NBSP}! Vos 2 crédits du jour sont déjà gagnés.`;
  }
  if (r.outcome === 'faux') return `Raté${NBSP}: c'était ${r.answer}.`;
  return `Temps écoulé${NBSP}: c'était ${r.answer}.`;
}

/**
 * Le message d'une panne sur l'écran du quiz. « Votre réponse n'est pas partie » seulement pour un choix touché :
 * le « temps écoulé » qui part de lui-même à l'échéance, comme toute autre panne, dit que le quiz ne répond pas.
 */
export function quizFailureText(i: { failed: boolean; lostChoice: boolean }): string | null {
  if (!i.failed) return null;
  return i.lostChoice ? QUIZ_TEXTS.reponsePerdue : QUIZ_TEXTS.panne;
}

/** Une question laissée en plan (écran fermé, réseau perdu) : son énoncé, puis son résultat (spec § 7.6). */
export function expiredLine(e: { prompt: string; answer: string }): { question: string; result: string } {
  return {
    question: `Question précédente${NBSP}: ${e.prompt}`,
    result: `Temps écoulé${NBSP}: c'était ${e.answer}.`,
  };
}

/** Secondes affichées : arrondies au-dessus, jamais négatives. */
export function secondsShown(deadlineAtMs: number, nowMs: number): number {
  return Math.max(0, Math.ceil((deadlineAtMs - nowMs) / 1000));
}

export function afterAnswerActions(i: { next: QuizStatusResponse; credits: number; request: CreditHelpRequest }): ('suivante' | 'louer' | 'fermer')[] {
  const out: ('suivante' | 'louer' | 'fermer')[] = [];
  if (i.next.kind === 'quiz') out.push('suivante');
  if (i.request.from === 'fiche' && i.credits >= i.request.cost) out.push('louer');
  out.push('fermer');
  return out;
}
