// La lumière du jour de la télécommande rétro : l'ombre des touches suit l'inclinaison du téléphone (spec
// docs/superpowers/specs/2026-12-15-telecommande-retro-design.md, § 8 bis). Blender a rendu une image par couche de
// lumière (`ambiance`, `haut-gauche`, `haut-droite`, `face`, tools/telecommande/) ; RemoteCanvas.tsx les additionne en
// lumière linéaire avec les poids calculés ici. Aucun React ici : tout se teste tel quel
// (tests/domain/remote-light.test.mjs).
//
// Le modèle des poids est celui de `poids()` dans tools/telecommande/sorties.py, qui a composé l'image « fixe » (le
// repli sans WebGL) à la pose de repos : à cette pose, la page doit retrouver `poseFixe.poids` du fichier de suivi.
//
// Imports de valeur avec leur extension et vers des modules eux-mêmes chargeables : Node charge ce fichier sans transformation.

import { REMOTE_TRAVEL_MS } from './remote-logic.ts';
import type { RemoteKey } from './remote-logic';

/**
 * L'inclinaison du téléphone, en degrés, telle que la donne `deviceorientation` : `beta` 0 = à plat, 90 = redressé vers
 * la télé ; `gamma` < 0 = penché à gauche. On suppose la télé droit devant, au-delà du haut du téléphone (§ 8 bis).
 */
export type TiltPose = { beta: number; gamma: number };

/** Les couches de lumière, dans l'ordre du fichier de suivi (`couches`) : c'est aussi l'ordre du shader. */
export type LightLayer = 'ambiance' | 'haut-gauche' | 'haut-droite' | 'face';
export type LightWeights = Record<LightLayer, number>;
export const LIGHT_LAYERS: readonly LightLayer[] = ['ambiance', 'haut-gauche', 'haut-droite', 'face'];

/**
 * La pose de repos : un téléphone tenu à 40°, droit. C'est la lumière fixe (sans gyroscope, sur refus, avec « moins de
 * mouvement »), et celle de l'image « fixe » (`poseFixe` du suivi).
 */
export const REST_POSE: Readonly<TiltPose> = Object.freeze({ beta: 40, gamma: 0 });

/** Constante de temps du lissage : la lumière glisse, elle ne tremble ni ne saute (§ 8 bis, « environ 0,3 s »). */
export const TILT_SMOOTH_MS = 300;

/**
 * Une lecture plus proche que ce demi-degré de la cible en cours est ignorée : le tremblement d'une main qui tient le
 * téléphone ne fait rien redessiner. Sur un geste, l'écart dépasse vite ce seuil et le lissage efface les marches.
 */
export const TILT_DEADBAND_DEG = 0.5;

/** À moins de 0,05° de sa cible, la lumière y est posée et le lissage s'arrête. */
export const TILT_SETTLED_DEG = 0.05;

/**
 * Le canevas ne redessine que si un poids a bougé d'au moins un millième : moins d'un quart de niveau sur 255 en sortie,
 * même là où la courbe sRGB est la plus raide pour les valeurs que portent les couches.
 */
export const LIGHT_WEIGHT_EPSILON = 1e-3;

/** Bornes de `deviceorientation` (beta dans [-180, 180), gamma dans [-90, 90)) : au-delà, la lecture est fausse. */
const BETA_LIMIT = 180;
const GAMMA_LIMIT = 90;
/** En penchant de ce côté, la rasante du côté opposé s'éteint entièrement (± 45° = un seul côté). */
const SIDE_FULL_DEG = 45;

const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));

function readableAngle(value: unknown, limit: number, rest: number): number {
  return typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= limit ? value : rest;
}

/**
 * Une pose lisible : chaque angle absent, non numérique, NaN, infini ou hors des bornes de `deviceorientation` prend celui
 * de la pose de repos, angle par angle. Appelé avant tout calcul : jamais un NaN dans les poids ni dans le lissage.
 */
export function readablePose(pose: { beta?: unknown; gamma?: unknown } | null | undefined): TiltPose {
  return {
    beta: readableAngle(pose?.beta, BETA_LIMIT, REST_POSE.beta),
    gamma: readableAngle(pose?.gamma, GAMMA_LIMIT, REST_POSE.gamma),
  };
}

/**
 * Les poids des couches pour une inclinaison (le modèle de `poids()` de sorties.py, sans son arrondi) : à plat, la télé
 * rase depuis le haut (cos² beta) ; redressé, elle éclaire de face (sin² beta) ; beta est borné à [0, 90], donc l'ombre
 * ne remonte jamais vers le haut de l'écran. En penchant, la rasante du côté opposé s'éteint peu à peu (gamma / 45 borné
 * à ± 1). Chaque poids reste dans [0, 1] et l'ambiance est toujours pleine.
 */
export function lightWeights(pose: { beta?: unknown; gamma?: unknown } | null | undefined): LightWeights {
  const { beta, gamma } = readablePose(pose);
  const b = (clamp(beta, 0, 90) * Math.PI) / 180;
  const grazing = Math.cos(b) ** 2;
  const side = clamp(gamma / SIDE_FULL_DEG, -1, 1);
  return {
    ambiance: 1,
    'haut-gauche': grazing * clamp(1 - side, 0, 1),
    'haut-droite': grazing * clamp(1 + side, 0, 1),
    face: Math.sin(b) ** 2,
  };
}

/**
 * Lissage exponentiel de constante TILT_SMOOTH_MS : en `dtMs`, la pose fait 1 − e^(−dt/300) du chemin vers `next`
 * (environ 63 % en 300 ms). Deux pas de 150 ms valent un pas de 300 ms : la vitesse ne dépend pas de la cadence de
 * l'écran. Un temps nul, négatif ou illisible ne bouge rien.
 */
export function smoothPose(prev: TiltPose, next: TiltPose, dtMs: number): TiltPose {
  const a = readablePose(prev);
  const b = readablePose(next);
  const dt = dtMs > 0 ? dtMs : 0;
  const k = 1 - Math.exp(-dt / TILT_SMOOTH_MS);
  return { beta: a.beta + (b.beta - a.beta) * k, gamma: a.gamma + (b.gamma - a.gamma) * k };
}

/** La lecture `to` s'écarte-t-elle de `from` d'au moins `deg` sur l'un des deux angles ? */
export function poseMoved(from: TiltPose, to: TiltPose, deg: number = TILT_DEADBAND_DEG): boolean {
  return Math.abs(to.beta - from.beta) >= deg || Math.abs(to.gamma - from.gamma) >= deg;
}

/** La lumière est-elle arrivée à sa cible (à TILT_SETTLED_DEG près) ? Le lissage s'arrête alors. */
export function poseSettled(pose: TiltPose, target: TiltPose): boolean {
  return !poseMoved(pose, target, TILT_SETTLED_DEG);
}

/**
 * La cible au retour du suivi (contexte du canevas rendu, « moins de mouvement » levé, page revenue) : la dernière
 * lecture connue, si elle s'écarte de la pose affichée ; sinon null. Sans elle, la lumière resterait à la pose de repos
 * tant que le téléphone ne bouge pas : Chrome n'envoie un événement que quand l'angle change (vu à l'essai dans Chrome,
 * après une perte du contexte).
 */
export function resumeTarget(shown: TiltPose, last: TiltPose | null): TiltPose | null {
  return last !== null && poseMoved(shown, last) ? last : null;
}

/** Faut-il redessiner : rien encore dessiné, ou un poids qui a bougé d'au moins LIGHT_WEIGHT_EPSILON. */
export function weightsMoved(drawn: LightWeights | null, next: LightWeights): boolean {
  if (drawn === null) return true;
  return LIGHT_LAYERS.some((layer) => Math.abs(next[layer] - drawn[layer]) >= LIGHT_WEIGHT_EPSILON);
}

// ===== Quand suivre l'inclinaison =====

/**
 * L'autorisation de l'inclinaison. `DeviceOrientationEvent.requestPermission()` n'est appelée que si elle existe, au
 * premier appui sur une touche ; sur le Chrome du Pixel (159, relevé par le contrôleur le 15/12/2026), elle existe et
 * se résout en « granted » sans fenêtre, et les événements arrivent sans rien demander.
 */
export type TiltPermission = 'unasked' | 'asking' | 'granted' | 'denied';

/** La réponse de requestPermission : tout ce qui n'est pas « granted » est un refus. */
export function tiltPermissionAnswer(answer: unknown): TiltPermission {
  return answer === 'granted' ? 'granted' : 'denied';
}

/**
 * Une mesure d'inclinaison valable : beta et gamma tous deux des nombres finis, dans les bornes de `deviceorientation`.
 * Sinon null — l'événement aux angles nuls d'un appareil sans capteur (Chrome du Mac en envoie un), un angle NaN ou
 * infini. Seule une mesure valable fait venir le canevas (lightSurface).
 */
export function tiltReading(e: { beta?: unknown; gamma?: unknown } | null | undefined): TiltPose | null {
  const beta = e?.beta;
  const gamma = e?.gamma;
  if (typeof beta !== 'number' || typeof gamma !== 'number') return null;
  if (!Number.isFinite(beta) || !Number.isFinite(gamma) || Math.abs(beta) > BETA_LIMIT || Math.abs(gamma) > GAMMA_LIMIT) return null;
  return { beta, gamma };
}

/**
 * `follow` : la lumière suit l'inclinaison (l'écoute commence au montage, sans attendre l'autorisation : les événements
 * arrivent sans elle sur le Chrome du Pixel ; un navigateur qui l'exige n'en envoie simplement pas avant) ;
 * `watch` : le canevas ne dessine pas (pas encore monté, en chargement, contexte perdu) — on écoute et on retient les
 * mesures, la lumière reste à la pose de repos, celle de l'image fixe à l'écran ; dès que le canevas dessine, elle
 * glisse vers la dernière mesure (resumeTarget) ;
 * `rest` : lumière fixe à la pose de repos, sans écoute — lumière éteinte, « moins de mouvement », autorisation refusée ;
 * `frozen` : page cachée, plus d'écoute et la lumière reste où elle était (rien ne se voit ; la ramener à la pose de
 * repos la ferait glisser à chaque retour sur la page — arbitrage du contrôleur, 15/12).
 */
export type TiltMode = 'follow' | 'watch' | 'rest' | 'frozen';

export function tiltMode(i: { enabled: boolean; reducedMotion: boolean; permission: TiltPermission; hidden: boolean; drawing: boolean }): TiltMode {
  if (!i.enabled || i.reducedMotion || i.permission === 'denied') return 'rest';
  if (i.hidden) return 'frozen';
  return i.drawing ? 'follow' : 'watch';
}

/**
 * Le canevas ou l'image fixe (arbitrage du contrôleur, 15/12) : ~74 Mo de textures sur le GPU et 483 Ko de couches ne se
 * justifient que si la lumière bouge. `mount` : le canevas est monté (il charge alors ses couches) ; `shows` : ce qui est
 * à l'écran.
 * - Sans mesure valable (PC sans gyroscope), avec « moins de mouvement », sur refus de l'autorisation, lumière éteinte :
 *   l'image fixe seule, qui EST la pose de repos ; ni canevas ni couches.
 * - Dès la première mesure valable : le canevas se monte ; l'image fixe reste à l'écran jusqu'à son premier dessin (fait
 *   à la pose de repos : aucun saut), puis la lumière glisse vers la mesure.
 * - Contexte perdu : le canevas ne dessine plus et l'image fixe reprend ; il reste monté, caché, pour revenir si le
 *   navigateur rend le contexte — une perte définitive reste sur l'image fixe.
 */
export type LightSurface = { mount: boolean; shows: 'fixe' | 'canvas' };

export function lightSurface(i: {
  enabled: boolean;
  reducedMotion: boolean;
  permission: TiltPermission;
  /** Une mesure valable (tiltReading) est-elle déjà arrivée ? */
  measured: boolean;
  /** Le canevas a-t-il dessiné, avec un contexte vivant ? */
  drawing: boolean;
}): LightSurface {
  if (!i.enabled || i.reducedMotion || i.permission === 'denied' || !i.measured) return { mount: false, shows: 'fixe' };
  return { mount: true, shows: i.drawing ? 'canvas' : 'fixe' };
}

// ===== La touche enfoncée, dans le canevas =====

/** L'image « enfoncée » d'une touche apparaît dans le temps de sa course (§ 6.1). */
export const KEY_DOWN_MS = REMOTE_TRAVEL_MS;
/** Elle remonte en environ 60 ms (§ 6.1 ; la même durée que la transition `.press` de RetroRemote.module.css). */
export const KEY_UP_MS = 60;

/** Le fondu d'une touche : son niveau (0 relevée, 1 enfoncée) va de `from` à `to` en `ms` depuis `at`. */
export type KeyFade = { from: number; to: number; at: number; ms: number };
export type KeyFades = Partial<Record<RemoteKey, KeyFade>>;

/** Le niveau d'une touche à l'instant `now` : la descente est linéaire, la remontée ralentit à la fin (ease-out). */
export function fadeLevel(fade: KeyFade, now: number): number {
  if (!(fade.ms > 0)) return fade.to;
  const t = clamp((now - fade.at) / fade.ms, 0, 1);
  const eased = fade.to >= fade.from ? t : 1 - (1 - t) ** 2;
  return fade.from + (fade.to - fade.from) * eased;
}

/**
 * Les fondus après un changement de la touche enfoncée (`pressed`, ou null) à l'instant `now` : la touche enfoncée
 * descend depuis son niveau du moment (sans saut si elle remontait), les autres remontent depuis le leur ; une touche
 * déjà en route vers son état garde son fondu, et une touche remontée sort de la liste.
 */
export function pressFades(fades: KeyFades, pressed: RemoteKey | null, now: number): KeyFades {
  const next: KeyFades = {};
  for (const key of Object.keys(fades) as RemoteKey[]) {
    const fade = fades[key];
    if (fade === undefined || key === pressed) continue;
    if (fade.to === 0) {
      if (now < fade.at + fade.ms) next[key] = fade;
    } else {
      next[key] = { from: fadeLevel(fade, now), to: 0, at: now, ms: KEY_UP_MS };
    }
  }
  if (pressed !== null) {
    const fade = fades[pressed];
    next[pressed] = fade !== undefined && fade.to === 1 ? fade : { from: fade === undefined ? 0 : fadeLevel(fade, now), to: 1, at: now, ms: KEY_DOWN_MS };
  }
  return next;
}

/** Un fondu est-il encore en route ? Le canevas redessine image après image jusqu'à sa fin, puis s'arrête. */
export function fadesMoving(fades: KeyFades, now: number): boolean {
  return Object.values(fades).some((fade) => fade !== undefined && now < fade.at + fade.ms);
}

// ===== Une panne laisse une trace =====

/**
 * La première couche refusée et sa raison, pour la trace en console quand la lumière du jour ne peut pas venir (une
 * couche absente au déploiement, une image qui ne se décode pas) : « /telecommande/jour-face-releve.webp : HTTP 404 ».
 * Null si tout est arrivé. Les adresses des couches sont publiques ; rien d'autre n'entre dans ce texte.
 */
export function firstLayerRefusal(
  urls: readonly string[],
  settled: readonly { status: 'fulfilled' | 'rejected'; reason?: unknown }[],
): string | null {
  const i = settled.findIndex((s) => s.status === 'rejected');
  if (i < 0) return null;
  const reason = settled[i].reason;
  const why = reason instanceof Error
    ? (reason.name && reason.name !== 'Error' ? `${reason.name} : ${reason.message}` : reason.message)
    : String(reason);
  return `${urls[i] ?? '?'} : ${why}`;
}
