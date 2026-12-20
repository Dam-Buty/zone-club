// Le parcours du retour d'une K7 à la borne, partagé par « Mon compte » et la proposition faite à l'arrivée
// (spec 2026-11-26-borne-retour-k7-design, §§ 4.3 et 4.4) : la question, le retour, puis le message de fin
// (crédit, exemplaires, critique).
import { useCallback, useEffect, useRef, useState } from 'react';
import api from '../../api';
import { castOwnsFilm } from '../../cast/cast-machine';
import { useStore } from '../../store';
import type { Film } from '../../types';
import { parseServerDate } from '../../utils/server-date';
import { readAsked, rememberAsked, returnConfirmText, returnDoneText, returnPromptCandidate, returnPromptKey, returnPromptText, returnReviewOffer } from './kiosk-account-logic';
import { copyLines } from './kiosk-copies';
import { reviewStateFor } from './kiosk-logic';
import type { KioskNoticeSpec } from './KioskNotice';

interface KioskReturnOptions {
  /** Le catalogue : titre et identifiant TMDB du film rendu. */
  films: Film[];
  onNotice: (notice: KioskNoticeSpec | null) => void;
  onReview: (filmId: number) => void;
  /** Appelé avant le retour (la tâche 7 y arrête un rembobinage en cours). */
  beforeReturn?: (filmId: number) => void;
  /** Le film en cours de rembobinage : le retour l'arrête, la question le dit. */
  rewindingId?: number | null;
  /** La question s'ouvre : le film du retour peut se télécharger (useReturnFilm.want). */
  onAsk?: (filmId: number) => void;
  /** Le serveur a pris la K7 : le film du retour, dont la fin ouvre le message (useReturnFilm.play). */
  playFilm?: (filmId: number) => Promise<void>;
  /** La porte devant la question : « Vos mains » à la première fois (`useHandsGate`) ; sans elle, la question vient tout de suite. */
  gate?: (next: () => void) => void;
}

/** Le titre à afficher : le catalogue, puis l'historique, puis le texte que `rentalRows` emploie déjà. */
function titleOf(films: Film[], filmId: number): string {
  return films.find((f) => f.id === filmId)?.title ?? useStore.getState().rentalHistory.find((h) => h.filmId === filmId)?.title ?? 'Titre indisponible';
}

/** Les exemplaires du film après le retour, une ligne chacun ; `undefined` si le détail est inconnu (jamais bloquant). */
async function copiesAfterReturn(tmdbId: number | undefined): Promise<string[] | undefined> {
  if (tmdbId === undefined) return undefined;
  try {
    const film = await api.films.getById(tmdbId);
    if (!film?.rental_status) return undefined;
    const lines = copyLines({
      stock: film.rental_status.stock,
      returns: (film.rental_status.active_returns ?? []).map((r) => ({ atMs: parseServerDate(r.expires_at), mine: r.mine })),
      // La K7 rendue a pu partir à la file : son exemplaire se dit « réservé », pas « disponible ».
      holds: (film.rental_status.holds ?? []).map((h) => ({ atMs: parseServerDate(h.held_until), mine: h.mine })),
    });
    return lines?.map((c) => `n° ${c.n} · ${c.text}`);
  } catch {
    return undefined;
  }
}

export function useKioskReturn({ films, onNotice, onReview, beforeReturn, rewindingId, onAsk, playFilm, gate }: KioskReturnOptions) {
  const returnFilm = useStore((state) => state.returnFilm);
  const fetchMe = useStore((state) => state.fetchMe);
  const castDismiss = useStore((state) => state.castDismiss);
  const [returningId, setReturningId] = useState<number | null>(null);

  const startReturn = useCallback(
    async (filmId: number) => {
      const onTv = castOwnsFilm(useStore.getState().cast) === filmId;
      onNotice(null);
      beforeReturn?.(filmId);
      setReturningId(filmId);
      let result: Awaited<ReturnType<typeof returnFilm>>;
      let lines: string[] | undefined;
      try {
        result = await returnFilm(filmId);
        // L'historique et les exemplaires, ensemble : la K7 rendue passe dans l'historique, et une copie se libère.
        // Pendant ce temps, le film du retour (§ 5) : le message vient à sa fin.
        const tmdbId = films.find((f) => f.id === filmId)?.tmdb_id;
        [, lines] = await Promise.all([
          fetchMe(),
          result ? copiesAfterReturn(tmdbId) : Promise.resolve(undefined),
          result && playFilm ? playFilm(filmId) : Promise.resolve(),
        ]);
      } finally {
        setReturningId(null);
      }
      const close = () => {
        onNotice(null);
        // La TV arrêtée laisse « Location terminée » : notre message vient de le dire, inutile de le répéter.
        const said = useStore.getState().cast.notice;
        if (result && said?.code === 'rental_over' && said.filmId === filmId) castDismiss();
      };
      const done = returnDoneText(result, onTv);
      // La critique : relue après fetchMe, le retour change ce que le serveur permet.
      const offer = result
        ? returnReviewOffer(reviewStateFor(filmId, new Set(useStore.getState().userReviews.map((r) => r.film_id)), useStore.getState().reviewEligibility))
        : null;
      const body = offer?.kind === 'later' ? [done.body, offer.reason].filter(Boolean).join(' ') : done.body;
      onNotice({
        title: done.title,
        body,
        lines,
        primary:
          offer?.kind === 'write'
            ? { label: 'Écrire ma critique', onPress: () => { close(); onReview(filmId); } }
            : { label: 'Fermer', onPress: close },
        secondary: offer?.kind === 'write' ? { label: 'Fermer', onPress: close } : undefined,
      });
    },
    [films, onNotice, onReview, beforeReturn, returnFilm, fetchMe, castDismiss, playFilm],
  );

  // Le message de la question peut s'ouvrir APRÈS le choix des mains : le film du retour n'existe que depuis cette teinte, et
  // le « Rendre » doit lancer le retour de CE rendu-là (`playFilm` à jour), pas celui où la teinte manquait encore.
  const startRef = useRef(startReturn);
  startRef.current = startReturn;

  const askReturn = useCallback(
    (filmId: number) => {
      if (returningId !== null) return;
      const state = useStore.getState();
      const onTv = castOwnsFilm(state.cast) === filmId;
      const rentedAt = state.rentals.find((r) => r.filmId === filmId)?.rentedAt ?? null;
      const title = titleOf(films, filmId);
      // Les mains d'abord, à la première fois : le message pose le choix, puis la question vient.
      (gate ?? ((next: () => void) => next()))(() => {
        onAsk?.(filmId);
        onNotice({
          ...returnConfirmText({ title, rentedAt, nowMs: Date.now(), onTv, rewinding: rewindingId === filmId }),
          primary: { label: 'Rendre', onPress: () => void startRef.current(filmId) },
          secondary: { label: 'Annuler', onPress: () => onNotice(null) },
        });
      });
    },
    [returningId, films, onNotice, rewindingId, onAsk, gate],
  );

  return { returningId, askReturn, startReturn };
}

interface ReturnPromptOptions {
  /** La borne est au repos : accueil passé, connecté, rien d'ouvert (calculé par `KioskView`). */
  active: boolean;
  /** La proposition s'ouvre : le film du retour peut se télécharger. */
  onAsk?: (filmId: number) => void;
  startReturn: (filmId: number) => void | Promise<void>;
  onNotice: (notice: KioskNoticeSpec | null) => void;
  films: Film[];
  /** La porte devant la proposition (voir `useKioskReturn`) : refermée par le geste retour, elle ne note rien comme proposé. */
  gate?: (next: () => void) => void;
}

/**
 * La proposition faite à l'arrivée : à la première fois que la borne est au repos, on relit le compte puis on pose la
 * question une seule fois pour cette ouverture, sur la location vue à 80 % et jamais proposée.
 */
export function useReturnPrompt({ active, startReturn, onNotice, films, onAsk, gate }: ReturnPromptOptions): { settled: boolean } {
  const [settled, setSettled] = useState(false);
  const fetchMe = useStore((state) => state.fetchMe);
  const evaluated = useRef(false);
  const activeRef = useRef(active);
  activeRef.current = active;
  const latest = useRef({ startReturn, onNotice, films, onAsk, gate });
  latest.current = { startReturn, onNotice, films, onAsk, gate };

  useEffect(() => {
    if (!active || evaluated.current) return;
    evaluated.current = true;
    void (async () => {
      // « Réglée » : l'évaluation est finie, avec ou sans proposition ; l'avis à l'arrivée passe après elle.
      try {
        await evaluate();
      } finally {
        if (evaluated.current) setSettled(true);
      }
    })();
    async function evaluate() {
      await fetchMe();
      // Le visiteur a ouvert autre chose pendant la relecture : on réévaluera à son prochain repos.
      if (!activeRef.current) {
        evaluated.current = false;
        return;
      }
      const state = useStore.getState();
      const userId = state.authUser?.id;
      if (userId === undefined) return;
      let storage: Storage | null = null;
      try {
        storage = typeof window === 'undefined' ? null : window.localStorage;
      } catch {
        storage = null;
      }
      const candidate = returnPromptCandidate(state.rentals, readAsked(storage), userId, castOwnsFilm(state.cast));
      if (!candidate) return;
      const door = latest.current.gate;
      const review = reviewStateFor(candidate.filmId, new Set(state.userReviews.map((r) => r.film_id)), state.reviewEligibility);
      // « Vos mains » d'abord, à la première fois. Refermé par le geste retour, il ne note rien : la proposition
      // revient à la prochaine ouverture de la borne, avec le message.
      (door ?? ((next: () => void) => next()))(() => {
        const { onNotice: notify, films: catalogue, onAsk: ask } = latest.current;
        rememberAsked(storage, returnPromptKey(userId, candidate.filmId, candidate.rentedAt));
        ask?.(candidate.filmId);
        notify({
          ...returnPromptText({ title: titleOf(catalogue, candidate.filmId), rentedAt: candidate.rentedAt, nowMs: Date.now(), rewound: candidate.rewindClaimed, review }),
          // Relu à l'appui : après le choix des mains, `startReturn` d'un rendu plus récent a le film de la teinte.
          primary: { label: 'Rendre la K7', onPress: () => void latest.current.startReturn(candidate.filmId) },
          secondary: { label: 'Plus tard', onPress: () => notify(null) },
        });
      });
    }
  }, [active, fetchMe]);
  return { settled };
}
