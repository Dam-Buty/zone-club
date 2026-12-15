// Ce que fait VHSEffects selon l'état du lecteur. Aucun React : la décision se teste telle quelle
// (tests/domain/vhs-effects-logic.test.mjs).
//
// Le grain est un calque CSS (une tuile de bruit fabriquée une fois, déplacée par le compositeur) : il ne coûte aucun
// travail JavaScript. Seuls les lignes de suivi de la pause et les barres de FF/RW demandent une boucle de dessin.

/** Opacité du calque de grain. Même rapport qu'avant entre pause et lecture (0,08 contre 0,03 d'intensité de bruit). */
export const VHS_GRAIN_OPACITY = { normal: 0.045, paused: 0.12 } as const;

export interface VhsEffectsMode {
  grainOpacity: number;
  /** Lignes blanches qui défilent pendant la pause. */
  trackingLines: boolean;
  /** Barres de suivi, franges de couleur et décalages de l'avance / du retour rapides. */
  distortion: boolean;
  /** Une boucle requestAnimationFrame est nécessaire (sinon aucune ne tourne). */
  loop: boolean;
}

export function vhsEffectsMode(playerState: 'playing' | 'paused' | 'seeking' | 'rewinding' | 'fastforwarding'): VhsEffectsMode {
  const paused = playerState === 'paused';
  const distortion = playerState === 'rewinding' || playerState === 'fastforwarding';
  return {
    grainOpacity: paused ? VHS_GRAIN_OPACITY.paused : VHS_GRAIN_OPACITY.normal,
    trackingLines: paused,
    distortion,
    loop: paused || distortion,
  };
}
