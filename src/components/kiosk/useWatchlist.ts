// La liste « À voir plus tard » du compte connecté (spec 2026-11-30, § 6), pour la ligne « MA LISTE ☆ » de l'ardoise
// et la section de « Mon compte ». Appelé une seule fois, dans la borne (KioskView), et passé à ceux qui en ont besoin.
import { useCallback, useEffect, useRef, useState } from 'react';
import { watchlist as api, type WatchItem } from '../../api';
import { useStore } from '../../store';
import { isSessionExpired, isStaleRead, mergeWatchIds, shouldResumeAfterLogin, withWatch, type WatchOverride, type WatchRead } from './kiosk-watchlist-logic';

/** `login` : la session avait expiré, la connexion est redemandée et la bascule repart une fois connecté. */
export type WatchOutcome = 'added' | 'removed' | 'error' | 'login';

export interface Watchlist {
  /** Les films de la liste (identifiants internes). */
  ids: Set<number>;
  /** La liste du compte a été lue au moins une fois. */
  loaded: boolean;
  /** La dernière lecture a échoué. */
  failed: boolean;
  /** Le film dont la bascule est en cours (la dernière partie), ou `null`. */
  busyId: number | null;
  /**
   * Range le film (`inList`) ou l'en retire : la CIBLE est choisie par l'appelant, jamais recalculée (une reprise après
   * connexion rejoue la même). Un seul appel à la fois par film : un second rend le premier. `onSettled` reçoit l'issue
   * finale, y compris après une reprise ; `login` (connexion demandée) n'est pas une issue finale.
   */
  setInList(filmId: number, inList: boolean, onSettled?: (outcome: WatchOutcome) => void): Promise<WatchOutcome>;
  /**
   * Relit la liste du compte et la rend : `items`, `failed` (la lecture a échoué) ou `stale` (personne de connecté,
   * ou réponse arrivée pour un autre compte : rien à en faire).
   */
  refresh(): Promise<WatchRead<WatchItem>>;
}

/** Le compte connecté, lu dans le magasin au moment même : après la connexion, la bascule demandée part avant le rendu suivant. */
const currentAccount = (): number | null => {
  const s = useStore.getState();
  return s.isAuthenticated ? s.authUser?.id ?? null : null;
};

export function useWatchlist({ isAuthenticated, userId, onRequestAuth }: { isAuthenticated: boolean; userId: number | null; onRequestAuth?: (then?: () => void) => void }): Watchlist {
  const [ids, setIds] = useState<Set<number>>(() => new Set());
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);
  const [busyId, setBusyId] = useState<number | null>(null);
  // Les bascules réussies (la dernière par film), numérotées : une lecture partie avant elles ne les efface pas.
  const overrides = useRef(new Map<number, WatchOverride>());
  const seq = useRef(0);
  const inflight = useRef(new Map<number, Promise<WatchOutcome>>());
  const requestAuthRef = useRef(onRequestAuth);
  requestAuthRef.current = onRequestAuth;

  const refresh = useCallback(async (): Promise<WatchRead<WatchItem>> => {
    const account = currentAccount();
    if (account === null) return { kind: 'stale' };
    const since = seq.current;
    try {
      const items = await api.list();
      // Une réponse arrivée pour un autre compte que l'actuel est ignorée.
      if (isStaleRead(account, currentAccount())) return { kind: 'stale' };
      setIds(mergeWatchIds(items.map((item) => item.filmId), overrides.current.values(), account, since));
      setLoaded(true);
      setFailed(false);
      return { kind: 'items', items };
    } catch {
      if (isStaleRead(account, currentAccount())) return { kind: 'stale' };
      setFailed(true);
      return { kind: 'failed' };
    }
  }, []);

  // À chaque changement de compte : la liste du précédent disparaît, celle du nouveau est lue. Déconnecté : vide.
  useEffect(() => {
    setIds(new Set());
    setLoaded(false);
    setFailed(false);
    if (isAuthenticated && userId !== null) void refresh();
  }, [isAuthenticated, userId]);

  const setInList = useCallback((filmId: number, inList: boolean, onSettled?: (outcome: WatchOutcome) => void): Promise<WatchOutcome> => {
    const pending = inflight.current.get(filmId);
    if (pending) return pending;
    const account = currentAccount();
    setBusyId(filmId);
    const call = (async (): Promise<WatchOutcome> => {
      let outcome: WatchOutcome;
      try {
        if (inList) await api.add(filmId);
        else await api.remove(filmId);
        if (account !== null && currentAccount() === account) {
          seq.current += 1;
          overrides.current.set(filmId, { account, filmId, inList, seq: seq.current });
          setIds((prev) => withWatch(prev, filmId, inList));
        }
        outcome = inList ? 'added' : 'removed';
      } catch (error) {
        // Session expirée : la connexion de la borne, puis LA MÊME cible (pas de recalcul : un autre compte pourrait se connecter).
        if (isSessionExpired(error) && requestAuthRef.current) {
          requestAuthRef.current(() => {
            if (shouldResumeAfterLogin(account, currentAccount())) void setInList(filmId, inList, onSettled);
          });
          return 'login';
        }
        outcome = 'error';
      } finally {
        inflight.current.delete(filmId);
        const still = [...inflight.current.keys()];
        setBusyId((b) => (b === filmId ? still[still.length - 1] ?? null : b));
      }
      onSettled?.(outcome);
      return outcome;
    })();
    inflight.current.set(filmId, call);
    return call;
  }, []);

  return { ids, loaded, failed, busyId, setInList, refresh };
}
