import { watchHereLabel } from '../kiosk/kiosk-logic';

// Une seule lecture de l'appareil pour tout le lecteur : l'invite (« Continuer sur … »), la liaison perdue du Cast et la
// touche TÉLÉPHONE de la télécommande (TÉLÉPHONE, ORDINATEUR, TABLETTE). Module neutre : CastPanels importe la
// télécommande, qui lit l'appareil ; le lire dans CastPanels ferait un import circulaire.

/** Où regarder ici, lu sur l'appareil comme la borne le fait (pointeur, petit côté de l'écran). */
export function readHereLabel(): ReturnType<typeof watchHereLabel> {
  if (typeof window === 'undefined') return watchHereLabel({ coarsePointer: false, shortSide: 1080 });
  return watchHereLabel({
    coarsePointer: window.matchMedia('(pointer: coarse)').matches,
    shortSide: Math.min(window.screen.width, window.screen.height),
  });
}
