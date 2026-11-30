import { useEffect, useState } from 'react';
import { extractTmdbPath, watchlist as watchApi, type WatchItem } from '../../api';
import { KioskPoster } from './KioskBrowse';
import type { KioskNoticeSpec } from './KioskNotice';
import { WATCH_TEXTS, watchRow } from './kiosk-watchlist-logic';
import type { Watchlist } from './useWatchlist';
import watchStyles from './KioskWatchlist.module.css';
import styles from './KioskPanels.module.css';

// La section « À voir plus tard » de « Mon compte » (spec 2026-11-30, § 6), après « Mes commandes ». Les films arrivent
// du serveur, le plus récemment rangé d'abord ; les jaquettes passent par notre proxy /api/poster, jamais par l'URL TMDB.

interface Props {
  watchlist: Watchlist;
  /** Ferme « Mon compte » puis ouvre la fiche de ce film (`films.id`) : le même rappel que « Mes commandes ». */
  onOpenFilm: (filmId: number) => void;
  onNotice: (notice: KioskNoticeSpec | null) => void;
}

export function KioskWatchlistSection({ watchlist, onOpenFilm, onNotice }: Props) {
  // null = pas encore là ; une lecture en échec le dit, elle ne passe pas pour « vide ».
  const [items, setItems] = useState<WatchItem[] | null>(null);
  const [failed, setFailed] = useState(false);
  const { refresh } = watchlist;

  useEffect(() => {
    // Ouvrir « Mon compte » relit aussi la liste de l'ardoise : une première lecture en échec est reprise.
    void refresh();
    let alive = true;
    watchApi.list().then(
      (list) => {
        if (!alive) return;
        setItems(list);
        setFailed(false);
      },
      () => {
        if (alive) setFailed(true);
      },
    );
    return () => {
      alive = false;
    };
  }, [refresh]);

  const remove = async (filmId: number) => {
    if (watchlist.busyId === filmId) return; // jamais d'attribut disabled : l'appui est ignoré pendant l'appel
    let outcome = await watchlist.toggle(filmId);
    // L'ardoise ne connaissait pas encore ce film (sa lecture a échoué) : la bascule l'a « rangé », on la refait.
    if (outcome === 'added') outcome = await watchlist.toggle(filmId);
    if (outcome === 'removed') setItems((prev) => (prev ? prev.filter((i) => i.filmId !== filmId) : prev));
    else if (outcome === 'error') onNotice({ title: WATCH_TEXTS.erreurBascule, primary: { label: 'Fermer', onPress: () => onNotice(null) } });
  };

  return (
    <>
      <h3 className={styles.kAccountSection}>{WATCH_TEXTS.titre}</h3>
      {failed && <p className={styles.kSearchHint} role="alert">{WATCH_TEXTS.erreurListe}</p>}
      {!failed && items !== null && items.length === 0 && <p className={styles.kSearchHint}>{WATCH_TEXTS.vide}</p>}
      <div role="list">
        {(items ?? []).map((item) => {
          const row = watchRow(item);
          const body = (
            <>
              <KioskPoster film={{ poster_path: extractTmdbPath(item.posterUrl), title: item.title }} size="w185" className={styles.kSearchPoster} />
              <span className={styles.kSearchText}>
                <span className={styles.kSearchTitle}>{item.title}</span>
                {item.releaseYear !== null && <span className={styles.kSearchMeta}>{item.releaseYear}</span>}
                {row.tag && <span className={watchStyles.kWatchTag}>{row.tag}</span>}
              </span>
            </>
          );
          return (
            <div key={item.filmId} role="listitem" className={`${styles.kSearchRow} ${styles.kAccountRow}`}>
              {row.opens ? (
                <button type="button" className={watchStyles.kWatchOpen} onClick={() => onOpenFilm(item.filmId)}>
                  {body}
                </button>
              ) : (
                <div className={`${watchStyles.kWatchOpen} ${watchStyles.kWatchGone}`}>{body}</div>
              )}
              <button
                type="button"
                className={`${styles.kNoticeBtn} ${watchStyles.kWatchRemove}`}
                aria-busy={watchlist.busyId === item.filmId}
                onClick={() => void remove(item.filmId)}
              >
                {WATCH_TEXTS.retirer}
              </button>
            </div>
          );
        })}
      </div>
    </>
  );
}
