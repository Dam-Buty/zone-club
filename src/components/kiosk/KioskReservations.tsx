import { useEffect, useRef, useState } from 'react';
import { extractTmdbPath, reservations, type ReservationItem } from '../../api';
import { KioskPoster } from './KioskBrowse';
import type { KioskNoticeSpec } from './KioskNotice';
import { RESERVATION_TEXTS, reservationCall, reservationRow } from './kiosk-reservation-logic';
import resa from './KioskReservations.module.css';
import styles from './KioskPanels.module.css';

// La section « Mes réservations » de « Mon compte » (spec 2026-11-30, § 8), entre « Mes commandes » et « À voir plus
// tard ». Les réservations arrivent du serveur ; les jaquettes passent par notre proxy /api/poster, jamais par l'URL TMDB.

interface Props {
  /** Ferme « Mon compte » puis ouvre la fiche de ce film (`films.id`) : le même rappel que « Mes commandes ». */
  onOpenFilm: (filmId: number) => void;
  /** La confirmation de l'annulation : le même message de la borne que celui de la fiche. */
  onNotice: (notice: KioskNoticeSpec | null) => void;
}

export function KioskReservations({ onOpenFilm, onNotice }: Props) {
  // null = pas encore là ; une lecture en échec le dit, elle ne passe pas pour « vide ».
  const [items, setItems] = useState<ReservationItem[] | null>(null);
  const [failed, setFailed] = useState(false);
  // Les films dont l'annulation est en route : chaque ligne reste estompée jusqu'à sa propre réponse.
  const [busyIds, setBusyIds] = useState<ReadonlySet<number>>(() => new Set());
  const alive = useRef(true);
  // Un verrou par film : un second appui pendant l'appel est ignoré, aucun bouton grisé.
  const locks = useRef(new Map<number, { busy: boolean }>());

  useEffect(() => {
    // Une seule lecture à l'ouverture de « Mon compte » (la section est remontée par compte).
    alive.current = true;
    reservations
      .list()
      .then((list) => {
        if (!alive.current) return;
        setItems(list);
        setFailed(false);
      })
      .catch(() => {
        if (alive.current) setFailed(true);
      });
    return () => {
      alive.current = false;
    };
  }, []);

  const cancel = async (filmId: number) => {
    let lock = locks.current.get(filmId);
    if (!lock) locks.current.set(filmId, (lock = { busy: false }));
    if (lock.busy) return;
    setBusyIds((prev) => new Set(prev).add(filmId));
    const result = await reservationCall(() => reservations.cancel(filmId), lock);
    if (!alive.current) return;
    setBusyIds((prev) => {
      const next = new Set(prev);
      next.delete(filmId);
      return next;
    });
    if (result.status === 'ok') setItems((prev) => (prev ? prev.filter((i) => i.filmId !== filmId) : prev));
    else if (result.status === 'error') onNotice({ title: RESERVATION_TEXTS.compteTitre, body: result.message, primary: { label: 'Fermer', onPress: () => onNotice(null) } });
  };

  // Annuler fait perdre sa place dans la file : la borne le confirme d'abord, comme sur la fiche.
  const askCancel = (filmId: number) => {
    if (busyIds.has(filmId)) return;
    onNotice({
      title: RESERVATION_TEXTS.annulerTitre,
      body: RESERVATION_TEXTS.annulerTexte,
      primary: {
        label: RESERVATION_TEXTS.annulerOui,
        onPress: () => {
          onNotice(null);
          void cancel(filmId);
        },
      },
      secondary: { label: RESERVATION_TEXTS.annulerNon, onPress: () => onNotice(null) },
    });
  };

  return (
    <>
      <h3 className={styles.kAccountSection}>{RESERVATION_TEXTS.compteTitre}</h3>
      {failed && <p className={styles.kSearchHint} role="alert">{RESERVATION_TEXTS.erreurAction}</p>}
      {!failed && items !== null && items.length === 0 && <p className={styles.kSearchHint}>{RESERVATION_TEXTS.compteVide}</p>}
      <div role="list">
        {(items ?? []).map((item) => {
          const row = reservationRow(item);
          return (
            <div key={item.filmId} role="listitem" className={`${styles.kSearchRow} ${styles.kAccountRow}`}>
              <button type="button" className={resa.kResaOpen} onClick={() => onOpenFilm(item.filmId)}>
                <KioskPoster film={{ poster_path: extractTmdbPath(item.posterUrl), title: item.title }} size="w185" className={styles.kSearchPoster} />
                <span className={styles.kSearchText}>
                  <span className={styles.kSearchTitle}>{item.title}</span>
                  <span className={row.held ? resa.kResaHeld : styles.kSearchMeta}>{row.text}</span>
                </span>
              </button>
              <button
                type="button"
                className={`${styles.kNoticeBtn} ${resa.kResaCancel}`}
                aria-busy={busyIds.has(item.filmId)}
                onClick={() => askCancel(item.filmId)}
              >
                {RESERVATION_TEXTS.compteAnnuler}
              </button>
            </div>
          );
        })}
      </div>
    </>
  );
}
