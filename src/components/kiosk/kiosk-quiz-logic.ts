// Le Hess Quizz dans la borne : textes, astuces de crédits, lignes du panneau et de « Mon compte »,
// compte à rebours, suites d'une réponse (logique pure, chargée telle quelle par Node dans les tests).
import type { QuizGameOutcome, QuizStatusResponse } from '../../api';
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
  reprendre: 'Reprendre',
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

export function gamesLeftText(n: number): string {
  return `encore ${n} partie${n > 1 ? 's' : ''} cette semaine`;
}

export function progressText(position: number, of: number): string {
  return `question ${position} sur ${of}`;
}

/** « partie en cours : question 3 sur 4 » : la question ouverte, sinon la suivante à poser. */
function gameInProgressText(status: Extract<QuizStatusResponse, { kind: 'quiz' }>): string | null {
  if (!status.game) return null;
  const n = status.open ? status.open.position : status.game.asked + 1;
  return `partie en cours${NBSP}: ${progressText(n, status.game.of)}`;
}

export type HelpQuizLine =
  | { kind: 'quiz'; title: string; detail: string; button: string }
  | { kind: 'coup-de-pouce' }
  | { kind: 'info'; text: string }
  | { kind: 'aucun' };

export function helpQuizLine(status: QuizStatusResponse | null, hint: { credits: number; cost: number | null }): HelpQuizLine {
  if (!status) return { kind: 'aucun' };
  if (status.kind === 'quiz') {
    const running = gameInProgressText(status);
    if (running) return { kind: 'quiz', title: QUIZ_NAME, detail: running, button: QUIZ_TEXTS.reprendre };
    return {
      kind: 'quiz',
      title: `${QUIZ_NAME}${NBSP}: jusqu'à 3 crédits en 4 questions`,
      detail: gamesLeftText(status.gamesLeftThisWeek),
      button: QUIZ_TEXTS.jouer,
    };
  }
  if (status.kind === 'coup-de-pouce') return { kind: 'coup-de-pouce' };
  if (status.reason === 'jour') {
    return { kind: 'info', text: `Vous avez joué aujourd'hui. Revenez ${status.gamesLeftThisWeek === 0 ? 'lundi' : 'demain'}.` };
  }
  if (status.reason === 'semaine') return { kind: 'info', text: 'Vos 3 parties de la semaine sont jouées. Revenez lundi.' };
  if (status.reason === 'plafond') return { kind: 'info', text: 'Vous avez reçu vos 3 crédits offerts du jour. Revenez demain.' };
  // Coup de pouce déjà reçu, aucun film vu jusqu'au bout : le chemin vers le quiz.
  if (status.reason === 'aucun-film') return { kind: 'info', text: "Regardez un film jusqu'au bout pour jouer au Hess Quizz." };
  // Le solde n'est pas à zéro : seul un film à 1 crédit devant un solde de 1 reste possible.
  if (hint.credits === 1 && hint.cost === 2) return { kind: 'info', text: 'Un film à 1 crédit reste possible.' };
  return { kind: 'aucun' };
}

export function accountQuizLine(
  status: QuizStatusResponse | null,
  credits: number,
): { label: string; detail: string | null; button: { label: string; start: 'quiz' | 'panneau' } | null } | null {
  if (!status) return null;
  // Une partie en cours se reprend quel que soit le solde.
  if (status.kind === 'quiz') {
    const running = gameInProgressText(status);
    if (running) return { label: QUIZ_NAME, detail: running, button: { label: QUIZ_TEXTS.reprendre, start: 'quiz' } };
  }
  if (credits !== 0) return null;
  if (status.kind === 'quiz') {
    return { label: QUIZ_NAME, detail: gamesLeftText(status.gamesLeftThisWeek), button: { label: QUIZ_TEXTS.jouer, start: 'quiz' } };
  }
  if (status.kind === 'coup-de-pouce') {
    return { label: 'Un cadeau de Michel', detail: null, button: { label: 'Voir', start: 'panneau' } };
  }
  if (status.reason === 'jour') {
    return { label: QUIZ_NAME, detail: `vous avez joué aujourd'hui, revenez ${status.gamesLeftThisWeek === 0 ? 'lundi' : 'demain'}`, button: null };
  }
  if (status.reason === 'semaine') {
    return { label: QUIZ_NAME, detail: 'vos 3 parties de la semaine sont jouées, revenez lundi', button: null };
  }
  if (status.reason === 'plafond') {
    return { label: QUIZ_NAME, detail: 'vos 3 crédits offerts du jour sont reçus, revenez demain', button: null };
  }
  return null;
}

export function answerLine(r: { outcome: 'juste' | 'faux' | 'temps'; answer: string }): string {
  if (r.outcome === 'juste') return `Bonne réponse${NBSP}!`;
  if (r.outcome === 'faux') return `Raté${NBSP}: c'était ${r.answer}.`;
  return `Temps écoulé${NBSP}: c'était ${r.answer}.`;
}

function creditsText(n: number): string {
  return `${n} crédit${n > 1 ? 's' : ''}`;
}

/** Le résultat d'une partie soldée : le barème, ou ce que le plafond du jour en a laissé. */
export function gameResultLine(g: QuizGameOutcome): string {
  const score = `${g.correct} sur ${g.of}`;
  if (g.credited < g.reward) {
    if (g.credited === 0) return `${score}. Vos 3 crédits offerts du jour sont déjà atteints.`;
    return `${score}${NBSP}: +${creditsText(g.credited)}. Vos 3 crédits offerts du jour sont atteints.`;
  }
  if (g.correct >= 4) return `${score}${NBSP}! +3 crédits`;
  if (g.correct === 3) return `${score}${NBSP}: +2 crédits`;
  if (g.correct === 2) return `${score}${NBSP}: +1 crédit`;
  if (g.correct === 1) return `${score}${NBSP}: allez, 1 crédit pour la charité.`;
  return `${score}${NBSP}: pas de crédit cette fois.`;
}

export function nextGameText(gamesLeftThisWeek: number): string {
  return gamesLeftThisWeek === 0 ? 'Prochaine partie lundi.' : `Prochaine partie demain · ${gamesLeftText(gamesLeftThisWeek)}.`;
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
export function expiredLine(e: { intro: string | null; prompt: string; answer: string }): { question: string; result: string } {
  return {
    question: `Question précédente${NBSP}: ${e.intro ? `${e.intro} ` : ''}${e.prompt}`,
    result: `Temps écoulé${NBSP}: c'était ${e.answer}.`,
  };
}

/** Une partie soldée hors de l'écran du quiz (minuit passé, appli fermée) : ce qu'elle a rapporté. */
export function finishedLine(f: QuizGameOutcome): string {
  return `Partie précédente${NBSP}: ${f.correct} sur ${f.of}, ${f.credited > 0 ? `+${creditsText(f.credited)}` : 'pas de crédit'}.`;
}

/** Secondes affichées : arrondies au-dessus, jamais négatives. */
export function secondsShown(deadlineAtMs: number, nowMs: number): number {
  return Math.max(0, Math.ceil((deadlineAtMs - nowMs) / 1000));
}

export function afterAnswerActions(i: { done: boolean; credits: number; request: CreditHelpRequest }): ('suivante' | 'louer' | 'fermer')[] {
  if (!i.done) return ['suivante', 'fermer'];
  const out: ('suivante' | 'louer' | 'fermer')[] = [];
  if (i.request.from === 'fiche' && i.credits >= i.request.cost) out.push('louer');
  out.push('fermer');
  return out;
}
