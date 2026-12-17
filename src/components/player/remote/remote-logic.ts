// La logique pure de la télécommande rétro du Cast : l'appui, les confirmations, l'attente de la télé, ce que fait
// chaque touche, l'afficheur, les zones d'appui et l'adaptation aux écrans. Aucun React ici : tout se teste tel quel
// (tests/domain/remote-logic.test.mjs, tests/domain/retro-remote.test.mjs). La police de l'afficheur et la mise en page
// de ses textes sont dans lcd-font.ts, ré-exportée ici. Spec :
// docs/superpowers/specs/2026-12-15-telecommande-retro-design.md (§ 5 à 9.1).
//
// Imports de valeur avec leur extension et vers des modules eux-mêmes chargeables : Node charge ce fichier sans transformation.

import type { CastNotice, CastScan, CastState, CastView } from '../../../cast/cast-machine';
import { CAST_ACK_TIMEOUT_MS, castView } from '../../../cast/cast-machine.ts';
import { castBackLabel, castNoticeView, castScanLabel, castSubtitleSizeLcd, nextSubtitleSize } from '../../../cast/cast-labels.ts';
import type { CastSubtitleSize } from '../../../cast/cast-labels';
import { subtitleForKey, versionForKey, versionLcd } from '../../../cast/remote-keys.ts';
import { nextSubtitle } from '../../../utils/version-choice.ts';
import type { VersionChoice, VersionOffer } from '../../../utils/version-choice';
import { LCD_BIG_SCALE, LCD_FILL, LCD_LAYOUT, lcdUsableCqh, lcdWidthEm } from './lcd-font.ts';

// La police de l'afficheur et la mise en page de ses textes vivent dans lcd-font.ts ; ré-exportées ici pour les appelants.
export {
  LCD_BIG_SCALE, LCD_CELL_EM, LCD_COVERAGE, LCD_DEVICE_GAP_CELLS, LCD_DEVICE_SHARE, LCD_FILL, LCD_ICON_EM, LCD_ICON_GAP_EM,
  LCD_LAYOUT, LCD_NARROW_EM, LCD_PICTOGRAMS, lcdDeviceEm, lcdDrawn, lcdFitWords, lcdGlyphs, lcdIconWidthEm, lcdScrollAt,
  lcdScrollStepCount, lcdSlice, lcdUsableCqh, lcdWidthEm,
} from './lcd-font.ts';
export type { LcdInk, LcdPictogram, LcdScrollMode } from './lcd-font.ts';

/** Course d'une touche : à ce moment la commande part, la diode s'allume, le téléphone fait son clac (§ 6.1). */
export const REMOTE_TRAVEL_MS = 40;
/** Le second appui de TÉLÉPHONE ou RETOUR doit venir dans ce délai (§ 7). */
export const REMOTE_CONFIRM_MS = 3000;
/** Temps de lecture d'un message court sur l'afficheur (« ST GRAND »…). */
export const REMOTE_MESSAGE_MS = 1500;
/**
 * La télé refuse, après coup, des sous-titres qu'on lui a demandés (ST FR, ST EN, T) : ce que dit l'afficheur, avec le
 * double clignotement de la diode (texte du contrôleur, dans l'esprit de l'ancien « Sous-titres indisponibles sur la TV. »).
 */
export const REMOTE_SUBTITLES_REFUSED_LCD = 'ST INDISPONIBLES SUR LA TV';
/** Un cran de volume (fraction de 1). */
export const REMOTE_VOLUME_STEP = 0.05;
/** Touche de volume maintenue : attente avant la première répétition, puis cadence. */
export const REMOTE_REPEAT_DELAY_MS = 400;
export const REMOTE_REPEAT_EVERY_MS = 120;

/** Les dix-sept touches (identifiants de tools/telecommande/geometrie.json). */
export type RemoteKey =
  | 'tv' | 'telephone' | 'retour' | 'vf' | 'vo' | 'mute' | 'st-fr' | 'st-en' | 'taille-st'
  | 'rew' | 'back' | 'ff' | 'stop' | 'play' | 'vol-plus' | 'vol-moins' | 'light';

export type RemoteLamp = 'tv' | 'vf' | 'vo' | 'mute' | 'st-fr' | 'st-en';

// ===== Les voyants =====

/** TV toujours allumé, TÉLÉPHONE jamais ; la langue jouée, les sous-titres affichés, MUTE tant que le son est coupé. */
export function lampsOn(i: { version: VersionChoice | null; muted: boolean }): Set<RemoteLamp> {
  const lamps = new Set<RemoteLamp>(['tv']);
  if (i.version !== null) {
    lamps.add(i.version.audio === 'vf' ? 'vf' : 'vo');
    if (i.version.subtitle === 'fr') lamps.add('st-fr');
    if (i.version.subtitle === 'en') lamps.add('st-en');
  }
  if (i.muted) lamps.add('mute');
  return lamps;
}

// ===== L'appui (§ 6.1) =====

/**
 * La course en cours. `key` : la touche enfoncée à l'image (null au repos) ; `down` : elle descend encore (le fond de course
 * n'est pas atteint) ; `lifted` : le doigt s'est levé pendant la descente — la course va quand même au bout.
 */
export type PressState = { key: RemoteKey | null; down: boolean; lifted: boolean };
export const IDLE_PRESS: PressState = { key: null, down: false, lifted: false };

/**
 * `down` enfonce (une seule course à la fois : un appui sur une autre touche remplace celle qui descendait). `bottom` (le
 * minuteur du composant, REMOTE_TRAVEL_MS après) donne `fire` et `click`, une seule fois. `release` : la touche remonte.
 *
 * Seul le doigt qui QUITTE la touche avant le fond de course annule (§ 6.1 : glissement, défilement) — `leave` (sorti de
 * la touche) ou `cancel` (geste repris par le navigateur) : ni `fire` ni `click`, la touche remonte. Un doigt LEVÉ avant
 * (`up`) n'annule rien : une tape brève, ou un « toucher pour cliquer » de pavé tactile, va au bout de sa course — au fond,
 * `fire`, `click` et `release` ensemble. Une fois levé, `leave` et `cancel` ne changent plus rien (le toucher envoie
 * pointerleave juste après pointerup). Après le fond de course, `up`, `leave` ou `cancel` sont un relâchement ordinaire.
 * Un événement d'une autre touche, ou un `bottom` arrivé après l'abandon (minuteur non annulé), ne fait rien.
 */
export function pressReduce(
  p: PressState,
  e: { type: 'down' | 'bottom' | 'up' | 'leave' | 'cancel'; key: RemoteKey },
): { state: PressState; fire: boolean; click: boolean; release: boolean } {
  const nothing = { state: p, fire: false, click: false, release: false };
  if (e.type === 'down') return { state: { key: e.key, down: true, lifted: false }, fire: false, click: false, release: false };
  if (p.key !== e.key) return nothing;
  if (e.type === 'bottom') {
    if (!p.down) return nothing;
    // Doigt encore posé : la touche reste enfoncée jusqu'au relâchement ; `down: false` interdit un second départ.
    if (!p.lifted) return { state: { key: e.key, down: false, lifted: false }, fire: true, click: true, release: false };
    return { state: IDLE_PRESS, fire: true, click: true, release: true };
  }
  // up, leave, cancel
  if (p.down && p.lifted) return nothing;
  if (p.down && e.type === 'up') return { state: { ...p, lifted: true }, fire: false, click: false, release: false };
  return { state: IDLE_PRESS, fire: false, click: false, release: true };
}

// ===== Les confirmations (§ 7) =====

export type ConfirmKey = 'telephone' | 'retour';
export type ConfirmState = { key: ConfirmKey; at: number } | null;

function needsConfirm(key: RemoteKey): key is ConfirmKey {
  return key === 'telephone' || key === 'retour';
}

/**
 * Pour TÉLÉPHONE et RETOUR : jamais `pass`, donc jamais d'action sans confirmation. Premier appui, demande échue
 * (≥ REMOTE_CONFIRM_MS) ou autre touche à confirmer → `ask` (nouvelle demande) ; même touche avant l'échéance →
 * `confirm`. `pass` est réservé aux touches qui ne demandent rien : elles agissent normalement et font tomber la demande.
 * `reset` : la télécommande disparaît, plus de demande. Une autre touche à confirmer pose sa propre demande plutôt que de
 * confirmer l'ancienne. `reset` : la télécommande disparaît, plus de demande.
 */
export function confirmReduce(
  c: ConfirmState,
  e: { key: RemoteKey; at: number } | { type: 'reset' },
): { state: ConfirmState; act: 'ask' | 'confirm' | 'pass' } {
  if ('type' in e) return { state: null, act: 'pass' };
  if (!needsConfirm(e.key)) return { state: null, act: 'pass' };
  if (c === null) return { state: { key: e.key, at: e.at }, act: 'ask' };
  if (c.key !== e.key) return { state: { key: e.key, at: e.at }, act: 'ask' };
  if (e.at - c.at >= REMOTE_CONFIRM_MS) return { state: { key: e.key, at: e.at }, act: 'ask' };
  return { state: null, act: 'confirm' };
}

// ===== L'afficheur : la question armée et le message de la ligne 3, une seule logique (§ 7, § 8) =====

/**
 * L'état de l'afficheur, SEULE source de vérité pour la question de confirmation et le message de la ligne 3 (le crochet
 * ne tient rien à côté). `ask` : la demande de TÉLÉPHONE ou RETOUR — sa touche, l'heure du premier appui, son numéro ;
 * elle est armée tant que `at + REMOTE_CONFIRM_MS` n'est pas atteint. `message` : son texte, son numéro, et l'heure où il
 * s'efface ; `until` null : il attend sous la question. `seq` : le dernier numéro donné (un nouveau nœud à l'écran, que le
 * lecteur d'écran lit en entier). Heures en ms, d'une même horloge (Date.now dans le crochet).
 */
export type LcdState = {
  ask: { key: ConfirmKey; at: number; seq: number } | null;
  message: { text: string; seq: number; until: number | null } | null;
  seq: number;
};
export const IDLE_LCD: LcdState = { ask: null, message: null, seq: 0 };

/**
 * `press` : le fond de course d'une touche ; `message` : un texte pour la ligne 3 (touche, avis du Cast, refus des
 * sous-titres) ; `hold` : le message affiché défile et doit rester `ms` ; `tick` : l'heure a passé (minuteur, retour de la
 * page au premier plan) ; `drop` : la question tombe comme sous une autre touche, sans qu'aucune ne s'y lise (à la fin du
 * film, toute touche autre que RETOUR pendant le rembobinage, TÉLÉPHONE compris, § 8 ter).
 */
export type LcdEvent =
  | { type: 'press'; key: RemoteKey; at: number }
  | { type: 'message'; text: string; at: number }
  | { type: 'hold'; ms: number; at: number }
  | { type: 'tick'; at: number }
  | { type: 'drop'; at: number };

/**
 * L'état à l'heure `now`, sans autre événement : une question échue tombe, la demande avec elle ; le message qui attendait
 * sous elle se lit à partir de son échéance, son temps entier ; un message lu s'efface. Rend le même objet si rien ne change.
 */
function settleLcd(s: LcdState, now: number): LcdState {
  let { ask, message } = s;
  if (ask !== null && now - ask.at >= REMOTE_CONFIRM_MS) {
    const end = ask.at + REMOTE_CONFIRM_MS;
    ask = null;
    if (message !== null && message.until === null) message = { ...message, until: end + REMOTE_MESSAGE_MS };
  }
  if (message !== null && message.until !== null && now >= message.until) message = null;
  return ask === s.ask && message === s.message ? s : { ...s, ask, message };
}

/** La question tombe sur un appui : le message qui attendait sous elle se lit dès maintenant. Sans question, rien. */
function dropAsk(s: LcdState, at: number): LcdState {
  if (s.ask === null) return s;
  const m = s.message;
  return { ...s, ask: null, message: m !== null && m.until === null ? { ...m, until: at + REMOTE_MESSAGE_MS } : m };
}

/**
 * Le cycle de la question et du message (§ 7, décision de Rusmir du 15/12). Pour un appui, `act` dit au crochet quoi
 * faire, d'après `confirmReduce` sur la demande ENCORE armée à cette heure (une demande échue compte pour aucune, même si
 * son minuteur n'est pas passé) :
 * - premier appui de TÉLÉPHONE ou RETOUR, ou appui après l'échéance → `ask` : une question neuve, armée
 *   REMOTE_CONFIRM_MS ; elle couvre le message affiché, qui s'en va ; un message qui attendait sous une question déjà
 *   posée (l'autre touche à confirmer) continue d'attendre ;
 * - même touche avant l'échéance → `confirm` : exécuter ; la question tombe et le message qui attendait est jeté (la
 *   télécommande s'en va) ;
 * - toute autre touche, STOP compris → `pass` : la question tombe, le message qui attendait se lit dès maintenant, et la
 *   touche agit normalement (elle peut écrire son propre message ensuite : le plus récent gagne).
 * Un `message` arrivé pendant la question attend sous elle (son temps ne court pas) ; sinon il se lit REMOTE_MESSAGE_MS.
 * `hold` prolonge le message affiché (jamais ne l'abrège), jamais celui qui attend. `drop` fait ce que fait `pass` à la
 * question, sans appui. `act` est null hors d'un appui.
 */
export function lcdReduce(s0: LcdState, e: LcdEvent): { state: LcdState; act: 'ask' | 'confirm' | 'pass' | null } {
  const s = settleLcd(s0, e.at);
  switch (e.type) {
    case 'tick': return { state: s, act: null };
    case 'drop': return { state: dropAsk(s, e.at), act: null };
    case 'message': {
      const seq = s.seq + 1;
      return { state: { ...s, seq, message: { text: e.text, seq, until: s.ask !== null ? null : e.at + REMOTE_MESSAGE_MS } }, act: null };
    }
    case 'hold': {
      const m = s.message;
      if (m === null || m.until === null) return { state: s, act: null };
      return { state: { ...s, message: { ...m, until: Math.max(m.until, e.at + e.ms) } }, act: null };
    }
    case 'press': {
      const asking = s.ask !== null;
      const c = confirmReduce(s.ask === null ? null : { key: s.ask.key, at: s.ask.at }, { key: e.key, at: e.at });
      if (c.act === 'confirm') return { state: { ...s, ask: null, message: null }, act: 'confirm' };
      if (c.act === 'ask' && c.state !== null) {
        const seq = s.seq + 1;
        return { state: { ask: { key: c.state.key, at: e.at, seq }, message: asking ? s.message : null, seq }, act: 'ask' };
      }
      return { state: dropAsk(s, e.at), act: 'pass' };
    }
  }
}

/**
 * Ce que l'afficheur montre à l'heure `now` : la question tant qu'elle est armée ; sinon le message en cours de lecture
 * (jamais celui qui attend sous la question). Dérivé de l'état et de l'heure : une question échue ne s'affiche plus, même
 * si le minuteur qui devait la retirer est en retard.
 */
export function lcdShown(s: LcdState, now: number): {
  ask: { key: ConfirmKey; seq: number } | null;
  message: { text: string; seq: number } | null;
} {
  const t = settleLcd(s, now);
  const m = t.message;
  return {
    ask: t.ask === null ? null : { key: t.ask.key, seq: t.ask.seq },
    message: t.ask === null && m !== null && m.until !== null ? { text: m.text, seq: m.seq } : null,
  };
}

/** La prochaine heure où l'afficheur change de lui-même (échéance de la question, fin d'un message), ou null. */
export function lcdNextAt(s: LcdState): number | null {
  if (s.ask !== null) return s.ask.at + REMOTE_CONFIRM_MS;
  return s.message?.until ?? null;
}

// ===== Pendant qu'une commande attend la télé (§ 6.4) et pendant un changement de version (§ 6.5) =====

const ALWAYS_ACT: readonly RemoteKey[] = ['stop', 'telephone', 'retour', 'tv', 'light'];
const SCAN_KEYS: readonly RemoteKey[] = ['play', 'back', 'ff'];

/**
 * `act` : la touche agit ; `queue` : le volume s'accumule et part quand la télé a répondu ; `blink` : la diode clignote
 * deux fois, rien ne part. Pendant un changement de version (`swapping`), les touches du film suivent la règle « occupé »,
 * même PLAY/BACK/FF (le défilement n'a plus de sens sur un fichier qui se recharge).
 */
export function whileBusy(
  key: RemoteKey,
  cast: { busy: boolean; scan: unknown | null; swapping: boolean },
): 'act' | 'queue' | 'blink' {
  if (ALWAYS_ACT.includes(key)) return 'act';
  if (key === 'vol-plus' || key === 'vol-moins') return 'queue';
  if (cast.swapping) return 'blink';
  if (!cast.busy) return 'act';
  if (cast.scan !== null && SCAN_KEYS.includes(key)) return 'act';
  return 'blink';
}

// ===== L'afficheur (§ 8) =====

/** Majuscules, espace insécable avant « ? », « ! » et « : » (règle des textes de la borne) ; « 1:02 » reste intact. */
export function lcdText(s: string): string {
  return s
    .toUpperCase()
    .replace(/[  ]*([?!])/g, ' $1')
    .replace(/[  ]*:/g, (m, offset: number, whole: string) => {
      const betweenDigits = m === ':' && /\d/.test(whole[offset - 1] ?? '') && /\d/.test(whole[offset + 1] ?? '');
      return betweenDigits ? m : ' :';
    });
}

export type LcdInput = {
  deviceName: string | null;
  title: string;
  position: number;
  duration: number;
  paused: boolean;
  /** STOP : la télé a arrêté le film (`cast.halted`) ; la ligne d'état dit « ■ STOP », le compteur la position gardée. */
  halted: boolean;
  scan: CastScan | null;
  version: VersionChoice | null;
  volume: number;
  muted: boolean;
  message: string | null;
};

export type LcdLines = { top: [string, string]; time: string; total: string; bottom: [string, string, string] };

/**
 * Le compteur d'un magnétoscope : toujours H:MM:SS, heures comprises (« 0:42:10 », « 0:00:00 », « 10:01:01 ») — la
 * maquette validée et la spec (§ 13, ⏮ REW « jusqu'à 0:00:00 »). Un temps que la télé n'a pas donné (NaN, négatif) : 0:00:00.
 */
function vcrTime(seconds: number): string {
  const whole = Number.isFinite(seconds) && seconds > 0 ? Math.floor(seconds) : 0;
  const h = Math.floor(whole / 3600);
  const m = Math.floor((whole % 3600) / 60);
  const s = whole % 60;
  return `${h}:${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
}

/**
 * Les trois lignes de l'afficheur : `top` (nom de la télé, titre), `time` et `total` (le compteur et la durée, en H:MM:SS,
 * `total` précédé de « / » et vide quand la durée est inconnue), `bottom` (état, version, volume) ; un `message` remplace
 * la ligne 3 entière.
 */
export function lcdLines(i: LcdInput): LcdLines {
  const name = i.deviceName !== null && i.deviceName.trim() !== '' ? i.deviceName : 'TV';
  const top: [string, string] = [lcdText(name), lcdText(i.title)];
  const time = vcrTime(i.position);
  const total = Number.isFinite(i.duration) && i.duration > 0 ? `/${vcrTime(i.duration)}` : '';
  const bottom: [string, string, string] = i.message !== null
    ? [lcdText(i.message), '', '']
    : [
      i.halted ? '■ STOP' : castScanLabel(i.scan) ?? (i.paused ? '❚❚ PAUSE' : '▶ PLAY'),
      i.version !== null ? versionLcd(i.version) : '',
      i.muted ? 'MUTE' : `VOL ${Math.round(i.volume * 100)}`,
    ];
  return { top, time, total, bottom };
}

export type HereVariant = 'telephone' | 'ordinateur' | 'tablette';

/**
 * Où ramène RETOUR : les mots de l'ancien bouton « ← Retour à la borne » / « ← Retour au vidéoclub » (`castBackLabel`,
 * selon l'origine du lecteur), sans la flèche — la touche porte « RETOUR » seul ; son nom pour les lecteurs d'écran dit
 * la destination (`keyLabel`).
 */
function backPlace(from: 'kiosk' | 'store'): string {
  return castBackLabel(from).replace(/^←\s*/, '');
}

/** La question de confirmation (§ 7) : la question, puis la touche à rappuyer, chacune sur sa ligne. */
export type ConfirmAsk = { question: string; press: string };

/** L'inscription de la touche TÉLÉPHONE selon l'appareil, et la question qui la nomme. */
const HERE_ASK: Record<HereVariant, { key: string; question: string }> = {
  telephone: { key: 'téléphone', question: 'Sur le téléphone ?' },
  ordinateur: { key: 'ordinateur', question: "Sur l'ordinateur ?" },
  tablette: { key: 'tablette', question: 'Sur la tablette ?' },
};

/** L'inscription de la touche TÉLÉPHONE sur cet appareil (« téléphone », « ordinateur », « tablette ») : l'afficheur la nomme. */
export function hereKeyName(here: HereVariant): string {
  return HERE_ASK[here].key;
}

/**
 * TÉLÉPHONE ou RETOUR, au premier appui : ce que l'afficheur écrit en grand à la place de tout le reste (§ 7, décision
 * de Rusmir du 15/12 après l'essai sur le Pixel — l'ancien « RETOUR À LA BORNE ? RAPPUYER » sur une ligne ne se voyait
 * pas). RETOUR : « SORTIR ? » / « RÉAPPUYER SUR RETOUR » ; TÉLÉPHONE : la question et l'inscription de l'appareil.
 */
export function confirmLcd(key: ConfirmKey, here: HereVariant): ConfirmAsk {
  if (key === 'retour') return { question: lcdText('Sortir ?'), press: lcdText('Réappuyer sur retour') };
  return { question: lcdText(HERE_ASK[here].question), press: lcdText(`Réappuyer sur ${hereKeyName(here)}`) };
}

/** La touche à rappuyer, au plus (cqh), avant la mise à l'échelle du dessin : plus petite que la question. */
export const LCD_ASK_PRESS_MAX_CQH = 30;
/** Un écran en grand tient en hauteur : la somme de ses tailles, au plus (cqh) — 80 × LCD_BIG_SCALE (§ 8.1). */
export const LCD_BIG_SUM_CQH = 56;

/** Un plafond d'écran en grand, à l'échelle du dessin d'« Afficheur 21 » (× LCD_BIG_SCALE), au centième. */
export function lcdBigCap(cqh: number): number {
  return Math.round(cqh * LCD_BIG_SCALE * 100) / 100;
}

/**
 * Les tailles d'un écran en grand (§ 7, § 8 ter), en cqh, ligne par ligne : chacune à la plus grande qui la fait tenir
 * dans la largeur utile de la vitre `glass` (pixels de l'image, `suivi.afficheur`), sans défiler ni déborder — « sur toute
 * sa largeur » —, plafonnée à son `maxCqh` ; puis, si leur somme dépasse LCD_BIG_SUM_CQH, toutes réduites dans la même
 * proportion : l'ensemble tient en hauteur. La largeur se compte caractère par caractère (`lcdWidthEm`). La mise en page
 * se fait dans la plaque, avant la mise à l'échelle : l'écran tient de la même façon sur tous les écrans.
 *
 * Une ligne à plancher (`minCqh` : le titre du film, jamais sous les petites lignes de la lecture) ne descend jamais
 * dessous, même si elle ne tient plus en largeur — elle défile alors (bigLcdOverflows) ; si la réduction commune l'y
 * ferait descendre, elle s'arrête à son plancher et les autres lignes cèdent le reste, dans la même proportion entre elles.
 */
export function bigLcdSizes(
  lines: readonly { text: string; maxCqh: number; minCqh?: number }[],
  glass: { l: number; h: number },
): number[] {
  const room = lcdUsableCqh(glass) * LCD_FILL;
  // Arrondi par défaut au centième : jamais un cheveu de trop.
  const sizes = lines.map(({ text, maxCqh, minCqh }) => {
    const fit = Math.min(maxCqh, Math.floor((room / lcdWidthEm(text)) * 100) / 100);
    return minCqh === undefined ? fit : Math.max(fit, minCqh);
  });
  const sum = sizes.reduce((a, b) => a + b, 0);
  if (sum <= LCD_BIG_SUM_CQH) return sizes;
  // Les lignes arrêtées à leur plancher, une à une, tant que la réduction des autres en ferait descendre une.
  const pinned = new Set<number>();
  for (;;) {
    const fixed = [...pinned].reduce((a, n) => a + (lines[n].minCqh ?? 0), 0);
    const rest = sizes.reduce((a, s, n) => (pinned.has(n) ? a : a + s), 0);
    const room2 = LCD_BIG_SUM_CQH - fixed;
    const below = lines.findIndex((l, n) => !pinned.has(n) && l.minCqh !== undefined && (sizes[n] * room2) / rest < l.minCqh);
    if (below >= 0 && pinned.size < lines.length - 1) {
      pinned.add(below);
      continue;
    }
    // Le millionième absorbe l'erreur du produit (16,8 × 56 / 58,8 vaut 16, pas 15,99).
    return sizes.map((s, n) => (pinned.has(n) ? lines[n].minCqh ?? s : Math.floor(((s * room2) / rest) * 100 + 1e-6) / 100));
  }
}

/** Une ligne d'écran en grand de taille `cqh` ne tient pas dans la largeur que lui donne bigLcdSizes : elle défile. */
export function bigLcdOverflows(text: string, cqh: number, glass: { l: number; h: number }): boolean {
  return lcdWidthEm(text) * cqh > lcdUsableCqh(glass) * LCD_FILL + 1e-9;
}

/**
 * Les tailles des deux lignes de la question (§ 7), en cqh, par `bigLcdSizes` : la question plafonnée à la taille du
 * compteur, la touche à rappuyer à LCD_ASK_PRESS_MAX_CQH, ces deux plafonds × LCD_BIG_SCALE (leur somme, 50,4, ne
 * dépasse jamais LCD_BIG_SUM_CQH).
 */
export function askSizes(ask: ConfirmAsk, glass: { l: number; h: number }): { question: number; press: number } {
  const [question, press] = bigLcdSizes([
    { text: ask.question, maxCqh: lcdBigCap(LCD_LAYOUT.timeCqh) },
    { text: ask.press, maxCqh: lcdBigCap(LCD_ASK_PRESS_MAX_CQH) },
  ], glass);
  return { question, press };
}

/** Ce que montre l'afficheur : la question de confirmation seule, ou ses trois lignes. */
export type LcdView =
  | { kind: 'ask'; question: string; press: string; questionCqh: number; pressCqh: number; key: string }
  | { kind: 'lines'; lines: LcdLines };

/**
 * Une question de confirmation à l'écran (`ask`, avec son numéro) EFFACE les trois lignes — titre, compteur, état,
 * volume, et le message ou le chargement qui tiendrait la ligne 3 — et s'écrit seule, en grand (§ 7) ; `key` : un
 * nouveau nœud par question, que le lecteur d'écran annonce en entier. Sans question (délai écoulé, autre touche,
 * confirmation), l'afficheur revient à ses trois lignes (`lcdLines`).
 */
export function lcdView(i: LcdInput, ask: (ConfirmAsk & { seq: number }) | null, glass: { l: number; h: number }): LcdView {
  if (ask === null) return { kind: 'lines', lines: lcdLines(i) };
  const size = askSizes(ask, glass);
  return { kind: 'ask', question: ask.question, press: ask.press, questionCqh: size.question, pressCqh: size.press, key: `ask${ask.seq}` };
}

/** Le libellé de `watchHereLabel` (« Sur ce téléphone », « Sur cette tablette », « Sur cet ordinateur ») → l'appareil. */
export function hereVariant(label: string): HereVariant {
  const l = label.toLowerCase();
  if (l.includes('téléphone')) return 'telephone';
  if (l.includes('tablette')) return 'tablette';
  return 'ordinateur';
}

// ===== L'adaptation aux écrans (§ 9.1) =====

/**
 * Algorithme : l'échelle est d'abord celle qui donne la largeur de l'écran. Si l'image ainsi mise à l'échelle tient en
 * hauteur, rien n'est rogné. Sinon, on retire l'excédent d'abord en bas (le bandeau d'aluminium, sous `zoneBottom`),
 * puis, s'il en reste, en haut (la marge au-dessus de la fenêtre infrarouge, au plus jusqu'à `zoneTop` : la diode n'est
 * jamais rognée). Si même la zone utile entière (`zoneTop` à `zoneBottom`) dépasse la hauteur de l'écran, les deux marges
 * sont rognées en entier et l'échelle est réduite pour que la zone tienne exactement ; l'image, plus étroite que
 * l'écran, est centrée sur un fond sombre. `cropTop` et `cropBottom` sont en pixels d'écran, à l'échelle rendue.
 * `letterbox` : l'image rendue ne couvre pas tout l'écran (barres sombres à gauche et à droite, ou en haut et en bas).
 */
export function fitRemote(
  img: { w: number; h: number; zoneTop: number; zoneBottom: number },
  screen: { w: number; h: number },
): { scale: number; cropTop: number; cropBottom: number; letterbox: boolean } {
  let scale = screen.w / img.w;
  const marginTop = () => img.zoneTop * scale;
  const marginBottom = () => (img.h - img.zoneBottom) * scale;
  const excess = img.h * scale - screen.h;
  let cropTop = 0;
  let cropBottom = 0;
  if (excess > 0) {
    cropBottom = Math.min(excess, marginBottom());
    cropTop = Math.min(excess - cropBottom, marginTop());
    if (excess - cropBottom - cropTop > 1e-9) {
      scale = screen.h / (img.zoneBottom - img.zoneTop);
      cropTop = marginTop();
      cropBottom = marginBottom();
    }
  }
  const shownH = img.h * scale - cropTop - cropBottom;
  return { scale, cropTop, cropBottom, letterbox: img.w * scale < screen.w - 1e-9 || shownH < screen.h - 1e-9 };
}

// ===== La télécommande à l'écran : touches, zones d'appui, compteur, défilement de l'afficheur =====

/** Zone d'appui minimale, en pixels CSS (spec § 2 et AGENTS.md : jamais sous 48 px). */
export const REMOTE_MIN_HIT_PX = 48;
/** ⏮ REW : le compteur de l'afficheur défile jusqu'au début en ce temps (§ 13 : pas l'animation de deux minutes du PC). */
export const REMOTE_REWIND_MS = 900;
/** Sous cette position (secondes), la télé est au début : le compteur lui rend la main. */
const REWIND_AT_START_S = 1;
/** La diode reste allumée au moins ce temps, même pour un appui bref : sans cela elle ne se verrait pas. */
export const REMOTE_DIODE_MS = 120;
/** Le double clignotement de la diode (un appui qui n'envoie rien, § 6.4) : deux éclats et deux noirs. */
export const REMOTE_BLINK_MS = 480;
/** Défilement d'un texte trop long sur l'afficheur, en pixels de l'image par seconde, et ses attentes au début et à la fin. */
export const REMOTE_LCD_SCROLL_PX_PER_S = 100;
export const REMOTE_LCD_SCROLL_LEAD_MS = 600;
export const REMOTE_LCD_SCROLL_TAIL_MS = 900;

/** Les dix-sept touches dans l'ordre de lecture (de haut en bas, de gauche à droite) : celui des boutons, donc du clavier. */
export const REMOTE_KEYS: readonly RemoteKey[] = [
  'light', 'tv', 'telephone', 'retour', 'vf', 'vo', 'mute', 'st-fr', 'st-en', 'taille-st',
  'rew', 'back', 'ff', 'vol-plus', 'stop', 'play', 'vol-moins',
];

/** Les voyants que la page allume (celui de TÉLÉPHONE ne s'allume jamais : `lampsOn`). */
export const REMOTE_LAMPS: readonly RemoteLamp[] = ['tv', 'vf', 'vo', 'mute', 'st-fr', 'st-en'];

const KEY_LABELS: Record<Exclude<RemoteKey, ConfirmKey>, string> = {
  tv: 'TV', vf: 'VF', vo: 'VO', mute: 'Couper le son', 'st-fr': 'Sous-titres français', 'st-en': 'Sous-titres anglais',
  'taille-st': 'Taille des sous-titres', light: 'Lumière', rew: 'Retour au début', back: 'Retour rapide', ff: 'Avance rapide',
  stop: 'Arrêt', play: 'Lecture ou pause', 'vol-plus': 'Monter le volume', 'vol-moins': 'Baisser le volume',
};

/** Le nom d'une touche pour les lecteurs d'écran : TÉLÉPHONE porte le nom de l'appareil, RETOUR dit où il ramène. */
export function keyLabel(key: RemoteKey, ctx: { here: HereVariant; from: 'kiosk' | 'store' }): string {
  if (key === 'telephone') return ctx.here === 'telephone' ? 'Téléphone' : ctx.here === 'tablette' ? 'Tablette' : 'Ordinateur';
  if (key === 'retour') return backPlace(ctx.from);
  return KEY_LABELS[key];
}

/** Un rectangle du fichier de suivi (public/telecommande/suivi.json), en pixels de l'image. */
export type RemoteRect = { x: number; y: number; l: number; h: number };

/**
 * La zone d'appui d'une touche : son trou, agrandi autour de son centre jusqu'à `min` (pixels de l'image) dans le sens où
 * il est plus petit, puis poussé dans la partie visible `bounds` sans en sortir (une zone rognée ne se toucherait pas).
 * Elle couvre toujours la touche entière quand celle-ci est visible. `min` vaut REMOTE_MIN_HIT_PX / l'échelle rendue.
 */
export function hitZone(r: RemoteRect, min: number, bounds: { x0: number; y0: number; x1: number; y1: number }): RemoteRect {
  const axis = (start: number, size: number, lo: number, hi: number): [number, number] => {
    const want = Math.max(size, min);
    if (want >= hi - lo) return [lo, hi - lo];
    return [Math.min(Math.max(start - (want - size) / 2, lo), hi - want), want];
  };
  const [x, l] = axis(r.x, r.l, bounds.x0, bounds.x1);
  const [y, h] = axis(r.y, r.h, bounds.y0, bounds.y1);
  return { x, y, l, h };
}

const VOLUME_STEPS = Math.round(1 / REMOTE_VOLUME_STEP);

/** VOL ▲ / ▼ : le cran suivant ou précédent de la grille de REMOTE_VOLUME_STEP, sans en sauter un, borné à [0, 1]. */
export function volumeStep(level: number, direction: 1 | -1): number {
  const at = (Number.isFinite(level) ? Math.min(1, Math.max(0, level)) : 0) * VOLUME_STEPS;
  const n = direction === 1 ? Math.floor(at + 1e-6) + 1 : Math.ceil(at - 1e-6) - 1;
  return Math.min(VOLUME_STEPS, Math.max(0, n)) / VOLUME_STEPS;
}

/**
 * ⏮ REW : ce que montre le compteur. Il défile de `from` à 0 en REMOTE_REWIND_MS (vite d'abord, puis il ralentit, comme
 * un compteur de bande) et reste à 0 ; il rend la main à la télé (`over`) une fois arrivé, dès qu'elle a dit être au
 * début — `lowest` : la plus petite position qu'elle a donnée depuis l'appui, pour qu'une lecture relancée aussitôt ne
 * le retienne pas — ou, sans nouvelle d'elle, à l'échéance des accusés. `at`, `now` : en ms.
 */
export function rewindShown(r: { from: number; at: number }, now: number, lowest: number): { position: number; over: boolean } {
  const elapsed = now - r.at;
  const from = Number.isFinite(r.from) && r.from > 0 ? r.from : 0;
  const t = Math.min(1, Math.max(0, elapsed / REMOTE_REWIND_MS));
  const over = elapsed >= REMOTE_REWIND_MS && (lowest < REWIND_AT_START_S || elapsed >= REMOTE_REWIND_MS + CAST_ACK_TIMEOUT_MS);
  return { position: from * (1 - t) ** 2, over };
}

/**
 * Un texte plus large que sa ligne de `overflow` pixels de l'image défile : une attente pour lire le début, le trajet,
 * une attente à la fin. La mise en page se fait avant la mise à l'échelle : la vitesse est la même sur tous les écrans.
 * `totalMs` : le temps qu'un message reste affiché, jamais moins que REMOTE_MESSAGE_MS.
 */
export function lcdScroll(overflow: number): { leadMs: number; travelMs: number; totalMs: number } {
  if (!Number.isFinite(overflow) || overflow <= 0) return { leadMs: 0, travelMs: 0, totalMs: REMOTE_MESSAGE_MS };
  const travelMs = (overflow / REMOTE_LCD_SCROLL_PX_PER_S) * 1000;
  const totalMs = Math.max(REMOTE_MESSAGE_MS, REMOTE_LCD_SCROLL_LEAD_MS + travelMs + REMOTE_LCD_SCROLL_TAIL_MS);
  return { leadMs: REMOTE_LCD_SCROLL_LEAD_MS, travelMs, totalMs };
}

export type RemoteAction =
  /** La diode clignote deux fois et rien ne part : jamais un appui perdu sans signe (§ 6.4). */
  | { kind: 'blink' }
  | { kind: 'none' }
  /** Remplace la ligne 3 de l'afficheur le temps de le lire. */
  | { kind: 'message'; text: string }
  | { kind: 'toggle' } | { kind: 'restart' } | { kind: 'stop' } | { kind: 'mute' }
  /** PLAY à l'arrêt (STOP) : la télé recharge le film à la position gardée (`castReplay`) ; un refus fait clignoter la diode. */
  | { kind: 'replay' }
  | { kind: 'scan'; direction: 1 | -1 }
  /** Un cran de volume : il s'accumule et part au relâchement (volumeDragged / volumeSettle). */
  | { kind: 'volume'; direction: 1 | -1 }
  /** À demander par `castVersion` ; un refus fait clignoter la diode. */
  | { kind: 'version'; version: VersionChoice }
  | { kind: 'subtitle-size'; size: CastSubtitleSize; text: string }
  /** LIGHT : la télécommande passe du jour à la nuit ou l'inverse (night-mode.ts) ; rien ne part vers la télé. */
  | { kind: 'light' };

/**
 * Ce qu'il faut savoir de la télé et du film au fond de course. `scan` : le défilement en cours ; `swapping` : `cast.swap`
 * non nul ; `halted` : la télé a arrêté le film par STOP (`cast.halted`).
 */
export type KeyContext = {
  busy: boolean;
  scan: unknown | null;
  swapping: boolean;
  halted: boolean;
  muted: boolean;
  offer: VersionOffer;
  current: VersionChoice | null;
  subtitleSize: CastSubtitleSize;
};

/**
 * Ce que fait une touche sans confirmation au fond de course (§ 5), après la règle de l'attente (`whileBusy`, § 6.4 et
 * 6.5). TÉLÉPHONE et RETOUR n'y passent jamais : ils n'agissent que sur le `confirm` de `confirmReduce`.
 */
export function keyAction(key: Exclude<RemoteKey, ConfirmKey>, ctx: KeyContext): RemoteAction {
  if (whileBusy(key, ctx) === 'blink') return { kind: 'blink' };
  const halted = ctx.halted ? haltedAction(key) : null;
  if (halted !== null) return halted;
  switch (key) {
    case 'tv': return { kind: 'message', text: 'DÉJÀ SUR LA TV' };
    // LIGHT inverse jour et nuit, attente de la télé ou pas (§ 5) : la diode infrarouge reste éteinte (useRemoteKeys).
    case 'light': return { kind: 'light' };
    case 'stop': return { kind: 'stop' };
    case 'play': return { kind: 'toggle' };
    case 'back': return { kind: 'scan', direction: -1 };
    case 'ff': return { kind: 'scan', direction: 1 };
    case 'rew': return { kind: 'restart' };
    case 'mute': return { kind: 'mute' };
    case 'vol-plus':
      if (!ctx.muted) return { kind: 'volume', direction: 1 };
      // ▲ rétablit le son coupé (§ 13) : c'est une commande, que la machine ignorerait pendant une attente.
      return ctx.busy || ctx.swapping ? { kind: 'blink' } : { kind: 'mute' };
    case 'vol-moins': return { kind: 'volume', direction: -1 };
    case 'taille-st': {
      const size = nextSubtitleSize(ctx.subtitleSize);
      return { kind: 'subtitle-size', size, text: castSubtitleSizeLcd(size) };
    }
    case 'vf': case 'vo': {
      if (ctx.current === null) return { kind: 'blink' };
      const r = versionForKey(key, ctx.offer, ctx.current);
      if (r.kind === 'missing') return { kind: 'message', text: r.lcd };
      return r.kind === 'same' ? { kind: 'none' } : { kind: 'version', version: r.version };
    }
    case 'st-fr': case 'st-en': {
      if (ctx.current === null) return { kind: 'blink' };
      const r = subtitleForKey(key === 'st-fr' ? 'fr' : 'en', ctx.offer, ctx.current);
      return r.kind === 'missing' ? { kind: 'message', text: r.lcd } : { kind: 'version', version: r.version };
    }
  }
}

/**
 * À l'arrêt (STOP, § 5, décision de Rusmir du 15/12), les touches qui changent : STOP ne fait plus rien, PLAY recharge le
 * film à la position gardée ; BACK, FF, MUTE et VOL n'ont rien à commander sur une télé revenue à son accueil — la diode
 * clignote, jamais un chargement. null : la touche fait ce qu'elle fait toujours (⏮ REW ramène la position gardée au
 * début ; VF, VO, ST changent le choix retenu sans charger, `castVersion` ; TAILLE ST est retenue pour le chargement ; TV
 * et LIGHT).
 */
function haltedAction(key: Exclude<RemoteKey, ConfirmKey>): RemoteAction | null {
  switch (key) {
    case 'stop': return { kind: 'none' };
    case 'play': return { kind: 'replay' };
    case 'back': case 'ff': case 'mute': case 'vol-plus': case 'vol-moins': return { kind: 'blink' };
    default: return null;
  }
}

// ===== Branchée dans le lecteur : changement de version (§ 6.5), avis du Cast (§ 8), clavier du PC (§ 5) =====

/**
 * Ce que montre la télécommande : le film sur la télé, sa fin, l'attente de la télé, la liaison perdue, ou un échec du
 * Cast de ce film (§ 8 ter) — les quatre derniers en grand sur l'afficheur (remote-screens.ts).
 */
export type RemoteScreen = 'film' | 'ended' | 'waiting' | 'lost' | 'failed';

/**
 * Les avis d'un échec du Cast de ce film, que la télécommande dit en grand (§ 8 ter). Les autres (« Location terminée »,
 * « Vous êtes déconnecté… », pas de source vidéo, Cast indisponible : le film est revenu ici pour une autre raison, ou n'en
 * est jamais parti) restent des lignes du lecteur (CastNoticeLine) ; le repli d'une version se lit pendant le film.
 */
export type FailureNotice = Extract<CastNotice, 'connect_failed' | 'load_failed' | 'tv_error' | 'link_lost' | 'stopped_elsewhere'>;

/**
 * La seule table des échecs : la première ligne de l'afficheur pour chacun (§ 8 ter) — ses clés disent quels avis sont
 * des échecs. Complète par son type : un échec sans sa ligne ne compile pas.
 */
export const FAILURE_FIRST: Readonly<Record<FailureNotice, string>> = {
  connect_failed: 'Connexion impossible',
  load_failed: 'Le film ne démarre pas',
  tv_error: 'Lecture impossible',
  link_lost: 'Liaison perdue',
  stopped_elsewhere: 'Diffusion arrêtée',
};

function isFailureNotice(code: CastNotice): code is FailureNotice {
  return Object.hasOwn(FAILURE_FIRST, code);
}

/** Ce que dit l'afficheur en grand hors du film et de sa fin : l'attente, la liaison perdue, ou l'échec, par son avis. */
export type CastScreenLcd = 'waiting' | 'lost' | FailureNotice;

export type RemoteScreenInput = { view: CastView; swapping: boolean; notice: CastState['notice']; filmId: number | null };

/**
 * Les écrans du Cast (décision de Rusmir du 16/12, § 8 ter : l'afficheur parle au lieu des panneaux d'avant) : `waiting`
 * — le choix de la télé, la connexion, le premier lancement (un changement de version reste sur le film, § 6.5) —,
 * `lost` — la télé ne répond plus —, ou l'avis de l'échec du Cast de CE film (film revenu ici). null : le film, sa fin,
 * ou rien (lecture ici, autre film sur la télé, avis d'un autre film ou d'une autre nature).
 */
export function castScreenFor(i: RemoteScreenInput): CastScreenLcd | null {
  switch (i.view) {
    case 'loading': return i.swapping ? null : 'waiting';
    case 'choosing': case 'connecting': return 'waiting';
    case 'lost': return 'lost';
    case 'local': {
      const n = i.notice;
      return n !== null && i.filmId !== null && n.filmId === i.filmId && isFailureNotice(n.code) ? n.code : null;
    }
    case 'remote': case 'ended': case 'other-on-tv': return null;
  }
}

/**
 * La seule décision de ce que montre la télécommande — et donc de quand elle couvre le lecteur. `film` : la télé joue ce
 * film (`remote`), ou recharge l'autre version du même film (`loading` avec `cast.swap`, § 6.5). `ended` : la télé vient
 * de le finir ; la télécommande RESTE à l'écran et son afficheur le dit, jusqu'à RETOUR. Sinon, l'écran du Cast de
 * castScreenFor : `waiting`, `lost`, ou `failed` pour un échec de ce film. null : rien de la télécommande.
 */
export function remoteScreenFor(i: RemoteScreenInput): RemoteScreen | null {
  if (i.view === 'remote' || (i.view === 'loading' && i.swapping)) return 'film';
  if (i.view === 'ended') return 'ended';
  const c = castScreenFor(i);
  return c === null || c === 'waiting' || c === 'lost' ? c : 'failed';
}

/**
 * remoteScreenFor lue dans le magasin (la tranche `cast` et le film du lecteur) : pour s'abonner, et pour décider au
 * moment même d'un événement, sans la valeur d'un rendu passé.
 */
export function remoteScreenOf(s: { cast: CastState; currentPlayingFilm: number | null }): RemoteScreen | null {
  const filmId = s.currentPlayingFilm;
  return remoteScreenFor({ view: castView(s.cast, filmId), swapping: s.cast.swap !== null, notice: s.cast.notice, filmId });
}

/** La piste audio d'un nom de version de `versionLcd` : « VF », « VF · ST FR » → VF ; « VO », « VOSTFR », « VO · ST EN » → VO. */
function audioOfLcd(name: string): 'VF' | 'VO' {
  return name.startsWith('VF') ? 'VF' : 'VO';
}

/**
 * Pendant un changement de version (`cast.swap`), ce que dit la ligne 3 : « CHARGEMENT DE LA VO… » pour la version
 * demandée ; quand elle n'a pas pris et que la télé recharge l'ancienne (repli pris : `fallback` null), « CHARGEMENT DE LA
 * VF… » pour celle-ci — c'est elle qui charge. Rien hors d'un changement.
 */
export function swapLcd(swap: CastState['swap']): string | null {
  if (swap === null) return null;
  const loading = swap.fallback === null ? swap.labels.kept : swap.labels.asked;
  return `CHARGEMENT DE LA ${audioOfLcd(loading)}…`;
}

/**
 * Ce que dit la ligne 3 à la place de l'état : le message d'une touche ou d'un avis d'abord, sinon « CHARGEMENT DE LA … »
 * tant que la télé recharge ; null : la ligne 3 dit l'état. `key` : l'identité du texte à l'écran (un autre repart du
 * début de son défilement). Une confirmation n'est pas un message : elle prend tout l'afficheur (`lcdView`), même pendant
 * un changement de version (TÉLÉPHONE et RETOUR y restent actifs).
 */
export function lcdMessage(i: {
  message: { text: string; seq: number } | null;
  swap: CastState['swap'];
}): { text: string; key: string } | null {
  if (i.message !== null) return { text: i.message.text, key: `m${i.message.seq}` };
  const text = swapLcd(i.swap);
  return text === null ? null : { text, key: `swap:${text}` };
}

/**
 * L'avis du Cast que l'afficheur lit sur sa ligne 3, pendant le film (§ 8) : le repli d'un changement de version de CE
 * film seulement (« LA VOSTFR NE SE LANCE PAS SUR SALON. LE FILM CONTINUE EN VF. »), que la machine garde justement pour
 * qu'il se lise une fois la télécommande revenue. Les échecs du Cast de ce film ont leur propre écran en grand
 * (castScreenFor, FAILURE_FIRST) ; les autres avis restent des lignes du lecteur. Celui d'un AUTRE film, que la machine
 * garde en reprenant la télécommande d'un film retrouvé sur la télé (`enterRemote`), n'est jamais dit ici.
 */
export function remoteNoticeLcd(notice: CastState['notice'], filmId: number): string | null {
  if (notice === null || notice.code !== 'version_failed' || notice.filmId !== filmId) return null;
  return lcdText(castNoticeView(notice.code, notice.deviceName, notice.detail).text);
}

/**
 * T : les sous-titres suivants, sans → ST FR → ST EN → sans (le cycle du lecteur, `nextSubtitle`, langues présentes
 * seulement), joués par la touche ST FR ou ST EN — couper, c'est rappuyer sur la langue affichée. La touche décide ensuite
 * (`keyAction` : `subtitleForKey`, puis `castVersion`), message ou clignotement compris.
 */
export function subtitleCycleKey(offer: VersionOffer, current: VersionChoice | null): 'st-fr' | 'st-en' {
  if (current === null) return 'st-fr';
  const next = nextSubtitle(offer, current).subtitle;
  if (next === 'fr') return 'st-fr';
  if (next === 'en') return 'st-en';
  return current.subtitle === 'en' ? 'st-en' : 'st-fr';
}

/**
 * Les raccourcis du PC pendant la télécommande (§ 5) : Espace = PLAY/PAUSE, ← = BACK, → = FF, M = MUTE, T = les
 * sous-titres suivants. Rend la touche à appuyer — comme le doigt : course, diode, attente de la télé, confirmation en
 * cours qui tombe —, ou null. Rien pour une touche maintenue (`repeat` : un appui, une commande), avec Ctrl, Cmd ou Alt
 * (raccourcis du navigateur), ni pendant la saisie d'un champ. Pendant le film, Échap et E restent au lecteur : il se
 * referme, la télé continue. Sur les autres écrans (`screen` : la fin, l'attente, la liaison perdue, l'échec), ils sont
 * RETOUR : à la fin, la question pendant le rembobinage, sinon la sortie, qui oublie le film — jamais un rembobinage perdu
 * sans un mot ; ailleurs, ce que RETOUR y fait au premier appui (§ 8 ter).
 */
export function remoteShortcut(
  e: { key: string; repeat: boolean; modified: boolean; inField: boolean },
  ctx: { offer: VersionOffer; current: VersionChoice | null; screen: RemoteScreen },
): RemoteKey | null {
  if (e.repeat || e.modified || e.inField) return null;
  switch (e.key) {
    case 'Escape': case 'e': case 'E': return ctx.screen !== 'film' ? 'retour' : null;
    case ' ': return 'play';
    case 'ArrowLeft': return 'back';
    case 'ArrowRight': return 'ff';
    case 'm': case 'M': return 'mute';
    case 't': case 'T': return subtitleCycleKey(ctx.offer, ctx.current);
    default: return null;
  }
}

/**
 * Une touche de la télécommande qui a le focus (clavier, ou après un clic de souris) : Entrée l'appuie, une fois — la
 * répétition d'Entrée maintenue n'appuie plus (TÉLÉPHONE ou RETOUR se confirmeraient seuls) ; Espace reste PLAY/PAUSE
 * (`remoteShortcut`) et n'appuie jamais la touche focalisée en plus : une seule action par appui. Vrai : le navigateur
 * ne doit pas activer le bouton lui-même (preventDefault à l'enfoncement et au relâchement de la touche du clavier).
 */
export function focusedKeyBlocks(e: { key: string; repeat: boolean }): boolean {
  return e.key === ' ' || (e.key === 'Enter' && e.repeat);
}
