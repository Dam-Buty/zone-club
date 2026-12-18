'use client';

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import api from '../../../api';
import { useStore } from '../../../store';
import { REWIND_SOUNDS } from '../../kiosk/kiosk-account-logic';
import { END_COUNTER_MS, END_IDLE, endDeadline, endPress, endReduce } from './remote-screens';
import type { EndEvent, EndRewind } from './remote-screens';
import type { LcdState, RemoteKey } from './remote-logic';

// La fin du film sur la télécommande (docs/superpowers/specs/2026-12-15-telecommande-retro-design.md, § 8 ter) : REW
// rembobine une minute de temps réel, comme à la borne, puis le crédit se réclame par le même appel (claimRewind, puis
// relecture du compte, comme useKioskRewind) ; « MERCI ! +1 CRÉDIT » n'apparaît qu'une fois la réponse arrivée. Les décisions sont celles, testées, de remote-screens.ts (endReduce,
// endDeadline) ; ce crochet ne fait que les brancher sur l'horloge (l'échéance, le compteur, le retour de la page au
// premier plan), le serveur et le son. Le lecteur qui se ferme (télécommande démontée) ou la fin qui cesse (`active`
// faux) arrête tout, sans crédit.

export interface RemoteEnd {
  /** Le rembobinage de fin, pour l'afficheur (endView). */
  state: EndRewind;
  /** L'heure (Date.now) du dernier rafraîchissement du compteur du rembobinage. */
  now: number;
  /**
   * Un appui, au fond de course, avec l'état de l'afficheur : ce que décide endPress — l'afficheur qui en suit, et ce que
   * le crochet des touches doit faire ; le crédit, lui, se réclame ici.
   */
  press: (key: RemoteKey, at: number, lcd: LcdState) => { lcd: LcdState; act: 'leave' | 'flash' | 'light' | null };
  /** RETOUR : le lecteur se ferme, puis le Cast oublie le film (plus de puce « Film terminé »). */
  leave: () => void;
}

function playSound(src: string | null): HTMLAudioElement | null {
  if (!src) return null;
  const audio = new Audio(src);
  void audio.play().catch(() => {});
  return audio;
}

function stopSound(audio: HTMLAudioElement | null): void {
  if (!audio) return;
  audio.pause();
  audio.removeAttribute('src');
  audio.load();
}

export function useRemoteEnd(i: {
  filmId: number;
  /** La télécommande montre la fin du film (remoteScreenFor rend `ended`). */
  active: boolean;
  /** La location dit le film déjà rembobiné (lue dans le magasin). */
  rewindClaimed: boolean;
  /** Fermer le lecteur (la télé n'a plus rien à faire). */
  onBack: () => void;
}): RemoteEnd {
  const fetchMe = useStore((s) => s.fetchMe);
  const castDismiss = useStore((s) => s.castDismiss);
  const [state, setState] = useState<EndRewind>(END_IDLE);
  const [now, setNow] = useState(0);

  // Le dernier rendu, pour les minuteurs et les rappels : jamais une valeur d'un rendu passé.
  const latest = { ...i, fetchMe, castDismiss };
  const live = useRef(latest);
  useLayoutEffect(() => {
    live.current = latest;
  });

  // Créé une fois : ses fonctions ne lisent que `live`, leur propre état (`g`) et des setters d'état (stables).
  const engine = useMemo(() => {
    // Le rembobinage, lu par les appuis et les minuteurs sans attendre un rendu. `run` change à chaque arrêt (fin qui
    // cesse, lecteur fermé) : la réponse d'un crédit réclamé avant ne touche plus à rien.
    const g: { state: EndRewind; run: number } = { state: END_IDLE, run: 0 };
    const set = (next: EndRewind) => {
      if (next === g.state) return;
      g.state = next;
      setState(next);
    };
    const step = (e: EndEvent) => {
      const r = endReduce(g.state, e, live.current.rewindClaimed);
      set(r.state);
      if (r.act === 'claim') claim();
      return r.act;
    };
    /** L'échéance est passée : le crédit, par l'appel de la borne, puis la relecture du compte ; la réponse décide. */
    const claim = () => {
      const run = g.run;
      const { filmId } = live.current;
      void (async () => {
        let ok = true;
        try {
          await api.rentals.claimRewind(filmId);
        } catch {
          ok = false;
        }
        // Le crédit est donné : le compte est relu même si le lecteur s'est fermé entre-temps.
        if (ok) await live.current.fetchMe();
        if (g.run === run) step({ type: 'claimed', ok });
      })();
    };
    const press = (key: RemoteKey, at: number, lcd: LcdState) => {
      const r = endPress(g.state, lcd, key, at, live.current.rewindClaimed);
      set(r.end);
      setNow(at);
      if (r.act === 'claim') claim();
      return { lcd: r.lcd, act: r.act === 'claim' ? null : r.act };
    };
    const tick = () => {
      step({ type: 'tick', at: Date.now() });
    };
    const stop = () => {
      g.run += 1;
    };
    const reset = () => {
      stop();
      set(END_IDLE);
    };
    const leave = () => {
      // Le lecteur se ferme d'abord : son dernier enregistrement voit encore le film terminé et n'écrase pas les 100 %
      // notés par le service. Puis le Cast oublie le film.
      live.current.onBack();
      live.current.castDismiss();
    };
    return { press, tick, stop, reset, leave };
  }, []);

  // La fin cesse (la télé reprend ce film, ou un autre) : le rembobinage s'arrête, sans crédit.
  useEffect(() => {
    if (!i.active) engine.reset();
  }, [i.active, engine]);
  // Le lecteur se ferme : plus rien ne se réclame (la minuterie part avec l'effet du rembobinage).
  useEffect(() => () => engine.stop(), [engine]);

  // Le rembobinage court : l'échéance, le compteur qui redescend, le son ; tout s'arrête avec lui (STOP, échéance — le
  // compteur reste alors à 0:00:00 le temps de la réponse —, sortie, démontage).
  const deadline = endDeadline(state);
  useEffect(() => {
    if (deadline === null) return;
    const audio = playSound(REWIND_SOUNDS.rewind);
    const timer = window.setTimeout(engine.tick, Math.max(0, deadline - Date.now()));
    // Le compteur redescend, et l'échéance est revérifiée à chaque fois : une minuterie arrivée un peu avant l'heure de
    // Date.now (endReduce ne fait rien avant elle) ne laisse jamais le rembobinage bloqué à 0:00:00.
    const counter = window.setInterval(() => {
      setNow(Date.now());
      engine.tick();
    }, END_COUNTER_MS);
    // Téléphone verrouillé pendant la minute : au retour de la page, l'échéance passée, le crédit tombe aussitôt.
    const onVisible = () => {
      if (document.visibilityState === 'visible') engine.tick();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.clearTimeout(timer);
      window.clearInterval(counter);
      document.removeEventListener('visibilitychange', onVisible);
      stopSound(audio);
    };
  }, [deadline, engine]);

  return { state, now, press: engine.press, leave: engine.leave };
}
