// Ce que fait VHSEffects selon l'état du lecteur. Aucun React : la décision se teste telle quelle
// (tests/domain/vhs-effects-logic.test.mjs).
//
// VHSEffects ne dessine que ce qui se voit : les lignes de suivi de la pause et les barres de FF/RW. En lecture il ne
// monte rien et ne calcule rien (le grain et le balayage d'avant étaient invisibles : le bruit tombait sur des pixels transparents).

export interface VhsEffectsMode {
  /** Lignes blanches qui défilent pendant la pause. */
  trackingLines: boolean;
  /** Barres de suivi, franges de couleur et décalages de l'avance / du retour rapides. */
  distortion: boolean;
  /** Cet état dessine en continu (une boucle requestAnimationFrame est nécessaire). */
  loop: boolean;
}

export function vhsEffectsMode(playerState: 'playing' | 'paused' | 'seeking' | 'rewinding' | 'fastforwarding'): VhsEffectsMode {
  const trackingLines = playerState === 'paused';
  const distortion = playerState === 'rewinding' || playerState === 'fastforwarding';
  return { trackingLines, distortion, loop: trackingLines || distortion };
}

/** La boucle tourne dans les états qui dessinent, et tant que la distorsion d'un FF/RW fini retombe (`distortion` > 0). */
export function needsLoop(mode: VhsEffectsMode, distortion: number): boolean {
  return mode.loop || distortion > 0;
}

/** Le canevas n'est monté que lorsqu'il sert : dans un état qui dessine, ou le temps que la distorsion retombe (`fading`). */
export function canvasShown(mode: VhsEffectsMode, fading: boolean): boolean {
  return mode.loop || fading;
}
