import { useEffect } from 'react';
import { useStore } from '../../store';
import type { Film } from '../../types';

/**
 * Lien profond `/?film=<id>` (notification de la borne) : App pose `kioskOpenFilmId`. Dès que le catalogue
 * est chargé et l'accueil passé (`ready`), la fiche du film s'ouvre — si le film est au catalogue. Dans tous
 * les cas la demande est consommée, pour que la fiche ne se rouvre pas ailleurs.
 * Un visiteur non connecté voit la fiche aussi : ses boutons demandent eux-mêmes la connexion.
 */
export function useOpenFilmFromLink(catalogue: Film[], ready: boolean, onOpen: (film: Film) => void): void {
  const wanted = useStore((state) => state.kioskOpenFilmId);
  const setKioskOpenFilmId = useStore((state) => state.setKioskOpenFilmId);
  useEffect(() => {
    if (wanted === null || !ready) return;
    const film = catalogue.find((f) => f.id === wanted);
    if (film) onOpen(film);
    setKioskOpenFilmId(null);
  }, [wanted, ready, catalogue, onOpen, setKioskOpenFilmId]);
}
