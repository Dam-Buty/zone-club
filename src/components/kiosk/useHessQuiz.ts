// Le Hess Quizz côté borne : l'état du quiz, la question ouverte, son échéance, sa réponse et le coup de pouce
// (spec 2026-12-11-borne-quiz-credits-design, §§ 7.4, 7.6 et 8). Un appel au serveur à la fois : un second appui
// pendant qu'un appel est en route est ignoré, jamais refusé par un bouton éteint. Une panne laisse tout actif et met
// `failed` ; l'appui suivant réessaie (le serveur rend une réponse déjà enregistrée telle quelle). Tout se vide quand
// le compte change sur la borne partagée.
import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError, quiz, type QuizAnswer, type QuizQuestion, type QuizStatusResponse } from '../../api';
import { useStore } from '../../store';

/**
 * Un état lu il y a moins de 5 s sert tel quel pour poser une question ; plus ancien, il est relu d'abord. Poser une
 * question clôt en silence une question périmée : seul l'état relu (`expired`) en donne le résultat (§ 7.6).
 */
const STATUS_FRESH_MS = 5_000;

export type HessQuiz = {
  status: QuizStatusResponse | null;
  failed: boolean;
  /** La panne est celle d'un choix touché qui n'est pas parti (pas de l'envoi automatique à l'échéance). */
  lostChoice: boolean;
  question: QuizQuestion | null;
  deadlineAtMs: number | null;
  result: QuizAnswer | null;
  busy: boolean;
  /** Relit l'état et le rend ; null en cas d'échec, d'appel ignoré (un autre est en route) ou de compte changé. */
  refresh(): Promise<QuizStatusResponse | null>;
  ask(): Promise<void>;
  answer(choice: number | null): Promise<void>;
  claimStarter(): Promise<boolean>;
  abandon(): void;
};

/** L'échéance locale : les secondes restantes envoyées par le serveur, comptées depuis la réception (l'horloge du téléphone peut être décalée). */
function deadlineFrom(question: QuizQuestion, receivedAtMs: number): number {
  return receivedAtMs + question.secondsLeft * 1000;
}

/** Un refus du serveur, reconnu à son code (`closed`, `not-found`, `invalid`). Tout le reste (aucune réponse, 5xx, session) est une panne. */
const isRefusal = (e: unknown, ...codes: string[]): boolean => e instanceof ApiError && e.code !== undefined && codes.includes(e.code);

/** Le solde que le serveur vient de donner, écrit dans le compte affiché (le magasin lui-même n'est pas modifié). */
function storeBalance(newBalance: number): void {
  useStore.setState((s) => (s.authUser ? { authUser: { ...s.authUser, credits: newBalance } } : {}));
}

/** Un appel en route : à son retour, il n'écrit rien si le compte a changé entre-temps. */
type Call = { epoch: number; owner: number | undefined };

export function useHessQuiz(): HessQuiz {
  const userId = useStore((s) => s.authUser?.id);
  const [status, setStatus] = useState<QuizStatusResponse | null>(null);
  const [failed, setFailed] = useState(false);
  const [lostChoice, setLostChoice] = useState(false);
  const [question, setQuestion] = useState<QuizQuestion | null>(null);
  const [deadlineAtMs, setDeadlineAtMs] = useState<number | null>(null);
  const [result, setResult] = useState<QuizAnswer | null>(null);
  const [busy, setBusy] = useState(false);

  // Copies lues par les fonctions (toujours les mêmes) et par la minuterie de l'échéance.
  const statusRef = useRef<{ value: QuizStatusResponse; atMs: number } | null>(null);
  const questionRef = useRef<QuizQuestion | null>(null);
  const resultRef = useRef<QuizAnswer | null>(null);
  const lockRef = useRef(false);
  const epochRef = useRef(0);
  // La question dont la réponse « temps écoulé » est déjà partie d'elle-même : une seule fois par question.
  const timedOutRef = useRef<number | null>(null);

  const live = useCallback(
    (call: Call): boolean => epochRef.current === call.epoch && useStore.getState().authUser?.id === call.owner,
    [],
  );

  const begin = useCallback((): Call | null => {
    if (lockRef.current) return null;
    lockRef.current = true;
    setBusy(true);
    setFailed(false);
    setLostChoice(false);
    return { epoch: epochRef.current, owner: useStore.getState().authUser?.id };
  }, []);

  const end = useCallback((call: Call): void => {
    if (epochRef.current !== call.epoch) return;
    lockRef.current = false;
    setBusy(false);
  }, []);

  const putStatus = useCallback((value: QuizStatusResponse, atMs: number): void => {
    statusRef.current = { value, atMs };
    setStatus(value);
  }, []);

  const putQuestion = useCallback((next: QuizQuestion | null, receivedAtMs: number): void => {
    questionRef.current = next;
    resultRef.current = null;
    setQuestion(next);
    setDeadlineAtMs(next ? deadlineFrom(next, receivedAtMs) : null);
    setResult(null);
  }, []);

  /** Relit l'état du quiz. Lève en cas d'échec ; null si le compte a changé pendant la lecture. */
  const loadStatus = useCallback(
    async (call: Call): Promise<{ value: QuizStatusResponse; atMs: number } | null> => {
      const value = await quiz.status();
      if (!live(call)) return null;
      const atMs = Date.now();
      putStatus(value, atMs);
      // Une partie soldée par cette lecture a pu payer : le solde affiché (et ce qu'il autorise) suit, sans attendre.
      if (value.finished && value.finished.credited > 0) {
        void Promise.resolve(useStore.getState().fetchMe()).catch(() => {});
      }
      return { value, atMs };
    },
    [live, putStatus],
  );

  const refresh = useCallback(async (): Promise<QuizStatusResponse | null> => {
    const call = begin();
    if (!call) return null;
    try {
      const read = await loadStatus(call);
      return read ? read.value : null;
    } catch {
      if (live(call)) setFailed(true);
      return null;
    } finally {
      end(call);
    }
  }, [begin, end, live, loadStatus]);

  const ask = useCallback(async (): Promise<void> => {
    const call = begin();
    if (!call) return;
    // La question déjà jouée s'efface tout de suite : son résultat ne reste pas affiché pendant que la suivante arrive.
    if (resultRef.current) putQuestion(null, 0);
    try {
      let known = statusRef.current;
      if (!known || Date.now() - known.atMs > STATUS_FRESH_MS) {
        known = await loadStatus(call);
        if (!known) return;
        // Cette lecture vient de solder une partie (minuit passé) : on la montre, et le visiteur lance la nouvelle
        // lui-même par « Jouer » ; la question n'est pas posée dans son dos.
        if (known.value.finished) return;
      }
      // Porte fermée (solde, plafond, questions du jour) : l'écran montre la ligne de ce nouvel état.
      if (known.value.kind !== 'quiz') return;
      // Une question déjà ouverte se reprend là où elle en est : c'est elle que le serveur rendrait.
      if (known.value.open) {
        putQuestion(known.value.open, known.atMs);
        return;
      }
      const asked = await quiz.ask();
      if (!live(call)) return;
      putQuestion(asked, Date.now());
    } catch (e) {
      if (!live(call)) return;
      if (isRefusal(e, 'closed')) {
        // Le serveur dit que le quiz n'est plus ouvert : ce n'est pas une panne, l'état relu dit pourquoi. La demande a
        // pu solder et payer la partie (minuit passé) : le compte est relu aussi, sans l'attendre.
        void Promise.resolve(useStore.getState().fetchMe()).catch(() => {});
        try {
          await loadStatus(call);
        } catch {
          if (live(call)) setFailed(true);
        }
        return;
      }
      setFailed(true);
    } finally {
      end(call);
    }
  }, [begin, end, live, loadStatus, putQuestion]);

  const answer = useCallback(async (choice: number | null): Promise<void> => {
    const open = questionRef.current;
    if (!open || resultRef.current) return;
    const call = begin();
    if (!call) return;
    try {
      const answered = await quiz.answer(open.id, choice);
      if (!live(call)) return;
      resultRef.current = answered;
      setResult(answered);
      putStatus(answered.next, Date.now());
      // Gain ou non, le solde affiché devient celui du serveur.
      storeBalance(answered.newBalance);
    } catch (e) {
      if (!live(call)) return;
      if (isRefusal(e, 'not-found', 'invalid', 'closed')) {
        // Question inconnue de ce compte (ou refusée) : elle est quittée, l'état relu dit ce qui reste possible.
        putQuestion(null, 0);
        try {
          await loadStatus(call);
        } catch {
          if (live(call)) setFailed(true);
        }
        return;
      }
      // Pas de réponse : la question reste affichée, un nouvel appui renvoie la réponse (idempotente au serveur).
      // `answer(null)` est l'envoi automatique à l'échéance : le visiteur n'a rien touché, rien n'est « à toucher à nouveau ».
      setFailed(true);
      setLostChoice(choice !== null);
    } finally {
      end(call);
    }
  }, [begin, end, live, loadStatus, putQuestion, putStatus]);

  const claimStarter = useCallback(async (): Promise<boolean> => {
    const call = begin();
    if (!call) return false;
    try {
      const gift = await quiz.claimStarter();
      if (!live(call)) return false;
      storeBalance(gift.newBalance);
      // Le solde a quitté zéro : le serveur répondrait « fermé, crédits ». Inutile de le relire pour l'écrire.
      putStatus(
        { kind: 'ferme', reason: 'credits', gamesLeftThisWeek: statusRef.current?.value.gamesLeftThisWeek ?? 0, expired: null, finished: null },
        Date.now(),
      );
      return true;
    } catch (e) {
      if (!live(call)) return false;
      if (isRefusal(e, 'closed')) {
        // Déjà reçu (la réponse d'un premier appui s'est perdue) ou plus possible : pas de « cadeau perdu ». L'état et
        // le compte sont relus, le panneau montre le nouveau solde.
        const [read] = await Promise.allSettled([loadStatus(call), useStore.getState().fetchMe()]);
        if (read.status === 'rejected' && live(call)) setFailed(true);
        return false;
      }
      setFailed(true);
      return false;
    } finally {
      end(call);
    }
  }, [begin, end, live, loadStatus, putStatus]);

  // « Fermer » pendant « Un instant… » : la demande en route n'écrira plus rien (époque suivante), le verrou est rendu et
  // l'état connu est périmé. La question que le serveur a pu poser n'arrive donc jamais hors écran, où sa minuterie
  // répondrait « temps écoulé » à la place du visiteur : le « Jouer » suivant relit l'état et la reprend avec ses secondes
  // restantes, ou montre son résultat si elle a expiré (spec § 7.6).
  const abandon = useCallback((): void => {
    epochRef.current += 1;
    lockRef.current = false;
    statusRef.current = null;
    setBusy(false);
  }, []);

  // À l'échéance, une seule réponse « temps écoulé » part d'elle-même ; une réponse déjà en route décide à sa place.
  // La marge du serveur (5 s) absorbe le trajet.
  useEffect(() => {
    if (question === null || result !== null || deadlineAtMs === null) return;
    const id = window.setTimeout(() => {
      if (lockRef.current || timedOutRef.current === question.id) return;
      timedOutRef.current = question.id;
      void answer(null);
    }, Math.max(0, deadlineAtMs - Date.now()));
    return () => window.clearTimeout(id);
  }, [question, result, deadlineAtMs, answer]);

  // Le compte change (ou se déconnecte) : rien de l'ancien ne reste, et ses appels en route n'écriront rien.
  const ownerRef = useRef(userId);
  useEffect(() => {
    if (ownerRef.current === userId) return;
    ownerRef.current = userId;
    epochRef.current += 1;
    lockRef.current = false;
    statusRef.current = null;
    questionRef.current = null;
    resultRef.current = null;
    timedOutRef.current = null;
    setStatus(null);
    setFailed(false);
    setLostChoice(false);
    setQuestion(null);
    setDeadlineAtMs(null);
    setResult(null);
    setBusy(false);
  }, [userId]);

  return { status, failed, lostChoice, question, deadlineAtMs, result, busy, refresh, ask, answer, claimStarter, abandon };
}
