// Les écrans en grand de la télécommande (§ 8 ter) : la fin du film sur l'afficheur — REW rembobine pour un crédit,
// comme à la borne —, l'attente de la télé, la liaison perdue et les échecs du Cast (tâche 13f), et l'annonce qui fait
// défiler leur première ligne par cases à leur arrivée (§ 8.2). Logique pure, sans React : Node la charge telle quelle
// (tests/domain/remote-screens.test.mjs). Spec : docs/superpowers/specs/2026-12-15-telecommande-retro-design.md (§ 7,
// § 8.2, § 8 ter).
//
// Imports de valeur avec leur extension et vers des modules eux-mêmes chargeables : Node charge ce fichier sans transformation.

import { castDeviceLabel } from '../../../cast/cast-labels.ts';
import { CAST_STATUS_TIMEOUT_MS } from '../../../cast/cast-machine.ts';
import type { CastState } from '../../../cast/cast-machine';
import { REWIND_MS } from '../../kiosk/kiosk-account-logic.ts';
import { LCD_CELL_EM, LCD_LAYOUT, lcdGlyphs, lcdScrollStepCount, lcdSlice, lcdUsableCqh } from './lcd-font.ts';
import type { LcdInk } from './lcd-font.ts';
import { FAILURE_FIRST, askSizes, bigLcdOverflows, bigLcdSizes, hereKeyName, lcdBigCap, lcdLines, lcdReduce, lcdText } from './remote-logic.ts';
import type { CastScreenLcd, ConfirmAsk, HereVariant, LcdLines, LcdState, LcdView, RemoteKey, RemoteScreen } from './remote-logic.ts';

// ===== L'annonce : la première ligne défile par cases (§ 8.2, décision de Rusmir du 17/12) =====

/** La première ligne seule, à cette taille (cqh), le temps du défilement. */
export const ANNOUNCE_CQH = 70;
/** Un caractère entier entre toutes les ANNOUNCE_STEP_MS ; le texte sorti, la vitre reste vide ANNOUNCE_BLANK_MS. */
export const ANNOUNCE_STEP_MS = 300;
export const ANNOUNCE_BLANK_MS = 350;

/** Le nombre de cases de LCD_CELL_EM × ANNOUNCE_CQH dans la largeur utile de la vitre (6 pour la télécommande). */
export function announceCells(glass: { l: number; h: number }): number {
  return Math.floor(lcdUsableCqh(glass) / (LCD_CELL_EM * ANNOUNCE_CQH) + 1e-9);
}

/**
 * Une image de l'annonce. `scroll` : `shown`, calé à droite de la fenêtre (`cells` cases, centrée), suivi de `padEm` em
 * de cases vides ; `blank` : la vitre vide ; `full` : l'écran en grand, complet.
 */
export type AnnounceFrame = { phase: 'scroll'; shown: string; padEm: number } | { phase: 'blank' } | { phase: 'full' };

/** Le nombre de pas du défilement : un par caractère qui entre, puis un par case vide jusqu'à ce que tout soit sorti. */
function announceSteps(title: string, cells: number): number {
  return [...lcdGlyphs(title)].length + cells;
}

/**
 * L'image de l'annonce de `title` (la première ligne de l'écran) `elapsedMs` après son arrivée, dans une fenêtre de
 * `cells` cases. Au pas k (k = floor(elapsedMs / ANNOUNCE_STEP_MS)), les k premiers caractères de ce que la police écrit
 * (`lcdGlyphs`) sont entrés par la droite ; une fois le dernier entré, une case vide de plus à chaque pas, à droite
 * (`padEm`). `shown` : les derniers caractères entrés qui tiennent ENTIERS dans la fenêtre moins `padEm` — un caractère
 * étroit avance de sa propre largeur (`lcdScrollStepCount`, `lcdSlice`), jamais une grille fixe. Puis le blanc, puis
 * l'écran complet. Calculée sur le temps écoulé : une page revenue au premier plan tombe sur la bonne image.
 */
export function announceFrame(title: string, elapsedMs: number, cells: number): AnnounceFrame {
  const chars = [...lcdGlyphs(title)];
  const t = Math.max(0, Number.isNaN(elapsedMs) ? 0 : elapsedMs);
  const k = Math.floor(t / ANNOUNCE_STEP_MS);
  const steps = chars.length + cells;
  if (k >= steps) return t < steps * ANNOUNCE_STEP_MS + ANNOUNCE_BLANK_MS ? { phase: 'blank' } : { phase: 'full' };
  const entered: LcdInk = { icon: null, text: chars.slice(0, Math.min(k, chars.length)).join('') };
  const padEm = Math.round(Math.max(0, k - chars.length) * LCD_CELL_EM * 1000) / 1000;
  const room = cells * LCD_CELL_EM - padEm;
  return { phase: 'scroll', shown: lcdSlice(entered, lcdScrollStepCount(entered, room), room).text, padEm };
}

/**
 * Le temps écoulé (ms) où l'image de l'annonce change ensuite — le pas suivant, puis la fin du blanc —, ou null une fois
 * l'écran complet : la page ne se réveille qu'à ces heures-là (une minuterie, aucune boucle d'animation).
 */
export function announceNextAt(title: string, elapsedMs: number, cells: number): number | null {
  const steps = announceSteps(title, cells);
  const k = Math.floor(Math.max(0, elapsedMs) / ANNOUNCE_STEP_MS);
  if (k < steps) return (k + 1) * ANNOUNCE_STEP_MS;
  const end = steps * ANNOUNCE_STEP_MS + ANNOUNCE_BLANK_MS;
  return elapsedMs < end ? end : null;
}

/** Une annonce : l'écran arrivé et sa première ligne, l'heure de son arrivée, et le nombre d'appuis d'alors. */
export type Announce = { screen: RemoteScreen; first: string; at: number; presses: number };

/**
 * L'annonce de l'écran en grand affiché (`shown` : l'écran de la télécommande et sa première ligne ; null : autre chose à
 * l'afficheur — les lignes ordinaires, la question du § 7). Elle est identifiée par l'écran ET sa première ligne : elle
 * repart quand l'un ou l'autre change (« CONNEXION… » puis « CHARGEMENT… » ; la liaison perdue qui devient l'échec
 * `link_lost`, même première ligne mais PLAY n'y fait plus la même chose), ou que l'écran revient ; jamais quand une autre
 * ligne change (« APPEL DE … »). Rend le même objet tant qu'elle continue.
 */
export function announceFor(
  a: Announce | null, shown: { screen: RemoteScreen; first: string } | null, at: number, presses: number,
): Announce | null {
  if (shown === null) return null;
  if (a !== null && a.screen === shown.screen && a.first === shown.first) return a;
  return { screen: shown.screen, first: shown.first, at, presses };
}

/**
 * Ce que montre l'annonce à `now` : l'écran complet d'emblée avec « moins de mouvement », et dès qu'un appui a suivi son
 * arrivée (il l'arrête ; la touche agit comme sur l'écran complet) ; sinon l'image du temps écoulé.
 */
export function announceView(a: Announce | null, i: { now: number; presses: number; cells: number; reducedMotion: boolean }): AnnounceFrame {
  if (a === null || i.reducedMotion || i.presses !== a.presses) return { phase: 'full' };
  return announceFrame(a.first, i.now - a.at, i.cells);
}

// ===== La fin du film : REW rembobine pour un crédit (§ 8 ter, décision de Rusmir du 16/12) =====

/**
 * Le rembobinage de fin de film. `idle` : pas lancé (ou arrêté par STOP) ; `running` : lancé à `at` (ms, Date.now), le
 * crédit tombe à `at + REWIND_MS` ; `claiming` : l'échéance est passée, le crédit est demandé et la réponse attendue ;
 * `done` : le crédit est accordé ; `failed` : refusé, ou réseau en panne.
 */
export type EndRewind =
  | { kind: 'idle' } | { kind: 'running'; at: number } | { kind: 'claiming' } | { kind: 'done' } | { kind: 'failed' };
export const END_IDLE: EndRewind = { kind: 'idle' };

export type EndEvent =
  | { type: 'press'; key: RemoteKey; at: number }
  | { type: 'tick'; at: number }
  | { type: 'claimed'; ok: boolean };

/**
 * `claim` : réclamer le crédit (claimRewind, puis relire le compte) ; `leave` : sortir (le lecteur se ferme, le Cast
 * oublie le film) ; `ask-leave` : RETOUR pendant le rembobinage — la question « SORTIR SANS LE CRÉDIT ? » de lcdReduce,
 * même cycle qu'au § 7 ; `flash` : la ligne de la touche à presser et la diode clignotent deux fois.
 */
export type EndAct = 'claim' | 'leave' | 'ask-leave' | 'flash' | null;

/**
 * Le rembobinage de fin de film. REW lance le rembobinage s'il reste à faire (`idle` non réclamé) ou s'il a raté ; à
 * l'échéance (REWIND_MS, celle de la borne), le crédit se demande une seule fois, même vu en retard (page revenue au
 * premier plan) — un appui arrivé avant le minuteur, l'échéance passée, le demande d'abord et s'absorbe —, puis la
 * réponse : accordé → `done` (MERCI, seulement alors : spec § 8 ter), refusé → `failed`. STOP arrête le rembobinage sans
 * crédit ; la demande partie, plus rien ne l'annule. RETOUR sort au premier appui, sauf pendant le rembobinage
 * (`ask-leave`). LIGHT ne concerne pas la fin (le crochet inverse jour et nuit) ; toute autre touche → `flash` : jamais
 * un appui perdu sans signe (§ 6.4). `rewindClaimed` : la location dit le film déjà rembobiné.
 */
export function endReduce(s: EndRewind, e: EndEvent, rewindClaimed: boolean): { state: EndRewind; act: EndAct } {
  const same = (act: EndAct) => ({ state: s, act });
  if (e.type === 'claimed') return s.kind === 'claiming' ? { state: { kind: e.ok ? 'done' : 'failed' }, act: null } : same(null);
  if (s.kind === 'running' && e.at >= s.at + REWIND_MS) return { state: { kind: 'claiming' }, act: 'claim' };
  if (e.type === 'tick') return same(null);
  switch (e.key) {
    case 'light': return same(null);
    case 'rew':
      if ((s.kind === 'idle' && !rewindClaimed) || s.kind === 'failed') return { state: { kind: 'running', at: e.at }, act: null };
      return same('flash');
    case 'stop': return s.kind === 'running' ? { state: END_IDLE, act: null } : same('flash');
    case 'retour': return same(s.kind === 'running' ? 'ask-leave' : 'leave');
    default: return same('flash');
  }
}

/**
 * Un appui à la fin du film (fond de course ; Échap et E y arrivent comme RETOUR, remoteShortcut) : `endReduce` décide,
 * et l'afficheur `lcd` (lcdReduce) suit — pendant le rembobinage, RETOUR pose ou confirme la question « SORTIR SANS LE
 * CRÉDIT ? » (le cycle du § 7), et toute autre touche la fait tomber (`drop` : TÉLÉPHONE n'y pose pas la sienne).
 * `act` : `claim` (l'échéance passée, le crédit se demande), `leave` (sortir : appui hors du rembobinage, ou question
 * confirmée), `flash` (touche sans effet), `light` (jour et nuit, comme toujours), ou rien.
 */
export function endPress(
  end: EndRewind, lcd: LcdState, key: RemoteKey, at: number, rewindClaimed: boolean,
): { end: EndRewind; lcd: LcdState; act: 'claim' | 'leave' | 'flash' | 'light' | null } {
  const r = endReduce(end, { type: 'press', key, at }, rewindClaimed);
  if (r.act === 'ask-leave') {
    const asked = lcdReduce(lcd, { type: 'press', key: 'retour', at });
    return { end: r.state, lcd: asked.state, act: asked.act === 'confirm' ? 'leave' : null };
  }
  const dropped = lcdReduce(lcd, { type: 'drop', at }).state;
  return { end: r.state, lcd: dropped, act: r.act === null && key === 'light' ? 'light' : r.act };
}

/** L'heure (ms, Date.now) où le crédit du rembobinage tombe, ou null hors du rembobinage. */
export function endDeadline(s: EndRewind): number | null {
  return s.kind === 'running' ? s.at + REWIND_MS : null;
}

/** Le compteur du rembobinage se redessine à ce rythme (ms) : un compteur de bande qui file, sans boucle d'animation. */
export const END_COUNTER_MS = 200;

export type EndLcdInput = { rewindClaimed: boolean; duration: number; now: number; deviceName: string | null; title: string };

/**
 * Une ligne d'un écran en grand : son texte, sa taille au plus (cqh, à l'échelle du dessin), si elle nomme la touche à
 * presser (elle clignote lentement), et sa taille au moins — le titre du film, jamais sous les petites lignes de la
 * lecture (spec § 8 : « le titre du film, qui défile s'il est trop long ») ; les autres n'en ont pas.
 */
export type BigLcdLine = { text: string; maxCqh: number; blink: boolean; minCqh?: number };
export type EndLcd = { kind: 'big'; lines: BigLcdLine[] } | { kind: 'lines'; lines: LcdLines };

/** Les plafonds de la maquette (maquette-fin-du-film.webp), × LCD_BIG_SCALE : 1ʳᵉ ligne 34, 2ᵉ 26, la ligne qui nomme la touche 24. */
const END_CAP = { first: lcdBigCap(34), second: lcdBigCap(26), key: lcdBigCap(24) };

/**
 * Les lignes d'un écran en grand, chacune passée par `lcdText` ; `key` : celle qui nomme la touche à presser (elle
 * clignote) ; `title` : le titre du film (plancher LCD_LAYOUT.lineCqh). Les plafonds de la maquette de la fin du film
 * valent pour tous (maquette-ecrans-du-cast.webp : les mêmes).
 */
function bigLines(...lines: [string, ('key' | 'title')?][]): BigLcdLine[] {
  return lines.map(([text, role], n) => ({
    text: lcdText(text),
    maxCqh: n === 0 ? END_CAP.first : role === 'key' || n > 1 ? END_CAP.key : END_CAP.second,
    blink: role === 'key',
    ...(role === 'title' ? { minCqh: LCD_LAYOUT.lineCqh } : {}),
  }));
}

/** Un écran en grand de la fin du film. */
function bigScreen(...lines: [string, ('key' | 'title')?][]): EndLcd {
  return { kind: 'big', lines: bigLines(...lines) };
}

/**
 * Ce que dit l'afficheur à la fin du film (le tableau du § 8 ter) : en grand « FIN DU FILM » / « REMBOBINER ? +1 CRÉDIT »
 * / « APPUYER SUR REW » (ou « SORTIR : APPUYER SUR RETOUR » si le film est déjà rembobiné), « MERCI ! +1 CRÉDIT » (le
 * crédit accordé), « REMBOBINAGE RATÉ » ; pendant le rembobinage, les trois lignes habituelles — le titre, le compteur qui
 * va de la durée à 0:00:00 en REWIND_MS, « ◀◀ REMBOBINAGE » et « +1 CRÉDIT À 0:00:00 » —, gardées à 0:00:00 le temps de
 * la réponse du crédit.
 */
export function endLcd(s: EndRewind, i: EndLcdInput): EndLcd {
  switch (s.kind) {
    case 'running':
    case 'claiming': {
      const t = s.kind === 'claiming' ? 1 : Math.min(1, Math.max(0, (i.now - s.at) / REWIND_MS));
      const position = Number.isFinite(i.duration) && i.duration > 0 ? i.duration * (1 - t) : 0;
      const l = lcdLines({
        deviceName: i.deviceName, title: i.title, position, duration: i.duration, paused: false, halted: false, scan: null,
        version: null, volume: 0, muted: false, message: null,
      });
      return { kind: 'lines', lines: { ...l, bottom: ['◀◀ REMBOBINAGE', '', lcdText('+1 crédit à 0:00:00')] } };
    }
    case 'done': return bigScreen(['Merci ! +1 crédit'], ['Sortir : appuyer sur retour', 'key']);
    case 'failed': return bigScreen(['Rembobinage raté'], ['Réessayer : appuyer sur REW', 'key']);
    case 'idle':
      if (i.rewindClaimed) return bigScreen(['Fin du film'], ['Sortir : appuyer sur retour', 'key']);
      return bigScreen(['Fin du film'], ['Rembobiner ? +1 crédit'], ['Appuyer sur REW', 'key']);
  }
}

/** RETOUR pendant le rembobinage : la question du § 7, qui dit ce qu'on perd (maquette, écran 4). */
export const END_LEAVE_ASK: ConfirmAsk = { question: lcdText('Sortir sans le crédit ?'), press: lcdText('Réappuyer sur retour') };

/**
 * Un écran en grand mis en page : chaque ligne à sa taille (`bigLcdSizes`), et si elle défile (`scroll` : le titre qui ne
 * tient pas à son plancher, en boucle comme celui de la lecture) ; `first` identifie son annonce (§ 8.2).
 */
export type BigLcdView = { kind: 'big'; lines: { text: string; cqh: number; blink: boolean; scroll: boolean }[]; first: string };

/** Un écran en grand mis en page dans la vitre `glass` : chaque ligne à la taille qui tient (`bigLcdSizes`), ou qui défile. */
function bigView(lines: BigLcdLine[], glass: { l: number; h: number }): BigLcdView {
  const sizes = bigLcdSizes(lines, glass);
  return {
    kind: 'big',
    lines: lines.map((l, n) => ({ text: l.text, cqh: sizes[n], blink: l.blink, scroll: bigLcdOverflows(l.text, sizes[n], glass) })),
    first: lines[0].text,
  };
}

/**
 * L'afficheur à la fin du film : la question « SORTIR SANS LE CRÉDIT ? » tant qu'elle est armée (`ask`, son numéro) ET
 * que le rembobinage court — comme la question du § 7, en grand, sans annonce ; sinon `endLcd`, l'écran en grand mis en
 * page dans la vitre `glass`, ou les trois lignes du rembobinage.
 */
export function endView(s: EndRewind, i: EndLcdInput, ask: { seq: number } | null, glass: { l: number; h: number }): LcdView | BigLcdView {
  if (ask !== null && s.kind === 'running') {
    const size = askSizes(END_LEAVE_ASK, glass);
    return { kind: 'ask', question: END_LEAVE_ASK.question, press: END_LEAVE_ASK.press, questionCqh: size.question, pressCqh: size.press, key: `ask${ask.seq}` };
  }
  const lcd = endLcd(s, i);
  return lcd.kind === 'lines' ? lcd : bigView(lcd.lines, glass);
}

// ===== L'attente, la liaison perdue et les échecs du Cast (§ 8 ter, seconde moitié ; décision de Rusmir du 16/12) =====
// Les panneaux d'attente, de « La télé ne répond plus » et des échecs avaient gardé l'ancien style, et un échec fermait la
// télécommande au moment où le visiteur la regardait : l'afficheur les dit désormais en grand, avec la touche à presser.

/** Les trois écrans du Cast de remoteScreenFor que décide ce module, hors du film et de sa fin. */
export type CastScreen = Extract<RemoteScreen, 'waiting' | 'lost' | 'failed'>;

/** La télécommande montre l'attente, la liaison perdue ou un échec (ni le film, ni sa fin, ni rien). */
export function castScreen(s: RemoteScreen | null): s is CastScreen {
  return s === 'waiting' || s === 'lost' || s === 'failed';
}

export type ScreenLcdInput = {
  /** La phase du Cast : `choosing`, `connecting` ou `loading` disent quelle attente. */
  phase: CastState['phase'];
  deviceName: string | null;
  title: string;
  /** L'appareil : la touche TÉLÉPHONE porte son nom (TÉLÉPHONE, ORDINATEUR, TABLETTE), l'afficheur aussi. */
  here: HereVariant;
  /** PLAY vient de rappeler la télé (screenCalling) : « APPEL DE {TÉLÉ}… » le temps de sa réponse. */
  calling: boolean;
};

/** La ligne des deux autres issues de la liaison perdue et des échecs : regarder ici, ou sortir. */
function exitsLine(here: HereVariant): string {
  return `${hereKeyName(here)} : regarder ici · retour : sortir`;
}

/**
 * Ce que dit l'afficheur sur l'attente, la liaison perdue et les échecs (le tableau du § 8 ter), en grand, la ligne qui
 * nomme la touche à presser clignotant : le choix de la télé (la fenêtre de Google Cast est par-dessus : rien à presser),
 * « CONNEXION… » et le nom de la télé (castDeviceLabel : « LA TÉLÉ » inconnue), « CHARGEMENT… » et le titre, puis
 * « ANNULER : APPUYER SUR STOP » ; « LIAISON PERDUE », PLAY pour réessayer — « APPEL DE {TÉLÉ}… » le temps de la
 * réponse —, TÉLÉPHONE et RETOUR ; un échec (`s` : son avis, castScreenFor), sa première ligne de FAILURE_FIRST,
 * « REPRENDRE » après un arrêt venu de la télé.
 * Le nom de la télé est écrit en entier, à la taille qui tient (screenView) ; le titre aussi, jamais sous les petites
 * lignes de la lecture — trop long, il défile en boucle comme le titre de la lecture.
 */
export function screenLcd(s: CastScreenLcd, i: ScreenLcdInput): BigLcdLine[] {
  const tv = castDeviceLabel(i.deviceName);
  switch (s) {
    case 'waiting':
      if (i.phase === 'choosing') return bigLines(['Choix de la télé…'], ['Dans la fenêtre Google Cast']);
      if (i.phase === 'connecting') return bigLines(['Connexion…'], [tv], ['Annuler : appuyer sur STOP', 'key']);
      // Un titre inconnu ne laisse pas une ligne vide au milieu de l'écran.
      return i.title.trim() === ''
        ? bigLines(['Chargement…'], ['Annuler : appuyer sur STOP', 'key'])
        : bigLines(['Chargement…'], [i.title, 'title'], ['Annuler : appuyer sur STOP', 'key']);
    case 'lost':
      if (i.calling) return bigLines(['Liaison perdue'], [`Appel de ${tv}…`]);
      return bigLines(['Liaison perdue'], ['Réessayer : appuyer sur PLAY', 'key'], [exitsLine(i.here)]);
    default: {
      const play = s === 'stopped_elsewhere' ? 'Reprendre : appuyer sur PLAY' : 'Réessayer : appuyer sur PLAY';
      return bigLines([FAILURE_FIRST[s]], [play, 'key'], [exitsLine(i.here)]);
    }
  }
}

/** L'écran en grand de l'attente, de la liaison perdue ou d'un échec, mis en page dans la vitre `glass`. */
export function screenView(s: CastScreenLcd, i: ScreenLcdInput, glass: { l: number; h: number }): BigLcdView {
  return bigView(screenLcd(s, i), glass);
}

/**
 * Ce que fait une touche sur ces écrans (§ 8 ter). `cancel` : castCancel ; `leave` : sortir, la télé continue (onBack) ;
 * `retry` : castRetry, on rappelle la télé ; `to-phone` : castToPhone ; `send-to-tv` : le film repart sur la télé, comme
 * « Réessayer » ou « Sur la TV » du lecteur (onSendToTv) ; `watch-here` : castDismiss puis la lecture ici (onWatchHere) ;
 * `dismiss-leave` : castDismiss puis sortir ; `light` : jour et nuit, comme toujours ; `flash` : la ligne de la touche à
 * presser et la diode clignotent deux fois.
 */
export type ScreenAct = 'cancel' | 'leave' | 'retry' | 'to-phone' | 'send-to-tv' | 'watch-here' | 'dismiss-leave' | 'light' | 'flash';

/**
 * Le tableau du § 8 ter. L'attente : STOP et TÉLÉPHONE annulent, RETOUR sort (la télé continue). La liaison perdue : PLAY
 * rappelle la télé — pas une seconde fois pendant l'appel (`calling`) —, TÉLÉPHONE ramène le film ici, RETOUR sort.
 * L'échec : PLAY relance le film sur la télé, TÉLÉPHONE efface le message et lance la lecture ici, RETOUR efface le
 * message et sort. TÉLÉPHONE et RETOUR agissent au premier appui : rien ne joue, l'afficheur vient de dire quelle touche
 * presser. LIGHT comme toujours ; toute autre touche clignote : jamais un appui perdu sans signe (§ 6.4).
 */
export function screenKeyAction(screen: CastScreen, key: RemoteKey, calling: boolean): ScreenAct {
  if (key === 'light') return 'light';
  switch (screen) {
    case 'waiting':
      if (key === 'stop' || key === 'telephone') return 'cancel';
      return key === 'retour' ? 'leave' : 'flash';
    case 'lost':
      if (key === 'play') return calling ? 'flash' : 'retry';
      if (key === 'telephone') return 'to-phone';
      return key === 'retour' ? 'leave' : 'flash';
    case 'failed':
      if (key === 'play') return 'send-to-tv';
      if (key === 'telephone') return 'watch-here';
      return key === 'retour' ? 'dismiss-leave' : 'flash';
  }
}

/** PLAY en liaison perdue a rappelé la télé à `at` (ms, Date.now) ; null : aucun appel. */
export type ScreenCall = { at: number } | null;

/** L'appel est en cours à `now` : la télé n'a pas encore eu CAST_STATUS_TIMEOUT_MS pour répondre (celui de la machine). */
export function screenCalling(call: ScreenCall, now: number): boolean {
  return call !== null && now >= call.at && now - call.at < CAST_STATUS_TIMEOUT_MS;
}

/** L'heure où l'appel finit, ou null sans appel : l'afficheur revient alors à « RÉESSAYER : APPUYER SUR PLAY ». */
export function screenCallEnd(call: ScreenCall): number | null {
  return call === null ? null : call.at + CAST_STATUS_TIMEOUT_MS;
}

/**
 * Un appui sur l'attente, la liaison perdue ou un échec (fond de course ; Échap et E y arrivent comme RETOUR,
 * remoteShortcut) : `screenKeyAction` décide, l'appel en cours compris ; `retry` ouvre un appel. La question du § 7 restée
 * armée (posée pendant le film) tombe, sans qu'aucune ne soit posée : ici, rien ne se confirme.
 */
export function screenPress(
  call: ScreenCall, lcd: LcdState, screen: CastScreen, key: RemoteKey, at: number,
): { call: ScreenCall; lcd: LcdState; act: ScreenAct } {
  const act = screenKeyAction(screen, key, screen === 'lost' && screenCalling(call, at));
  return { call: act === 'retry' ? { at } : call, lcd: lcdReduce(lcd, { type: 'drop', at }).state, act };
}

/**
 * PLAY sur un échec ouvre peut-être la fenêtre de Google Cast, qui exige l'activation du visiteur ; au toucher, le
 * navigateur ne la donne qu'au lever du doigt (pointerup), souvent après le fond de course (40 ms). Vrai : la demande peut
 * partir tout de suite (activation présente, ou navigateur qui ne la dit pas) ; faux : elle attend le lever du doigt.
 */
export function screenSendsNow(activation: { isActive: boolean } | undefined): boolean {
  return activation === undefined || activation.isActive;
}

/**
 * PLAY d'un échec qui attend le lever du doigt (screenSendsNow faux) part quand la touche remonte — au lever (`up`)
 * seulement : c'est lui qui donne l'activation. Un doigt qui glisse hors de la touche (`leave`) ou un geste repris par le
 * navigateur (`cancel`) n'en donnent pas : la fenêtre de Google Cast serait refusée, la demande est oubliée.
 */
export function screenSendsOnRelease(how: 'up' | 'leave' | 'cancel'): boolean {
  return how === 'up';
}
