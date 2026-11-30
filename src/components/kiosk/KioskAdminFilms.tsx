import { useEffect, useLayoutEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import api, { extractTmdbPath, type ApiFilm, type TranscodeStatus } from '../../api';
import { useStore } from '../../store';
import type { AisleType } from '../../types';
import { KioskPoster } from './KioskBrowse';
import {
  ADMIN_FILMS_PAGE,
  ADMIN_FILMS_TEXTS,
  ADMIN_FILM_FILTERS,
  ADMIN_TEXTS,
  adminAisleOptions,
  adminFailure,
  applyFilmPatch,
  downloadLabel,
  effectiveStatus,
  filterAdminFilms,
  indexStatuses,
  preparationKind,
  preparationLabel,
  visibilityStep,
  withStatusVisibility,
  type AdminAisleFilter,
  type AdminFilmFilter,
  type PreparationKind,
} from './kiosk-admin-logic';
import { tabLabel } from './kiosk-logic';
import adminStyles from './KioskAdmin.module.css';
import styles from './KioskPanels.module.css';

// L'onglet « Films » de la page « Administration » (spec 2026-11-30-borne-commandes-reservations, § 7.2, point 3) :
// recherche par titre, filtre par rayon et par état, puis une fiche par film — rayon, « Nouveauté », « Visible »,
// téléchargement, état de préparation. Le relevé de préparation se relit toutes les 5 s tant que l'onglet est monté,
// comme sur la télé du canapé, une requête à la fois. Une action à la fois, jamais de bouton désactivé (échec muet sur mobile) : un appui
// pendant une action est ignoré et le bouton en cours le dit.

/** Le relevé de préparation : toutes les 5 s, comme la télé. */
const STATUS_POLL_MS = 5000;

const AISLE_OPTIONS = adminAisleOptions();

type Busy = 'aisle' | 'nouveaute' | 'visible' | 'download' | null;

/** Ce que dit la fiche après une action : vert (role="status") si elle a abouti, orange (role="alert") sinon. */
interface FicheMessage {
  text: string;
  ok: boolean;
}

/** L'affiche par notre proxy (/api/poster), jamais directement chez TMDB ; une vignette titrée sinon. */
const posterOf = (film: ApiFilm) => ({ title: film.title, poster_path: extractTmdbPath(film.poster_url) });

const isWarning = (status: TranscodeStatus | undefined) => {
  const kind = preparationKind(status);
  return kind === 'erreur' || kind === 'refusee';
};

export function KioskAdminFilms() {
  const fetchMe = useStore((state) => state.fetchMe);
  const [films, setFilms] = useState<ApiFilm[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [statuses, setStatuses] = useState<Map<number, TranscodeStatus>>(() => new Map());
  const [query, setQuery] = useState('');
  const [aisle, setAisle] = useState<AdminAisleFilter>('tous');
  const [filter, setFilter] = useState<AdminFilmFilter>('tous');
  const [limit, setLimit] = useState(ADMIN_FILMS_PAGE);
  const [openId, setOpenId] = useState<number | null>(null);
  const [busy, setBusy] = useState<Busy>(null);
  const busyRef = useRef(false);
  const [message, setMessage] = useState<FicheMessage | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const listScroll = useRef(0);
  const pollRef = useRef<() => void>(() => {});
  // Premier appui sur « Visible » pour un film pas prêt : le second envoie.
  const [armedVisible, setArmedVisible] = useState(false);
  // Change à chaque visibilité modifiée ici : un relevé parti avant ne doit pas la défaire.
  const visibilityEpoch = useRef(0);

  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  // Le catalogue entier, visibles et invisibles (`/api/films?all=true`), lu une fois à l'ouverture de l'onglet.
  useEffect(() => {
    let active = true;
    api.admin.getAllFilms().then(
      (list) => {
        if (active) setFilms(list);
      },
      (error) => {
        if (!active) return;
        setFailed(true);
        if (adminFailure(error).recheck) void fetchMe();
      },
    );
    return () => {
      active = false;
    };
  }, [fetchMe]);

  // Le relevé de préparation pendant que l'onglet est monté : une requête à la fois, la suivante 5 s après la réponse
  // (jamais de chevauchement sur un réseau lent) ; une réponse arrivée après le démontage est ignorée. Un relevé en échec
  // garde le précédent ; droits perdus → le compte se relit et la page se ferme.
  useEffect(() => {
    let active = true;
    let inFlight = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const poll = () => {
      if (!active || inFlight) return;
      clearTimeout(timer);
      inFlight = true;
      const epoch = visibilityEpoch.current;
      api.admin.getTranscodeStatus()
        .then(
          (list) => {
            if (!active) return;
            // Une visibilité changée ici pendant la requête : ce relevé la précède, le suivant la verra.
            if (epoch === visibilityEpoch.current) setStatuses(indexStatuses(list));
          },
          (error) => {
            if (!active) return;
            if (adminFailure(error).recheck) void fetchMe();
          },
        )
        .finally(() => {
          inFlight = false;
          if (!active) return;
          timer = setTimeout(poll, STATUS_POLL_MS);
        });
    };
    pollRef.current = poll;
    poll();
    return () => {
      active = false;
      clearTimeout(timer);
      pollRef.current = () => {};
    };
  }, [fetchMe]);

  // La visibilité du relevé l'emporte : un film rendu visible par la fin de sa préparation ne reste pas « Invisible ».
  const merged = useMemo(() => withStatusVisibility(films ?? [], statuses), [films, statuses]);
  const shown = useMemo(() => filterAdminFilms(merged, statuses, { query, aisle, filter }), [merged, statuses, query, aisle, filter]);
  const film = openId === null ? undefined : merged.find((f) => f.id === openId);

  // La liste et la fiche partagent le même défilement : la fiche s'ouvre en haut, la liste revient où on l'a laissée.
  const pane = () => rootRef.current?.parentElement ?? null;
  useLayoutEffect(() => {
    const el = rootRef.current?.parentElement;
    if (el) el.scrollTop = openId === null ? listScroll.current : 0;
  }, [openId]);

  const openFiche = (id: number) => {
    listScroll.current = pane()?.scrollTop ?? 0;
    setMessage(null);
    setArmedVisible(false);
    setOpenId(id);
  };
  const closeFiche = () => {
    if (busyRef.current) return;
    setMessage(null);
    setArmedVisible(false);
    setOpenId(null);
  };

  // Un nouveau critère repart de la première page.
  const changeQuery = (value: string) => {
    setQuery(value);
    setLimit(ADMIN_FILMS_PAGE);
  };
  const changeAisle = (value: AdminAisleFilter) => {
    setAisle(value);
    setLimit(ADMIN_FILMS_PAGE);
  };
  const changeFilter = (value: AdminFilmFilter) => {
    setFilter(value);
    setLimit(ADMIN_FILMS_PAGE);
  };

  // « Entrée » range seulement le clavier virtuel.
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    (event.currentTarget.querySelector('input') as HTMLInputElement | null)?.blur();
  };

  /** Une action à la fois ; sa réussite s'applique à la ligne sur place. */
  const run = async (target: ApiFilm, kind: Exclude<Busy, null>, action: () => Promise<Partial<ApiFilm>>, okText: string | null) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(kind);
    setMessage(null);
    setArmedVisible(false);
    try {
      const patch = await action();
      if (alive.current) {
        setFilms((list) => list && applyFilmPatch(list, target.id, patch));
        if (okText) setMessage({ text: okText, ok: true });
      }
    } catch (error) {
      const failure = adminFailure(error);
      // Droits perdus : le compte se relit ; sans `is_admin`, la borne ferme la page.
      if (failure.recheck) void fetchMe();
      if (alive.current) setMessage({ text: failure.text, ok: false });
    } finally {
      busyRef.current = false;
      if (alive.current) setBusy(null);
    }
  };

  const changeFilmAisle = (target: ApiFilm, value: string) =>
    void run(target, 'aisle', async () => {
      await api.admin.setFilmAisle(target.id, { aisle: value });
      return { aisle: value };
    }, null);

  const toggleNouveaute = (target: ApiFilm) =>
    void run(target, 'nouveaute', async () => {
      await api.admin.setFilmAisle(target.id, { is_nouveaute: !target.is_nouveaute });
      return { is_nouveaute: !target.is_nouveaute };
    }, null);

  // Rendre visible un film prêt prévient ses demandeurs (côté serveur, une seule fois). Un film pas prêt : le premier
  // appui avertit (il ne pourra pas être loué), le second envoie ; ses demandeurs seront prévenus à la fin de sa
  // préparation. Rendre invisible reste immédiat.
  const toggleVisible = (target: ApiFilm, kind: PreparationKind) => {
    if (busyRef.current) return;
    if (visibilityStep(kind, target.is_available, armedVisible) === 'confirm') {
      setArmedVisible(true);
      setMessage({ text: ADMIN_FILMS_TEXTS.pasPret, ok: false });
      return;
    }
    const visible = !target.is_available;
    void run(target, 'visible', async () => {
      await api.admin.setFilmAvailability(target.id, visible);
      if (alive.current) {
        // Le relevé en main suit aussi, et un relevé parti avant ne défait pas ce changement.
        visibilityEpoch.current += 1;
        setStatuses((map) => {
          const s = map.get(target.id);
          if (!s) return map;
          const next = new Map(map);
          next.set(target.id, { ...s, is_available: visible });
          return next;
        });
      }
      return { is_available: visible };
    }, null);
  };

  const download = (target: ApiFilm) =>
    void run(target, 'download', async () => {
      const { film: updated } = await api.admin.downloadFilm(target.id);
      // Le relevé suivant dira où en est le film : on n'attend pas les 5 s (sauf relevé déjà en cours).
      pollRef.current();
      return { radarr_id: updated?.radarr_id ?? target.radarr_id ?? null };
    }, ADMIN_FILMS_TEXTS.telechargementLance);

  if (failed && films === null) return <p className={styles.kSearchHint} role="alert">{ADMIN_FILMS_TEXTS.filmsErreur}</p>;
  if (films === null) return <p className={styles.kSearchHint}>{ADMIN_TEXTS.chargement}</p>;

  if (film) {
    const status = effectiveStatus(film, statuses.get(film.id));
    const kind = preparationKind(status);
    // Ni pendant la préparation ni une fois prêt : relancer ferait repartir une recherche Radarr.
    const label = downloadLabel(kind);
    const busyLabel = label === ADMIN_FILMS_TEXTS.telecharger ? ADMIN_FILMS_TEXTS.telechargerEnCours : ADMIN_FILMS_TEXTS.relancerEnCours;
    return (
      <div ref={rootRef} className={adminStyles.kAdminFiche}>
        <button type="button" className={`${styles.kNoticeBtn} ${adminStyles.kAdminBtn} ${adminStyles.kAdminBack}`} onClick={closeFiche}>
          {ADMIN_FILMS_TEXTS.retour}
        </button>
        <div className={`${styles.kSearchRow} ${styles.kAccountRow}`}>
          <KioskPoster film={posterOf(film)} size="w185" className={styles.kSearchPoster} eager />
          <span className={styles.kSearchText}>
            <span className={styles.kSearchTitle}>{film.title}</span>
            <span className={styles.kSearchMeta}>{film.release_year ?? '—'}</span>
            <span className={`${styles.kSearchMeta} ${isWarning(status) ? adminStyles.kAdminWarn : ''}`}>
              {ADMIN_FILMS_TEXTS.preparation} : {preparationLabel(status)}
            </span>
          </span>
        </div>

        <label className={styles.kField}>
          <span className={styles.kFieldLabel}>{ADMIN_FILMS_TEXTS.rayon}</span>
          <select
            className={`${styles.kInput} ${adminStyles.kAdminSelect}`}
            value={film.aisle ?? ''}
            aria-busy={busy === 'aisle'}
            onChange={(e) => {
              if (AISLE_OPTIONS.some((o) => o.id === e.target.value)) changeFilmAisle(film, e.target.value);
            }}
          >
            {/* Sans rayon, ou un rayon hors des 12 : un tiret, pour que la liste montre la valeur réelle. */}
            {!AISLE_OPTIONS.some((o) => o.id === film.aisle) && <option value={film.aisle ?? ''}>—</option>}
            {AISLE_OPTIONS.map(({ id, label: name }) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </select>
        </label>

        <button
          type="button"
          role="switch"
          aria-checked={film.is_nouveaute}
          aria-busy={busy === 'nouveaute'}
          className={`${styles.kNoticeBtn} ${adminStyles.kAdminSwitch}`}
          onClick={() => toggleNouveaute(film)}
        >
          <span>{ADMIN_FILMS_TEXTS.nouveaute}</span>
          <span className={adminStyles.kAdminSwitchTrack} aria-hidden="true" />
        </button>
        <button
          type="button"
          role="switch"
          aria-checked={film.is_available}
          aria-busy={busy === 'visible'}
          className={`${styles.kNoticeBtn} ${adminStyles.kAdminSwitch}`}
          onClick={() => toggleVisible(film, kind)}
        >
          <span>{ADMIN_FILMS_TEXTS.visible}</span>
          <span className={adminStyles.kAdminSwitchTrack} aria-hidden="true" />
        </button>

        {label && (
          <button
            type="button"
            className={`${styles.kNoticeBtn} ${styles.kNoticeBtnPrimary} ${adminStyles.kAdminBtn}`}
            aria-busy={busy === 'download'}
            onClick={() => download(film)}
          >
            {busy === 'download' ? busyLabel : label}
          </button>
        )}

        {message && (
          <p className={`${adminStyles.kAdminMsg} ${message.ok ? '' : adminStyles.kAdminMsgErr}`} role={message.ok ? 'status' : 'alert'}>
            {message.text}
          </p>
        )}
      </div>
    );
  }

  return (
    <div ref={rootRef}>
      <form noValidate onSubmit={submit}>
        <label className={styles.kField}>
          <span className={styles.kFieldLabel}>{ADMIN_FILMS_TEXTS.recherche}</span>
          <input
            className={styles.kInput}
            type="search"
            enterKeyHint="search"
            value={query}
            onChange={(e) => changeQuery(e.target.value)}
            autoComplete="off"
            autoCorrect="off"
            spellCheck={false}
          />
        </label>
      </form>
      <label className={styles.kField}>
        <span className={styles.kFieldLabel}>{ADMIN_FILMS_TEXTS.rayon}</span>
        <select
          className={`${styles.kInput} ${adminStyles.kAdminSelect}`}
          value={aisle}
          onChange={(e) => changeAisle(e.target.value as AdminAisleFilter)}
        >
          <option value="tous">{ADMIN_FILMS_TEXTS.tousLesRayons}</option>
          {AISLE_OPTIONS.map(({ id, label }) => (
            <option key={id} value={id}>
              {label}
            </option>
          ))}
        </select>
      </label>
      <div className={adminStyles.kAdminFilters} role="group" aria-label={ADMIN_FILMS_TEXTS.filtres}>
        {ADMIN_FILM_FILTERS.map(({ id, label }) => (
          <button
            key={id}
            type="button"
            aria-pressed={id === filter}
            className={`${adminStyles.kAdminChip} ${id === filter ? adminStyles.kAdminChipOn : ''}`}
            onClick={() => changeFilter(id)}
          >
            {label}
          </button>
        ))}
      </div>

      <div role="list" className={adminStyles.kAdminList}>
        {films.length === 0 && <p className={styles.kSearchHint}>{ADMIN_FILMS_TEXTS.filmsVide}</p>}
        {films.length > 0 && shown.length === 0 && <p className={styles.kSearchHint}>{ADMIN_FILMS_TEXTS.aucun}</p>}
        {shown.slice(0, limit).map((f) => {
          const status = effectiveStatus(f, statuses.get(f.id));
          return (
            <button key={f.id} type="button" role="listitem" className={styles.kSearchRow} onClick={() => openFiche(f.id)}>
              <KioskPoster film={posterOf(f)} size="w185" className={styles.kSearchPoster} />
              <span className={styles.kSearchText}>
                <span className={styles.kSearchTitle}>{f.title}</span>
                <span className={styles.kSearchMeta}>
                  {f.release_year ?? '—'} · {tabLabel(f.aisle as AisleType | null)}
                  {f.is_nouveaute ? ` · ${ADMIN_FILMS_TEXTS.nouveaute}` : ''}
                </span>
                <span className={`${styles.kSearchMeta} ${isWarning(status) ? adminStyles.kAdminWarn : ''}`}>
                  {preparationLabel(status)}
                  {f.is_available ? '' : ` · ${ADMIN_FILMS_TEXTS.invisible}`}
                </span>
              </span>
            </button>
          );
        })}
      </div>
      {shown.length > limit && (
        <button
          type="button"
          className={`${styles.kNoticeBtn} ${adminStyles.kAdminBtn} ${adminStyles.kAdminMore}`}
          onClick={() => setLimit((n) => n + ADMIN_FILMS_PAGE)}
        >
          {ADMIN_FILMS_TEXTS.plus}
        </button>
      )}
    </div>
  );
}
