import { useStore } from '../../store';
import type { KioskNoticeSpec } from './KioskNotice';
import { allFilms } from './kiosk-logic';
import { ORDER_FILM_PENDING, openFilmStep } from './kiosk-orders-logic';

/**
 * Ouvre la fiche d'un film désigné par son identifiant (`films.id`) depuis l'écran de commande. Le catalogue de la borne
 * est celui chargé à son ouverture : un film arrivé depuis n'y est pas, et la fiche retomberait sur un AUTRE film. Le
 * film est donc cherché dans le catalogue ; absent, le catalogue est relu, puis cherché à nouveau ; toujours absent (ou
 * relecture en échec), un message le dit (openFilmStep). `onOpen` n'est appelé qu'avec un film présent au catalogue.
 */
export function useOpenFilmById({ onOpen, onNotice }: { onOpen: (filmId: number) => void; onNotice: (notice: KioskNoticeSpec | null) => void }) {
  const loadFilmsFromApi = useStore((state) => state.loadFilmsFromApi);
  return (filmId: number) => {
    const present = () => allFilms(useStore.getState().films).some((f) => f.id === filmId);
    if (openFilmStep(present(), false) === 'open') {
      onOpen(filmId);
      return;
    }
    const settle = () => {
      if (openFilmStep(present(), true) === 'open') onOpen(filmId);
      else onNotice({ title: ORDER_FILM_PENDING, primary: { label: 'Fermer', onPress: () => onNotice(null) } });
    };
    void loadFilmsFromApi().then(settle, settle);
  };
}
