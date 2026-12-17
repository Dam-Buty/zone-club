// La logique pure de la télécommande rétro du Cast : l'appui, les confirmations, l'attente de la télé, ce que fait
// chaque touche, l'afficheur, les zones d'appui et l'adaptation aux écrans. Aucun React ici : tout se teste tel quel
// (tests/domain/remote-logic.test.mjs, tests/domain/retro-remote.test.mjs). Spec :
// docs/superpowers/specs/2026-12-15-telecommande-retro-design.md (§ 5 à 9.1).
//
// Imports de valeur avec leur extension et vers des modules eux-mêmes chargeables : Node charge ce fichier sans transformation.

import type { CastScan, CastState, CastView } from '../../../cast/cast-machine';
import { CAST_ACK_TIMEOUT_MS } from '../../../cast/cast-machine.ts';
import { castBackLabel, castNoticeView, castScanLabel, castSubtitleSizeLcd, nextSubtitleSize } from '../../../cast/cast-labels.ts';
import type { CastSubtitleSize } from '../../../cast/cast-labels';
import { subtitleForKey, versionForKey, versionLcd } from '../../../cast/remote-keys.ts';
import { nextSubtitle } from '../../../utils/version-choice.ts';
import type { VersionChoice, VersionOffer } from '../../../utils/version-choice';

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
 * page au premier plan).
 */
export type LcdEvent =
  | { type: 'press'; key: RemoteKey; at: number }
  | { type: 'message'; text: string; at: number }
  | { type: 'hold'; ms: number; at: number }
  | { type: 'tick'; at: number };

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
 * `hold` prolonge le message affiché (jamais ne l'abrège), jamais celui qui attend. `act` est null hors d'un appui.
 */
export function lcdReduce(s0: LcdState, e: LcdEvent): { state: LcdState; act: 'ask' | 'confirm' | 'pass' | null } {
  const s = settleLcd(s0, e.at);
  switch (e.type) {
    case 'tick': return { state: s, act: null };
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
      if (!asking) return { state: s, act: 'pass' };
      const m = s.message;
      return { state: { ...s, ask: null, message: m !== null && m.until === null ? { ...m, until: e.at + REMOTE_MESSAGE_MS } : m }, act: 'pass' };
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

/**
 * TÉLÉPHONE ou RETOUR, au premier appui : ce que l'afficheur écrit en grand à la place de tout le reste (§ 7, décision
 * de Rusmir du 15/12 après l'essai sur le Pixel — l'ancien « RETOUR À LA BORNE ? RAPPUYER » sur une ligne ne se voyait
 * pas). RETOUR : « SORTIR ? » / « RÉAPPUYER SUR RETOUR » ; TÉLÉPHONE : la question et l'inscription de l'appareil.
 */
export function confirmLcd(key: ConfirmKey, here: HereVariant): ConfirmAsk {
  if (key === 'retour') return { question: lcdText('Sortir ?'), press: lcdText('Réappuyer sur retour') };
  const words = HERE_ASK[here];
  return { question: lcdText(words.question), press: lcdText(`Réappuyer sur ${words.key}`) };
}

/**
 * La vitre de l'afficheur telle que RetroRemote.module.css la met en page, en unités de son conteneur (cqh : centièmes
 * de sa hauteur, cqw : de sa largeur) : la taille du compteur, celle des lignes ordinaires, et les marges de `.lcdFace`.
 * Un test vérifie que la feuille dit la même chose.
 */
export const LCD_LAYOUT = { timeCqh: 42, lineCqh: 12, padTopCqh: 7, padBottomCqh: 6, padSideCqw: 3.6 } as const;

// ===== La police de l'afficheur : « Afficheur 21 », à 21 segments (§ 8.1, décision de Rusmir du 17/12) =====

/**
 * Les caractères que dessine « Afficheur 21 » : tools/afficheur-21/couverture.txt, que le générateur écrit avec la police
 * (un test vérifie qu'ils sont les mêmes). La police dessine en plus, sans accent et en capitale, les minuscules et les
 * lettres de U+00C0 à U+017F dont la lettre de base est ici, l'espace insécable et l'espace fine insécable.
 */
export const LCD_COVERAGE = " !'()*+,-./0123456789:<=>?ABCDEFGHIJKLMNOPQRSTUVWXYZ_«·»×";
/** Chasse d'un caractère, espace comprise, en em : la cellule (660) et ses deux approches (60), en 1/1000 em. */
export const LCD_CELL_EM = 0.78;
/** Chasse de « : », « . », « ' » et « , », étroits (une apostrophe dans une case entière se lisait comme une espace). */
export const LCD_NARROW_EM = 0.3;
const LCD_NARROW = new Set([':', '.', "'", ',']);
/**
 * Le dessin d'« Afficheur 21 » est haut de 1 em (les capitales de la police d'avant, environ 0,6 em) : les plafonds des
 * écrans en grand (§ 7, § 8 ter) sont multipliés par ce facteur.
 */
export const LCD_BIG_SCALE = 0.7;

const LCD_COVERED = new Set(LCD_COVERAGE);
const NBSP = '\u00a0';
const NNBSP = '\u202f';
/**
 * Ce que la police ne dessine pas mais qui a un équivalent qu'elle dessine (§ 8.1), dont les lettres sans décomposition
 * en lettre de base et accent (Ø, Ł, Đ, Ħ, Ŧ et leurs minuscules). ı n'y est pas : la police le dessine déjà, en I.
 */
const LCD_SUBSTITUTES: Readonly<Record<string, string>> = {
  Œ: 'OE', œ: 'oe', Æ: 'AE', æ: 'ae', ß: 'SS',
  Ø: 'O', ø: 'o', Ł: 'L', ł: 'l', Đ: 'D', đ: 'd', Ħ: 'H', ħ: 'h', Ŧ: 'T', ŧ: 't',
  '’': "'", '‘': "'", '‚': "'", 'ʼ': "'", '“': "'", '”': "'", '„': "'", '"': "'",
  '&': '+', '…': '...', '–': '-', '—': '-',
};

/** La police dessine `c` : la table de caractères que tools/afficheur-21/fabrique.py écrit, règle pour règle. */
function lcdDraws(c: string): boolean {
  if (LCD_COVERED.has(c) || c === NBSP || c === NNBSP) return true;
  const cp = c.codePointAt(0) ?? 0;
  if (!((cp >= 0x61 && cp <= 0x7a) || (cp >= 0xc0 && cp <= 0x17f))) return false;
  return LCD_COVERED.has(c.normalize('NFD')[0].toUpperCase());
}

/** Une lettre que la police ne dessine pas, ramenée à sa lettre de base quand la police dessine celle-ci (Ș → S, Ǎ → A). */
function lcdBaseLetter(c: string): string | null {
  if (!/\p{L}/u.test(c)) return null;
  const base = c.normalize('NFD')[0];
  return base !== c && /\p{L}/u.test(base) && lcdDraws(base) ? base : null;
}

/**
 * Ce que l'afficheur écrit d'un texte : seulement ce que la police dessine (§ 8.1), pour qu'aucun caractère ne s'affiche
 * jamais dans une autre police. Rien de ce qu'elle dessine n'est remplacé : les lettres accentuées restent telles quelles
 * (elle les dessine sans accent). Œ → OE, Æ → AE, ß → SS, Ø → O, Ł → L, Đ → D, Ħ → H, Ŧ → T, apostrophes et guillemets
 * typographiques → ', & → +, … → ..., – et — → - ; une autre lettre que la police ne dessine pas → sa lettre de base
 * (Ș → S, Ǎ → A) ; tout autre caractère → une espace. Un accent resté séparé de sa lettre se recompose avec elle, ou
 * disparaît (comme le sélecteur de variante d'un émoji) : il n'occupe jamais de case. Le texte lu par les lecteurs
 * d'écran ne passe pas par ici.
 */
export function lcdGlyphs(s: string): string {
  let out = '';
  for (const c of s.normalize('NFC')) {
    if (lcdDraws(c)) out += c;
    else if (!/\p{M}/u.test(c)) out += LCD_SUBSTITUTES[c] ?? lcdBaseLetter(c) ?? ' ';
  }
  return out;
}

/** Les pictogrammes fixes de l'afficheur : ▶, ❚❚, ■ et ◀◀, dessinés par la page, jamais par une police (§ 8.1). */
export type LcdPictogram = 'play' | 'pause' | 'stop' | 'rewind';
const LCD_PICTOGRAM_MARKS: readonly (readonly [string, LcdPictogram])[] = [['▶', 'play'], ['❚❚', 'pause'], ['■', 'stop'], ['◀◀', 'rewind']];
/** Hauteur d'un pictogramme, en em, et sa marge à droite : la place de l'espace qui le suivait dans le texte. */
export const LCD_ICON_EM = 0.72;
export const LCD_ICON_GAP_EM = 0.45;
/**
 * Le dessin des pictogrammes, en SVG, dans une boîte haute de 10 (`w` : sa largeur) : ▶, ❚❚ et ■ repris de la maquette
 * validée, ◀◀ dans le même esprit (deux triangles pointés à gauche, bout à bout).
 */
export const LCD_PICTOGRAMS: Readonly<Record<LcdPictogram, { w: number; d: string }>> = {
  play: { w: 10, d: 'M1 0L9.5 5L1 10Z' },
  pause: { w: 10, d: 'M1 0H4V10H1ZM6 0H9V10H6Z' },
  stop: { w: 10, d: 'M0.5 0.5H9.5V9.5H0.5Z' },
  rewind: { w: 18, d: 'M9 0L0.5 5L9 10ZM17.5 0L9 5L17.5 10Z' },
};

/** La largeur d'un pictogramme dessiné, en em, sans sa marge (au millième : 0,72 ; ◀◀ 1,296). */
export function lcdIconWidthEm(icon: LcdPictogram): number {
  return Math.round(((LCD_ICON_EM * LCD_PICTOGRAMS[icon].w) / 10) * 1000) / 1000;
}

/** Ce que l'afficheur dessine d'une ligne : son pictogramme de tête, puis ce que la police écrit. */
export type LcdInk = { icon: LcdPictogram | null; text: string };

/**
 * Une ligne de l'afficheur telle que la page la dessine : son pictogramme de tête (▶, ❚❚, ■ ou ◀◀ suivi d'une espace,
 * qui devient la marge du pictogramme), puis le reste passé par `lcdGlyphs`. Ailleurs dans la ligne, ces signes sont des
 * caractères comme les autres : une espace.
 */
export function lcdDrawn(s: string): LcdInk {
  for (const [mark, icon] of LCD_PICTOGRAM_MARKS) {
    if (s === mark || s.startsWith(`${mark} `)) return { icon, text: lcdGlyphs(s.slice(mark.length + 1)) };
  }
  return { icon: null, text: lcdGlyphs(s) };
}

/**
 * La largeur de ce que l'afficheur dessine d'un texte (`lcdDrawn`), en em : le pictogramme de tête et sa marge, puis
 * LCD_CELL_EM par caractère, LCD_NARROW_EM pour « : », « . », « ' » et « , ».
 */
export function lcdWidthEm(s: string): number {
  const drawn = lcdDrawn(s);
  let cells = 0;
  let narrow = 0;
  for (const c of drawn.text) {
    if (LCD_NARROW.has(c)) narrow += 1;
    else cells += 1;
  }
  const head = drawn.icon === null ? 0 : lcdIconWidthEm(drawn.icon) + LCD_ICON_GAP_EM;
  return cells * LCD_CELL_EM + narrow * LCD_NARROW_EM + head;
}

// ===== Jamais un caractère coupé (§ 8.1, précisé après les captures de la tâche 13e0) =====

/** Écart toléré dans les sommes de largeurs (em). */
const LCD_EPS = 1e-9;
/** Part de la largeur utile qu'une ligne de la question remplit au plus : une marge pour l'arrondi du rendu. */
const LCD_FILL = 0.97;
/**
 * La place du nom de la télé sur la ligne 1 : `.lcdDevice` (max-width) en prend cette part (décision du 17/12 : 55 %
 * laissait « TÉLÉVISEUR PIÈCE À » se lire d'une traite avec le titre). Un test vérifie la feuille.
 */
export const LCD_DEVICE_SHARE = 0.4;
/** Entre le nom de la télé et le titre, au moins ce nombre de cases (l'écart de `.lcdTop`, posé par RetroRemote.tsx). */
export const LCD_DEVICE_GAP_CELLS = 2;
/**
 * Marge d'arrondi du nom de la télé, en em : 1,4 pixel de l'image à la taille des petites lignes (27,72 px). Une marge
 * fixe et non une part : l'arrondi du rendu ne grandit pas avec la place (avec 3 %, « TÉLÉVISEUR PIÈCE » ne tenait plus).
 */
const LCD_DEVICE_EDGE_EM = 0.05;

/** La largeur utile de la vitre `glass` (pixels de l'image, `suivi.afficheur`) en cqh : sans les marges de côté de `.lcdFace`. */
function usableCqh(glass: { l: number; h: number }): number {
  return ((100 - 2 * LCD_LAYOUT.padSideCqw) / 100) * (glass.l / glass.h) * 100;
}

/** La place du nom de la télé, en em de ses caractères (les petites lignes, 12 cqh), marge d'arrondi déduite. */
export function lcdDeviceEm(glass: { l: number; h: number }): number {
  return (LCD_DEVICE_SHARE * usableCqh(glass)) / LCD_LAYOUT.lineCqh - LCD_DEVICE_EDGE_EM;
}

/** Un mot d'une seule lettre (« À », « A ») : un nom coupé ne finit jamais sur lui. Un chiffre n'est pas une lettre. */
function singleLetter(word: string): boolean {
  const chars = [...word];
  return chars.length === 1 && /\p{L}/u.test(chars[0]);
}

/**
 * Un texte qui doit tenir dans `maxEm` sans défiler (le nom de la télé, § 8.1) : entier s'il tient ; sinon les mots
 * entiers qui tiennent, sans jamais finir par un mot d'une seule lettre (« TÉLÉVISEUR PIÈCE », pas « TÉLÉVISEUR PIÈCE
 * À ») ; si le premier mot seul ne tient pas, ses premières cases entières. Mesuré sur ce que la police écrit
 * (`lcdWidthEm`) ; le texte rendu reste à passer par `lcdDrawn`, et les lecteurs d'écran lisent le texte entier.
 */
export function lcdFitWords(s: string, maxEm: number): string {
  if (lcdWidthEm(s) <= maxEm + LCD_EPS) return s;
  const words = s.split(' ');
  let kept = words[0];
  if (lcdWidthEm(kept) > maxEm + LCD_EPS) {
    let cut = '';
    for (const c of kept) {
      if (lcdWidthEm(cut + c) > maxEm + LCD_EPS) break;
      cut += c;
    }
    return cut;
  }
  let count = 1;
  for (const word of words.slice(1)) {
    if (lcdWidthEm(`${kept} ${word}`) > maxEm + LCD_EPS) break;
    kept = `${kept} ${word}`;
    count += 1;
  }
  while (count > 1 && singleLetter(words[count - 1])) count -= 1;
  return words.slice(0, count).join(' ');
}

/** Les largeurs, en em, des éléments d'une ligne dessinée : le pictogramme avec sa marge, puis chaque caractère. */
function lcdUnits(line: LcdInk): number[] {
  const units = line.icon === null ? [] : [lcdIconWidthEm(line.icon) + LCD_ICON_GAP_EM];
  for (const c of line.text) units.push(LCD_NARROW.has(c) ? LCD_NARROW_EM : LCD_CELL_EM);
  return units;
}

/**
 * Le nombre de pas d'une ligne qui défile dans une fenêtre de `windowEm` : 0 si elle y tient ; sinon le premier élément
 * à partir duquel tout le reste tient (le pictogramme compte pour un) — la fin est montrée au dernier pas.
 */
export function lcdScrollStepCount(line: LcdInk, windowEm: number): number {
  const units = lcdUnits(line);
  const rest: number[] = new Array(units.length + 1).fill(0);
  for (let k = units.length - 1; k >= 0; k -= 1) rest[k] = rest[k + 1] + units[k];
  for (let k = 0; k < units.length; k += 1) if (rest[k] <= windowEm + LCD_EPS) return k;
  return units.length;
}

/**
 * Le morceau d'une ligne qui défile montré au pas `start` (§ 8.1) : à partir de son `start`-ième élément (le pictogramme
 * compte pour un), tous les caractères entiers qui tiennent dans `windowEm`, et pas un de plus. Une grille de cases fixe
 * ne suffirait pas : « : », « . », « ' » et « , » sont étroits, et le texte en sortirait.
 */
export function lcdSlice(line: LcdInk, start: number, windowEm: number): LcdInk {
  const units = lcdUnits(line);
  const head = line.icon === null ? 0 : 1;
  let width = 0;
  let end = start;
  while (end < units.length && width + units[end] <= windowEm + LCD_EPS) {
    width += units[end];
    end += 1;
  }
  const chars = [...line.text];
  return {
    icon: start === 0 && head === 1 && end > 0 ? line.icon : null,
    text: chars.slice(Math.max(0, start - head), Math.max(0, end - head)).join(''),
  };
}

/** Comment défile une ligne trop longue : en va-et-vient (le titre), une fois (un message), ou pas (« moins de mouvement »). */
export type LcdScrollMode = 'loop' | 'once' | 'still';

/**
 * Le pas montré `elapsed` ms après le début d'une ligne qui défile en `steps` pas (`lcdScrollStepCount`), au rythme de
 * `lcdScroll` (celui du glissement d'avant), et dans combien de ms il change (`nextMs`, Infinity s'il ne change plus) :
 * - `once` (un message) : 0 pendant `leadMs`, puis un pas toutes les `travelMs / steps` ms ; la fin, atteinte à
 *   `leadMs + travelMs`, reste ;
 * - `loop` (le titre) : un aller en `totalMs` — 15 % d'attente, le trajet en 70 %, 15 % d'attente —, puis le retour, et
 *   ainsi de suite ;
 * - `still` (le titre avec « moins de mouvement ») : le début, immobile.
 * Calculé sur le temps écoulé : un minuteur en retard ne décale pas la suite.
 */
export function lcdScrollAt(
  plan: { leadMs: number; travelMs: number; totalMs: number },
  steps: number,
  elapsed: number,
  mode: LcdScrollMode,
): { step: number; nextMs: number } {
  if (steps <= 0 || mode === 'still') return { step: 0, nextMs: Infinity };
  const t = Math.max(0, elapsed);
  if (mode === 'once') {
    const pace = plan.travelMs / steps;
    const step = Math.min(steps, Math.max(0, Math.floor((t - plan.leadMs) / pace)));
    return step >= steps ? { step, nextMs: Infinity } : { step, nextMs: Math.max(1, plan.leadMs + (step + 1) * pace - t) };
  }
  const T = plan.totalMs;
  const hold = 0.15 * T;
  const pace = (0.7 * T) / steps;
  const pass = Math.floor(t / T);
  const p = t - pass * T;
  const moved = Math.min(steps, Math.max(0, Math.floor((p - hold) / pace)));
  // Le prochain changement : le pas suivant de ce passage, sinon le premier pas du passage suivant.
  const next = moved < steps ? hold + (moved + 1) * pace : T + hold + pace;
  return { step: pass % 2 === 0 ? moved : steps - moved, nextMs: Math.max(1, next - p) };
}

/** La touche à rappuyer, au plus (cqh), avant la mise à l'échelle du dessin : plus petite que la question. */
export const LCD_ASK_PRESS_MAX_CQH = 30;

/** Un plafond d'écran en grand, à l'échelle du dessin d'« Afficheur 21 » (× LCD_BIG_SCALE), au centième. */
function bigCap(cqh: number): number {
  return Math.round(cqh * LCD_BIG_SCALE * 100) / 100;
}

/**
 * Les tailles des deux lignes de la question, en cqh : pour chacune, la plus grande qui la fait tenir dans la largeur
 * utile de la vitre `glass` (pixels de l'image, `suivi.afficheur`), sans défiler ni déborder — « sur toute sa largeur » —,
 * plafonnée à la taille du compteur pour la question, à LCD_ASK_PRESS_MAX_CQH pour la touche à rappuyer, ces deux
 * plafonds × LCD_BIG_SCALE. La largeur se compte caractère par caractère (`lcdWidthEm`). La mise en page se fait dans la
 * plaque, avant la mise à l'échelle : la question tient de la même façon sur tous les écrans.
 */
export function askSizes(ask: ConfirmAsk, glass: { l: number; h: number }): { question: number; press: number } {
  const room = usableCqh(glass) * LCD_FILL;
  // Arrondi par défaut au centième : jamais un cheveu de trop.
  const fit = (text: string, max: number) => Math.min(max, Math.floor((room / lcdWidthEm(text)) * 100) / 100);
  return { question: fit(ask.question, bigCap(LCD_LAYOUT.timeCqh)), press: fit(ask.press, bigCap(LCD_ASK_PRESS_MAX_CQH)) };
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
 * La télécommande s'affiche quand la télé joue ce film (`remote`), et RESTE à l'écran pendant que la télé recharge l'autre
 * version du même film (`loading` avec `cast.swap`, § 6.5) : le panneau d'attente n'est que celui d'un premier lancement.
 */
export function showsRemote(view: CastView, swapping: boolean): boolean {
  return view === 'remote' || (view === 'loading' && swapping);
}

/**
 * Un panneau du Cast couvre le lecteur : tout ce que `CastPanels` affiche (télécommande, attente du sélecteur, de la
 * connexion ou du lancement, liaison perdue). Hors lecture locale, autre film sur la TV et film fini, qui ne montrent rien.
 */
export function castCoversPlayer(view: CastView): boolean {
  return view !== 'local' && view !== 'other-on-tv' && view !== 'ended';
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
 * L'avis du Cast que l'afficheur lit (§ 8) : le repli d'un changement de version de CE film seulement (« LA VOSTFR NE SE
 * LANCE PAS SUR SALON. LE FILM CONTINUE EN VF. »), que la machine garde justement pour qu'il se lise une fois la
 * télécommande revenue. Les autres avis de ce film font quitter la télécommande : le lecteur les montre. Celui d'un AUTRE
 * film, que la machine garde en reprenant la télécommande d'un film retrouvé sur la télé (`enterRemote`), n'est jamais dit ici.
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
 * (raccourcis du navigateur), ni pendant la saisie d'un champ. Échap et E restent au lecteur : il se referme, la télé continue.
 */
export function remoteShortcut(
  e: { key: string; repeat: boolean; modified: boolean; inField: boolean },
  ctx: { offer: VersionOffer; current: VersionChoice | null },
): RemoteKey | null {
  if (e.repeat || e.modified || e.inField) return null;
  switch (e.key) {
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
