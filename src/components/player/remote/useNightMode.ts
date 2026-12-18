'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  NIGHT_FADE_MS, initialNightPhase, nightAt, nightCheckDelay, nightFadeDone, nightPhase, readNightChoice, toggleNight,
  writeNightChoice,
} from './night-mode';
import type { NightChoice, NightPhase } from './night-mode';
import { useReducedMotion } from './useTiltLight';

// Le mode nuit de la télécommande rétro (spec docs/superpowers/specs/2026-12-15-telecommande-retro-design.md, § 8 bis) :
// toutes les décisions sont celles, testées, de night-mode.ts (nightAt, toggleNight, nightCheckDelay, nightPhase,
// nightFadeDone) ; ce crochet ne fait que les brancher sur l'horloge de l'appareil, son stockage local, la visibilité de
// la page et « moins de mouvement ».

/** Le stockage local de l'appareil ; son accès même peut lever (stockage refusé par les réglages) : alors aucun. */
export function nightStorage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export interface NightMode {
  /** Jour, nuit, ou le fondu de NIGHT_FADE_MS entre les deux (nightLayers dit ce que montre chaque phase). */
  phase: NightPhase;
  /** « Moins de mouvement » : le passage se fait sans fondu. */
  reducedMotion: boolean;
  /** LIGHT, au fond de course : l'inverse de ce qu'on voit, jusqu'au prochain coucher ou lever du soleil. */
  toggle: () => void;
}

/**
 * Jour ou nuit, d'après le soleil de Paris ou le choix de LIGHT gardé sur l'appareil. À l'ouverture, directement le bon
 * mode ; ensuite chaque passage (coucher, lever, LIGHT) se fait en fondu. On regarde l'horloge au prochain coucher ou
 * lever, au plus tard toutes les minutes, et dès que la page revient : une horloge changée à la main (l'essai sur
 * l'appareil) ou un téléphone sorti de veille est rattrapé sans attendre.
 */
export function useNightMode(): NightMode {
  const reducedMotion = useReducedMotion();
  // Lus une fois, à l'ouverture de la télécommande (elle n'existe qu'au client) : l'horloge et le choix gardé.
  const [opening] = useState(() => nightAt(new Date(), readNightChoice(nightStorage())));
  const choice = useRef<NightChoice | null>(opening.manual);
  const [night, setNight] = useState(opening.night);

  // La phase suit la nuit voulue et « moins de mouvement » : ajustée pendant le rendu, au changement, plutôt que par un
  // effet qui rendrait deux fois (même motif que useTiltLight).
  const [phase, setPhase] = useState<NightPhase>(() => initialNightPhase(opening.night));
  const [seen, setSeen] = useState({ night, reducedMotion });
  if (seen.night !== night || seen.reducedMotion !== reducedMotion) {
    setSeen({ night, reducedMotion });
    setPhase(nightPhase(phase, night, reducedMotion));
  }

  // La fin du fondu du rendu DOM : le mode est posé (un canevas du relief encore caché peut alors apparaître). Rappuyé
  // en route, le fondu repart.
  useEffect(() => {
    if (phase !== 'to-night' && phase !== 'to-day') return;
    const timer = window.setTimeout(() => setPhase((p) => nightFadeDone(p)), NIGHT_FADE_MS);
    return () => window.clearTimeout(timer);
  }, [phase]);

  // L'horloge.
  useEffect(() => {
    const storage = nightStorage();
    // Un choix gardé mais échu ou illisible ne sert plus : on l'efface.
    if (choice.current === null && readNightChoice(storage) !== null) writeNightChoice(storage, null);
    let timer = 0;
    const check = () => {
      window.clearTimeout(timer);
      const now = new Date();
      const next = nightAt(now, choice.current);
      if (choice.current !== null && next.manual === null) writeNightChoice(storage, null);
      choice.current = next.manual;
      setNight(next.night);
      timer = window.setTimeout(check, nightCheckDelay(now, choice.current));
    };
    const onVisibility = () => {
      if (document.visibilityState === 'visible') check();
    };
    timer = window.setTimeout(check, nightCheckDelay(new Date(), choice.current));
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, []);

  const toggle = useCallback(() => {
    const now = new Date();
    const next = toggleNight(now, choice.current);
    choice.current = next;
    writeNightChoice(nightStorage(), next);
    setNight(nightAt(now, next).night);
  }, []);

  return { phase, reducedMotion, toggle };
}
