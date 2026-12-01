import type { MouseEvent } from 'react';
import type { Film } from '../../types';
import type { KioskNoticeSpec } from './KioskNotice';
import { WATCH_TEXTS, watchLabel, watchTarget } from './kiosk-watchlist-logic';
import type { Watchlist } from './useWatchlist';
import styles from './KioskWatchlist.module.css';

// « MA LISTE » : une étoile seule, grande et centrée, dans la colonne de gauche de l'ardoise, entre la valeur de
// « VERSION » et le filet du titre. Rusmir, 30/11/2026 : une ligne « MA LISTE » suivie de l'étoile, dans le style des étiquettes ; puis le
// 01/12/2026, après l'essai sur son téléphone : « supprime le texte de ma liste et mets l'étoile à la place, centre-la et
// agrandis-la » ; puis le mot « LISTE », à la verticale, collé au bord gauche de la colonne, l'étoile centrée dans la
// place qui reste. Étoile grise en contour hors de la liste, orange et pleine dedans ; le mot reste gris. Le nom
// accessible du bouton dit ce que fera l'appui.
// Un appui range le film dans la liste « À voir plus tard » ou l'en retire ; il n'ouvre jamais la fiche (la jaquette est
// à côté).

/** Une étoile à cinq branches, dessinée : jamais un caractère tiré d'une police de secours. */
const STAR = 'M12 1.4 14.88 8.44 22.46 9 16.66 13.91 18.47 21.3 12 17.3 5.53 21.3 7.34 13.91 1.54 9 9.12 8.44Z';

interface KioskWatchStarProps {
  film: Film;
  watchlist: Watchlist;
  isAuthenticated: boolean;
  /** La connexion de la borne ; `then` part une fois connecté. */
  onRequestAuth: (then?: () => void) => void;
  onNotice: (notice: KioskNoticeSpec | null) => void;
}

export function KioskWatchStar({ film, watchlist, isAuthenticated, onRequestAuth, onNotice }: KioskWatchStarProps) {
  const inList = watchlist.ids.has(film.id);
  const busy = watchlist.busyId === film.id;

  const run = async () => {
    const outcome = await watchlist.setInList(film.id, watchTarget(watchlist.ids, film.id));
    if (outcome === 'error') onNotice({ title: WATCH_TEXTS.erreurBascule, primary: { label: 'Fermer', onPress: () => onNotice(null) } });
  };

  const press = (event: MouseEvent<HTMLButtonElement>) => {
    // La ligne est posée sur l'ardoise, à côté de la jaquette qui ouvre la fiche : l'appui s'arrête ici.
    event.stopPropagation();
    // Pendant l'appel, l'étoile pulse et l'appui suivant est ignoré (jamais d'attribut disabled : échec muet sur mobile).
    if (busy) return;
    if (!isAuthenticated) {
      onRequestAuth(run);
      return;
    }
    void run();
  };

  return (
    <div className={styles.kWatchRow}>
      <button
        type="button"
        className={`${styles.kWatch} ${inList ? styles.kWatchOn : ''}`}
        aria-label={watchLabel(inList)}
        aria-busy={busy}
        onClick={press}
      >
        <span className={styles.kWatchWord} aria-hidden="true">{WATCH_TEXTS.liste}</span>
        <svg className={styles.kStar} viewBox="0.4 0.4 23.2 21.9" aria-hidden="true">
          <path d={STAR} />
        </svg>
      </button>
    </div>
  );
}
