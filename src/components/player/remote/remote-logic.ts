// La logique pure de la télécommande rétro du Cast : l'appui, les confirmations, l'attente de la télé, l'afficheur et
// l'adaptation aux écrans. Aucun React ici : tout se teste tel quel (tests/domain/remote-logic.test.mjs). Spec :
// docs/superpowers/specs/2026-12-15-telecommande-retro-design.md (§ 5 à 9.1).
//
// Imports de valeur avec leur extension et vers des modules eux-mêmes chargeables : Node charge ce fichier sans transformation.

import type { CastScan } from '../../../cast/cast-machine';
import { castScanLabel, formatCastTime } from '../../../cast/cast-labels.ts';
import { versionLcd } from '../../../cast/remote-keys.ts';
import type { VersionChoice } from '../../../utils/version-choice';

/** Course d'une touche : à ce moment la commande part, la diode s'allume, le téléphone fait son clac (§ 6.1). */
export const REMOTE_TRAVEL_MS = 40;
/** Le second appui de TÉLÉPHONE ou RETOUR doit venir dans ce délai (§ 7). */
export const REMOTE_CONFIRM_MS = 3000;
/** Temps de lecture d'un message court sur l'afficheur (« ST GRAND »…). */
export const REMOTE_MESSAGE_MS = 1500;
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

export type PressState = { key: RemoteKey | null; down: boolean };
export const IDLE_PRESS: PressState = { key: null, down: false };

/**
 * `down` enfonce ; `bottom` (le minuteur du composant, REMOTE_TRAVEL_MS après) donne `fire` et `click`, une seule fois ;
 * `up` ou `leave` avant `bottom` : ni l'un ni l'autre. Un `bottom` qui arrive après l'abandon (minuteur non annulé) ou
 * pour une autre touche ne fait rien.
 */
export function pressReduce(
  p: PressState,
  e: { type: 'down' | 'bottom' | 'up' | 'leave'; key: RemoteKey },
): { state: PressState; fire: boolean; click: boolean } {
  switch (e.type) {
    case 'down': return { state: { key: e.key, down: true }, fire: false, click: false };
    case 'bottom':
      if (!p.down || p.key !== e.key) return { state: p, fire: false, click: false };
      // La touche reste enfoncée (key conservée) jusqu'à `up` ; `down: false` interdit un second départ.
      return { state: { key: e.key, down: false }, fire: true, click: true };
    case 'up': case 'leave': return { state: IDLE_PRESS, fire: false, click: false };
  }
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
  scan: CastScan | null;
  version: VersionChoice | null;
  volume: number;
  muted: boolean;
  message: string | null;
};

export type LcdLines = { top: [string, string]; time: string; total: string; bottom: [string, string, string] };

/** Les trois lignes de l'afficheur ; un `message` remplace la ligne 3 entière. */
export function lcdLines(i: LcdInput): LcdLines {
  const name = i.deviceName !== null && i.deviceName.trim() !== '' ? i.deviceName : 'TV';
  const top: [string, string] = [lcdText(name), lcdText(i.title)];
  const time = formatCastTime(i.position);
  const total = Number.isFinite(i.duration) && i.duration > 0 ? `/${formatCastTime(i.duration)}` : '';
  const bottom: [string, string, string] = i.message !== null
    ? [lcdText(i.message), '', '']
    : [
      castScanLabel(i.scan) ?? (i.paused ? '❚❚ PAUSE' : '▶ PLAY'),
      i.version !== null ? versionLcd(i.version) : '',
      i.muted ? 'MUTE' : `VOL ${Math.round(i.volume * 100)}`,
    ];
  return { top, time, total, bottom };
}

export type HereVariant = 'telephone' | 'ordinateur' | 'tablette';

/** TÉLÉPHONE ou RETOUR : la phrase de confirmation (clignotante) de l'afficheur. */
export function confirmLcd(key: ConfirmKey, ctx: { here: HereVariant; from: 'kiosk' | 'store' }): string {
  if (key === 'retour') return lcdText(ctx.from === 'kiosk' ? 'Retour à la borne ? Rappuyer' : 'Retour au vidéoclub ? Rappuyer');
  const where = ctx.here === 'telephone' ? 'Téléphone' : ctx.here === 'tablette' ? 'Tablette' : 'Ordinateur';
  return lcdText(`${where} ? Rappuyer`);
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
