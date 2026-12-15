'use client';

import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import {
  REST_POSE, lightSurface, poseMoved, poseSettled, resumeTarget, smoothPose, tiltMode, tiltPermissionAnswer, tiltReading,
} from './remote-light';
import type { LightSurface, TiltPermission, TiltPose } from './remote-light';

// L'inclinaison du téléphone pour la lumière du jour de la télécommande rétro (spec
// docs/superpowers/specs/2026-12-15-telecommande-retro-design.md, § 8 bis). Toutes les décisions sont celles, testées,
// de remote-light.ts (tiltReading, tiltMode, lightSurface, poseMoved, smoothPose, poseSettled, resumeTarget) ; ce crochet
// ne fait que les brancher sur `deviceorientation`, l'horloge des images, « moins de mouvement » et la visibilité de la
// page.
//
// Relevé par le contrôleur sur le Pixel 9a (Chrome 159, 15/12/2026) : `DeviceOrientationEvent.requestPermission`
// existe et se résout en « granted » sans fenêtre ; les événements arrivent sans rien demander, environ un par seconde
// au repos (seulement quand l'angle change) et 56 par seconde en mouvement. D'où : l'écoute commence au montage (le
// canevas démarre donc presque aussitôt sur le téléphone), et l'autorisation n'est demandée qu'au premier appui sur une
// touche (askTiltPermission), pour un navigateur qui l'exigerait. Seul un refus fixe la lumière.

const REDUCED_MOTION = '(prefers-reduced-motion: reduce)';
/** La première image d'un lissage n'a pas d'image précédente : on compte une image à 60 Hz. */
const FIRST_FRAME_MS = 1000 / 60;

type PermissionRequest = () => Promise<unknown>;

/** `DeviceOrientationEvent.requestPermission`, si ce navigateur l'a (rattachée à son constructeur). */
function permissionRequest(): PermissionRequest | null {
  if (typeof window === 'undefined') return null;
  const ctor = (window as unknown as { DeviceOrientationEvent?: { requestPermission?: unknown } }).DeviceOrientationEvent;
  const request = ctor?.requestPermission;
  return typeof request === 'function' ? () => Promise.resolve(request.call(ctor)) : null;
}

// L'autorisation vaut pour la page entière : une seule demande, partagée par toutes les télécommandes montées.
let permission: TiltPermission = 'unasked';
const permissionListeners = new Set<() => void>();
function setPermission(next: TiltPermission): void {
  permission = next;
  for (const listener of permissionListeners) listener();
}
function subscribePermission(listener: () => void): () => void {
  permissionListeners.add(listener);
  return () => permissionListeners.delete(listener);
}
const readPermission = () => permission;
const serverPermission = (): TiltPermission => 'unasked';

/**
 * Le premier appui sur une touche : le geste qui peut demander l'autorisation de l'inclinaison, si le navigateur en a
 * une. Appelé après l'action de la touche et sans l'attendre (rien n'est retardé). Sans geste valable au moment de
 * l'appel (navigator.userActivation inactif), la demande attend l'appui suivant plutôt que d'être refusée d'office.
 */
export function askTiltPermission(): void {
  if (permission !== 'unasked') return;
  const request = permissionRequest();
  if (request === null) return;
  const activation = (navigator as Navigator & { userActivation?: { isActive: boolean } }).userActivation;
  if (activation !== undefined && !activation.isActive) return;
  setPermission('asking');
  let answer: Promise<unknown>;
  try {
    answer = request();
  } catch {
    setPermission('denied');
    return;
  }
  answer.then((value) => setPermission(tiltPermissionAnswer(value)), () => setPermission('denied'));
}

function subscribeReducedMotion(listener: () => void): () => void {
  const query = window.matchMedia(REDUCED_MOTION);
  query.addEventListener('change', listener);
  return () => query.removeEventListener('change', listener);
}
const readReducedMotion = () => window.matchMedia(REDUCED_MOTION).matches;

function subscribeVisibility(listener: () => void): () => void {
  document.addEventListener('visibilitychange', listener);
  return () => document.removeEventListener('visibilitychange', listener);
}
const readHidden = () => document.visibilityState === 'hidden';
const serverFalse = () => false;

/** « Moins de mouvement », suivi s'il change : la lumière reste au repos, et le passage jour ↔ nuit se fait sans fondu. */
export function useReducedMotion(): boolean {
  return useSyncExternalStore(subscribeReducedMotion, readReducedMotion, serverFalse);
}

/** Ce que rend le crochet : la pose lissée, et le canevas ou l'image fixe (lightSurface). */
export interface TiltLight {
  pose: TiltPose;
  surface: LightSurface;
}

/**
 * La lumière du jour selon l'inclinaison. `enabled` : la lumière du jour est allumée (éteinte la nuit posée, après le
 * fondu : nightLayers de night-mode.ts) ;
 * `drawing` : le canevas a dessiné, avec un contexte vivant.
 *
 * L'écoute commence dès le montage (`watch`) : la première mesure valable fait monter le canevas (`surface.mount`), mais
 * la pose reste à la pose de repos — celle de l'image fixe à l'écran — tant que le canevas ne dessine pas. Son premier
 * dessin se fait donc à la pose de repos (aucun saut avec l'image fixe), puis la lumière glisse vers la dernière mesure
 * (`follow`). Sans mesure (PC sans gyroscope), avec « moins de mouvement » ou sur refus : ni canevas ni couches. Page
 * cachée : l'écoute est levée et la pose ne bouge plus jusqu'au retour.
 */
export function useTiltLight({ enabled, drawing }: { enabled: boolean; drawing: boolean }): TiltLight {
  const granted = useSyncExternalStore(subscribePermission, readPermission, serverPermission);
  const reducedMotion = useReducedMotion();
  const hidden = useSyncExternalStore(subscribeVisibility, readHidden, serverFalse);
  const mode = tiltMode({ enabled, reducedMotion, permission: granted, hidden, drawing });
  // Une mesure valable est-elle déjà arrivée ? Une fois vrai, le reste pour la vie de la télécommande.
  const [measured, setMeasured] = useState(false);
  const measuredSeen = useRef(false);

  const [pose, setPose] = useState<TiltPose>(REST_POSE);
  // La pose de repos, d'un coup, sans écoute (« moins de mouvement » ne veut pas d'un glissement) ou tant que le canevas
  // ne dessine pas. Ajustée pendant le rendu, au changement de mode, plutôt que par un effet qui rendrait deux fois.
  const [modeSeen, setModeSeen] = useState(mode);
  if (mode !== modeSeen) {
    setModeSeen(mode);
    if (mode === 'rest' || mode === 'watch') setPose(REST_POSE);
  }
  // La pose affichée, d'où repart le suivi quand il reprend.
  const shown = useRef<TiltPose>(pose);
  useLayoutEffect(() => {
    shown.current = pose;
  });
  // La dernière mesure valable, gardée d'une écoute à la suivante (voir resumeTarget).
  const lastReading = useRef<TiltPose | null>(null);

  useEffect(() => {
    if (mode !== 'watch' && mode !== 'follow') return;
    const follow = mode === 'follow';
    let current = shown.current;
    // Le suivi commence ou reprend : la lumière rejoint la dernière mesure sans attendre que le téléphone bouge.
    let target: TiltPose | null = follow ? resumeTarget(current, lastReading.current) : null;
    let frame = 0;
    let last = 0;

    // Une image du lissage : la pose fait son chemin vers la cible, et s'arrête posée dessus.
    const step = (now: number) => {
      frame = 0;
      if (target === null) return;
      const next = smoothPose(current, target, last === 0 ? FIRST_FRAME_MS : now - last);
      if (poseSettled(next, target)) {
        current = target;
        last = 0;
      } else {
        current = next;
        last = now;
        frame = requestAnimationFrame(step);
      }
      shown.current = current;
      setPose(current);
    };

    const glide = () => {
      if (frame !== 0) return;
      last = 0;
      frame = requestAnimationFrame(step);
    };

    const onOrientation = (event: DeviceOrientationEvent) => {
      // Seule une mesure valable compte : l'événement aux angles nuls d'un appareil sans capteur n'en est pas une.
      const reading = tiltReading(event);
      if (reading === null) return;
      lastReading.current = reading;
      if (!measuredSeen.current) {
        measuredSeen.current = true;
        setMeasured(true);
      }
      // En veille, la mesure est seulement retenue ; le tremblement de la main (moins d'un demi-degré) ne bouge rien.
      if (!follow || !poseMoved(target ?? current, reading)) return;
      target = reading;
      glide();
    };

    if (target !== null) glide();
    window.addEventListener('deviceorientation', onOrientation);
    return () => {
      window.removeEventListener('deviceorientation', onOrientation);
      cancelAnimationFrame(frame);
    };
  }, [mode]);

  return { pose, surface: lightSurface({ enabled, reducedMotion, permission: granted, measured, drawing }) };
}
