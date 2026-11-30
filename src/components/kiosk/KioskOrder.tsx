import { useEffect, useId, useMemo, useRef, useState, type FormEvent } from 'react';
import api from '../../api';
import { useStore } from '../../store';
import { tmdb, type TMDBSearchResult } from '../../services/tmdb';
import type { Film } from '../../types';
import { ADMIN_ADD_TEXTS, ADMIN_TEXTS, acceptOutcome, addFilmFailure, adminAddRowKind, adminFailure } from './kiosk-admin-logic';
import { KioskPoster } from './KioskBrowse';
import type { KioskNoticeSpec } from './KioskNotice';
import { releaseYear } from './kiosk-logic';
import {
  ORDER_MAX_RESULTS,
  ORDER_SEARCH_DEBOUNCE_MS,
  ORDER_TEXTS,
  orderFailure,
  orderRowAction,
  orderRowState,
  orderText,
  type OrderRowAction,
  type OrderRowState,
} from './kiosk-orders-logic';
import styles from './KioskPanels.module.css';
import orderStyles from './KioskOrder.module.css';
import adminStyles from './KioskAdmin.module.css';

// « Commander un film » (spec 2026-11-30-borne-commandes-reservations, § 5) : ouvert depuis la recherche du catalogue
// avec le texte déjà tapé. Recherche TMDB comme le Minitel (attente après la frappe, six résultats au plus), état de
// chaque résultat par le suivi du serveur, commande confirmée dans un message de la borne. La recherche se fait sans
// compte ; commander demande la connexion habituelle de la borne, puis reprend la confirmation.

type SearchStatus = 'idle' | 'pending' | 'ok' | 'empty' | 'error';

interface KioskOrderProps {
  /**
   * `order` : commander un film absent (visiteur). `admin` : l'onglet « Ajouter » de l'administration — la même recherche,
   * sans connexion ni confirmation ; un film absent s'ajoute au catalogue et son téléchargement part (`Ajouter et
   * télécharger`), un film présent dit `Déjà au catalogue`. Seuls `films` et `mode` servent alors.
   */
  mode?: 'order' | 'admin';
  /** Tout le catalogue, sans doublon : sans suivi du serveur, il dit au moins si un film y est déjà. */
  films?: Film[];
  /** Le texte tapé dans la recherche du catalogue. */
  initialQuery?: string;
  /** Chaque frappe, pour que le retour à la recherche garde le texte. */
  onQueryChange?: (query: string) => void;
  onBack?: () => void;
  onNotice?: (notice: KioskNoticeSpec | null) => void;
  /** Ouvre la connexion de la borne, puis appelle `then` une fois le visiteur connecté. */
  onRequestAuth?: (then: () => void) => void;
  /** La fiche d'un film du catalogue (`films.id`). */
  onOpenFilm?: (filmId: number) => void;
}

/** Ce que dit une ligne après « Ajouter et télécharger » ou une relance (mode admin). */
interface AddMessage {
  text: string;
  ok: boolean;
  retryFilmId: number | null;
}

const NO_FILMS: Film[] = [];
const noop = () => {};

const BUTTON_LABEL: Record<Exclude<OrderRowAction, 'commande'>, string> = {
  voir: ORDER_TEXTS.voir,
  rejoindre: ORDER_TEXTS.rejoindre,
  commander: ORDER_TEXTS.commander,
};

export function KioskOrder({
  mode = 'order',
  films = NO_FILMS,
  initialQuery = '',
  onQueryChange = noop,
  onBack = noop,
  onNotice = noop,
  onRequestAuth = noop,
  onOpenFilm = noop,
}: KioskOrderProps) {
  const admin = mode === 'admin';
  const fetchMe = useStore((state) => state.fetchMe);
  const fieldId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const isAuthenticated = useStore((state) => state.isAuthenticated);
  const [query, setQuery] = useState(initialQuery);
  const typed = query.trim();
  // `q` : le texte que la réponse concerne (celui du message « Aucun film trouvé »).
  const [search, setSearch] = useState<{ status: SearchStatus; q: string; results: TMDBSearchResult[] }>({ status: 'idle', q: '', results: [] });
  const [lookups, setLookups] = useState<Record<number, OrderRowState>>({});
  // Commandés (ou rejoints) depuis cet écran : la ligne le dit sans attendre un nouveau suivi.
  const [ordered, setOrdered] = useState<ReadonlySet<number>>(() => new Set());
  // Une commande à la fois : tant qu'elle n'a pas répondu, les appuis sont ignorés (jamais d'attribut disabled).
  const sendingRef = useRef<number | null>(null);
  const [sendingId, setSendingId] = useState<number | null>(null);
  // Mode admin : les films entrés au catalogue depuis cet écran, le message de chaque ligne, l'ajout en cours.
  const [addedHere, setAddedHere] = useState<ReadonlySet<number>>(() => new Set());
  const [addMessages, setAddMessages] = useState<Record<number, AddMessage>>({});
  const busyRef = useRef(false);
  const [busyAdd, setBusyAdd] = useState<{ id: number; kind: 'add' | 'retry' } | null>(null);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  useEffect(() => {
    // Dans l'administration, le clavier ne s'ouvre pas tout seul en changeant d'onglet.
    if (!admin) inputRef.current?.focus();
  }, [admin]);

  // Recherche TMDB, ORDER_SEARCH_DEBOUNCE_MS après la dernière frappe ; une réponse dépassée par une frappe est ignorée.
  useEffect(() => {
    if (typed === '') {
      setSearch({ status: 'idle', q: '', results: [] });
      return;
    }
    setSearch((current) => ({ ...current, status: 'pending' }));
    let cancelled = false;
    const id = window.setTimeout(() => {
      tmdb.search(typed).then(
        (response) => {
          if (cancelled) return;
          const results = response.results.slice(0, ORDER_MAX_RESULTS);
          setSearch({ status: results.length === 0 ? 'empty' : 'ok', q: typed, results });
        },
        () => {
          if (!cancelled) setSearch({ status: 'error', q: typed, results: [] });
        },
      );
    }, ORDER_SEARCH_DEBOUNCE_MS);
    return () => {
      cancelled = true;
      window.clearTimeout(id);
    };
  }, [typed]);

  // Le suivi du serveur pour les résultats affichés (il exige une session) : relu à chaque nouvelle liste et à la
  // connexion. En échec, les lignes s'en tiennent au catalogue de la borne.
  const idsKey = search.results.map((r) => r.id).join(',');
  useEffect(() => {
    if (!isAuthenticated) {
      setLookups({});
      return;
    }
    if (idsKey === '') return;
    let cancelled = false;
    api.filmRequests.lookup(idsKey.split(',').map(Number)).then(
      (found) => {
        if (!cancelled) setLookups((current) => ({ ...current, ...found }));
      },
      () => {},
    );
    return () => {
      cancelled = true;
    };
  }, [isAuthenticated, idsKey]);

  const localByTmdb = useMemo(() => {
    const map = new Map<number, { filmId: number; available: boolean }>();
    for (const f of films) if (f.tmdb_id) map.set(f.tmdb_id, { filmId: f.id, available: f.is_available !== false });
    return map;
  }, [films]);

  const close = () => onNotice(null);
  const markOrdered = (tmdbId: number) => setOrdered((current) => new Set(current).add(tmdbId));

  const send = async (r: TMDBSearchResult) => {
    if (sendingRef.current !== null) return;
    sendingRef.current = r.id;
    setSendingId(r.id);
    onNotice(null);
    try {
      await api.filmRequests.order({
        tmdb_id: r.id,
        title: r.title,
        poster_url: r.poster_path ? tmdb.posterUrl(r.poster_path, 'w342') : null,
      });
      markOrdered(r.id);
      onNotice({ title: ORDER_TEXTS.okTitre, body: orderText('okTexte', { titre: r.title }), primary: { label: 'Fermer', onPress: close } });
    } catch (error) {
      const failure = orderFailure(error);
      // Arrivé entre-temps : sa fiche s'ouvre.
      if (failure.kind === 'open-film') onOpenFilm(failure.filmId);
      // Déjà demandé par ce compte : la ligne le dit, rien d'autre.
      else if (failure.kind === 'mine') markOrdered(r.id);
      // Session perdue : la connexion, puis la confirmation à nouveau.
      else if (failure.kind === 'auth') onRequestAuth(() => askConfirm(r));
      else onNotice({ title: failure.kind === 'limit' ? ORDER_TEXTS.limite : ORDER_TEXTS.echec, primary: { label: 'Fermer', onPress: close } });
    } finally {
      sendingRef.current = null;
      setSendingId(null);
    }
  };

  const askConfirm = (r: TMDBSearchResult) =>
    onNotice({
      title: orderText('confirmerTitre', { titre: r.title }),
      body: ORDER_TEXTS.confirmerTexte,
      primary: { label: ORDER_TEXTS.commander, onPress: () => void send(r) },
      secondary: { label: 'Annuler', onPress: close },
    });

  /** Une action à la fois : un appui pendant qu'une autre tourne est ignoré, et le bouton en cours le dit. */
  const runAdd = async (id: number, kind: 'add' | 'retry', action: () => Promise<AddMessage | null>) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusyAdd({ id, kind });
    try {
      const message = await action();
      if (message && alive.current) setAddMessages((m) => ({ ...m, [id]: message }));
    } finally {
      busyRef.current = false;
      if (alive.current) setBusyAdd(null);
    }
  };

  // Le film entre au catalogue, puis son téléchargement part ; mêmes messages que « Accepter » (onglet Demandes). Le film
  // vient d'être créé (la route refuse un film déjà au catalogue) : rien ne le préparait, un succès est donc toujours
  // un téléchargement lancé.
  const addAndDownload = (r: TMDBSearchResult) =>
    void runAdd(r.id, 'add', async () => {
      let filmId: number;
      try {
        filmId = (await api.admin.addFilm(r.id)).film.id;
      } catch (error) {
        const failure = addFilmFailure(error);
        if (failure.kind === 'deja') {
          if (alive.current) setAddedHere((current) => new Set(current).add(r.id));
          return null;
        }
        if (failure.recheck) void fetchMe();
        return { text: failure.text, ok: false, retryFilmId: null };
      }
      if (alive.current) setAddedHere((current) => new Set(current).add(r.id));
      try {
        await api.admin.downloadFilm(filmId);
        return acceptOutcome({ filmId, downloadError: null, downloadStarted: true });
      } catch (error) {
        const failure = adminFailure(error);
        if (failure.recheck) void fetchMe();
        return acceptOutcome({ filmId, downloadError: failure.text, downloadStarted: false });
      }
    });

  const retryDownload = (id: number, filmId: number) =>
    void runAdd(id, 'retry', async () => {
      try {
        await api.admin.downloadFilm(filmId);
        return acceptOutcome({ filmId, downloadError: null, downloadStarted: true });
      } catch (error) {
        const failure = adminFailure(error);
        if (failure.recheck) void fetchMe();
        return acceptOutcome({ filmId, downloadError: failure.text, downloadStarted: false });
      }
    });

  const press = (r: TMDBSearchResult, action: OrderRowAction, state: OrderRowState) => {
    if (sendingRef.current !== null) return;
    if (action === 'commande') return;
    if (action === 'voir') {
      if (state.filmId !== null) onOpenFilm(state.filmId);
      return;
    }
    // L'état est relu au moment de l'appui : une connexion faite entre-temps compte.
    if (!useStore.getState().isAuthenticated) {
      onRequestAuth(() => askConfirm(r));
      return;
    }
    askConfirm(r);
  };

  // « Entrée » ne recharge pas la page : elle range seulement le clavier virtuel.
  const submit = (event: FormEvent) => {
    event.preventDefault();
    inputRef.current?.blur();
  };

  const renderAdminRow = (r: TMDBSearchResult) => {
    const state = orderRowState(lookups[r.id], localByTmdb.get(r.id) ?? null, false);
    const kind = adminAddRowKind(state.filmId, addedHere.has(r.id));
    const message = addMessages[r.id];
    const busyHere = busyAdd?.id === r.id ? busyAdd.kind : null;
    return (
      <div key={r.id} role="listitem" className={styles.kSearchRow}>
        <KioskPoster film={{ poster_path: r.poster_path, title: r.title }} size="w185" className={styles.kSearchPoster} />
        <span className={styles.kSearchText}>
          <span className={styles.kSearchTitle}>{r.title}</span>
          <span className={styles.kSearchMeta}>{releaseYear(r)}</span>
          {message && (
            <span className={`${adminStyles.kAdminMsg} ${message.ok ? '' : adminStyles.kAdminMsgErr}`} role={message.ok ? 'status' : 'alert'}>
              {message.text}
            </span>
          )}
        </span>
        {kind === 'deja' ? (
          <span className={styles.kSearchMeta}>{ADMIN_ADD_TEXTS.deja}</span>
        ) : (
          <button
            type="button"
            className={`${styles.kNoticeBtn} ${styles.kNoticeBtnPrimary} ${orderStyles.kOrderBtn}`}
            aria-busy={busyHere === 'add'}
            onClick={() => addAndDownload(r)}
          >
            {busyHere === 'add' ? ADMIN_ADD_TEXTS.ajouterEnCours : ADMIN_ADD_TEXTS.ajouter}
          </button>
        )}
        {message?.retryFilmId != null && (
          <button
            type="button"
            className={`${styles.kNoticeBtn} ${orderStyles.kOrderBtn}`}
            aria-busy={busyHere === 'retry'}
            onClick={() => retryDownload(r.id, message.retryFilmId as number)}
          >
            {busyHere === 'retry' ? ADMIN_TEXTS.relancerEnCours : ADMIN_TEXTS.relancer}
          </button>
        )}
      </div>
    );
  };

  return (
    <div className={admin ? undefined : styles.kSearchPane}>
      {!admin && (
        <>
          <button type="button" className={styles.kAuthBack} onClick={onBack}>
            Retour
          </button>
          <h2 className={styles.kRentalsTitle}>{ORDER_TEXTS.titre}</h2>
        </>
      )}

      <form noValidate onSubmit={submit}>
        <label className={styles.kField} htmlFor={fieldId}>
          <span className={styles.kFieldLabel}>Titre du film</span>
          <input
            ref={inputRef}
            id={fieldId}
            className={styles.kInput}
            type="search"
            enterKeyHint="search"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              onQueryChange(e.target.value);
            }}
            autoComplete="off"
            autoCorrect="off"
            spellCheck={false}
          />
        </label>
      </form>

      <div className={styles.kSearchResults} aria-live="polite">
        {search.status === 'idle' && <p className={styles.kSearchHint}>{ORDER_TEXTS.aide}</p>}
        {search.status === 'pending' && <p className={styles.kSearchHint}>{ORDER_TEXTS.recherche}</p>}
        {search.status === 'empty' && <p className={styles.kSearchHint}>{orderText('aucun', { q: search.q })}</p>}
        {search.status === 'error' && <p className={styles.kSearchHint}>{ORDER_TEXTS.erreur}</p>}
        <div role="list">
          {search.results.map((r) => {
            if (admin) return renderAdminRow(r);
            const state = orderRowState(lookups[r.id], localByTmdb.get(r.id) ?? null, ordered.has(r.id));
            const action = orderRowAction(state);
            const sending = sendingId === r.id;
            return (
              <div key={r.id} role="listitem" className={styles.kSearchRow}>
                <KioskPoster film={{ poster_path: r.poster_path, title: r.title }} size="w185" className={styles.kSearchPoster} />
                <span className={styles.kSearchText}>
                  <span className={styles.kSearchTitle}>{r.title}</span>
                  <span className={styles.kSearchMeta}>{releaseYear(r)}</span>
                </span>
                {action === 'commande' ? (
                  <span className={orderStyles.kOrderDone}>{ORDER_TEXTS.commande}</span>
                ) : (
                  <button
                    type="button"
                    className={`${styles.kNoticeBtn} ${action === 'commander' ? styles.kNoticeBtnPrimary : ''} ${orderStyles.kOrderBtn}`}
                    aria-busy={sending}
                    onClick={() => press(r, action, state)}
                  >
                    {sending ? `${BUTTON_LABEL[action]}…` : BUTTON_LABEL[action]}
                  </button>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
