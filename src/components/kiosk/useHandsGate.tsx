// La porte devant la question du retour : à la première fois, un message demande les mains (spec mains-teinte, § 4).
import { useCallback } from 'react';
import { useStore } from '../../store';
import { KioskHandsChoice } from './KioskHands';
import { needsHandsChoice } from './kiosk-hands-logic';
import type { KioskNoticeSpec } from './KioskNotice';

/**
 * Rend la porte : `gate(next)` lance `next` tout de suite quand le visiteur a déjà sa teinte (ou qu'aucune main ne
 * paraîtra), sinon ouvre « Vos mains » et ne lance `next` qu'après un choix accepté par le serveur. Le message n'a pas
 * de bouton : le geste retour le ferme comme tout message, et `next` n'est alors jamais appelé.
 */
export function useHandsGate(o: { deviceHasFilm: boolean; onNotice: (n: KioskNoticeSpec | null) => void }): (next: () => void) => void {
  const { deviceHasFilm, onNotice } = o;
  return useCallback(
    (next: () => void) => {
      const reducedMotion = typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      if (!needsHandsChoice({ tone: useStore.getState().handTone, reducedMotion, deviceHasFilm })) {
        next();
        return;
      }
      onNotice({
        title: 'Vos mains',
        body: 'Choisissez la teinte de vos mains. Vous pourrez la changer dans Mon compte.',
        content: <KioskHandsChoice onChosen={() => { onNotice(null); next(); }} />,
      });
    },
    [deviceHasFilm, onNotice],
  );
}
