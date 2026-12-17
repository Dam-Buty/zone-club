'use client';

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent, MouseEvent as ReactMouseEvent, PointerEvent as ReactPointerEvent } from 'react';
import { useStore } from '../../../store';
import { CAST_ACK_TIMEOUT_MS, CAST_STATUS_TIMEOUT_MS } from '../../../cast/cast-machine';
import { NO_VOLUME_GESTURE, readableSubtitleSize, volumeDragged, volumeSettle, volumeShown } from '../../../cast/cast-labels';
import type { VolumeGesture } from '../../../cast/cast-labels';
import type { VersionChoice, VersionOffer } from '../../../utils/version-choice';
import { remotePressClick } from './remote-haptics';
import {
  IDLE_LCD, IDLE_PRESS, REMOTE_BLINK_MS, REMOTE_DIODE_MS, REMOTE_REPEAT_DELAY_MS, REMOTE_REPEAT_EVERY_MS,
  REMOTE_REWIND_MS, REMOTE_SUBTITLES_REFUSED_LCD, REMOTE_TRAVEL_MS, confirmLcd, focusedKeyBlocks, keyAction, lcdNextAt,
  lcdReduce, lcdShown, pressReduce, remoteNoticeLcd, remoteShortcut, rewindShown, volumeStep,
} from './remote-logic';
import type { ConfirmAsk, HereVariant, LcdEvent, LcdState, PressState, RemoteAction, RemoteKey, RemoteScreen } from './remote-logic';
import { castScreen, screenPress, screenSendsNow, screenSendsOnRelease } from './remote-screens';
import type { ScreenAct, ScreenCall } from './remote-screens';
import type { RemoteEnd } from './useRemoteEnd';

// Les gestes de la télécommande rétro (docs/superpowers/specs/2026-12-15-telecommande-retro-design.md, § 5 à 7) : la
// course de chaque touche, le clac, la diode, les confirmations, la répétition du volume, les messages de l'afficheur,
// les raccourcis du clavier du PC (qui appuient les touches comme le doigt) et le repli d'un changement de version.
// Toutes les décisions sont celles, testées, de remote-logic.ts (pressReduce, lcdReduce, confirmLcd, keyAction…) ;
// ce crochet ne fait que les brancher sur le pointeur, le clavier, les minuteurs et la tranche `cast` du magasin, qu'il
// LIT et à qui il DEMANDE.
//
// L'état des gestes vit hors de React, dans un moteur créé une fois : les minuteurs (fond de course à 40 ms, répétition,
// afficheur) le lisent sans attendre un rendu. Ce que voit la page (touche enfoncée, diode, message, compteur, volume)
// passe par l'état React. La question de confirmation et le message de la ligne 3 n'ont qu'UNE source de vérité, l'état
// de lcdReduce : le crochet le fait avancer à chaque événement, à sa prochaine échéance (lcdNextAt) et au retour de la page
// au premier plan (un minuteur retardé en arrière-plan), et montre ce qu'en dérive lcdShown.
//
// À la fin du film (§ 8 ter), les touches suivent useRemoteEnd (endReduce) au lieu de keyAction : aucune commande ne part
// vers une télé qui a fini, RETOUR sort au premier appui, sauf pendant le rembobinage (la question de lcdReduce).
//
// Sur l'attente, la liaison perdue et un échec du Cast (§ 8 ter, tâche 13f), elles suivent screenPress (remote-screens.ts) :
// STOP annule l'attente, PLAY rappelle la télé (un seul appel à la fois) ou relance le film sur elle, TÉLÉPHONE et RETOUR
// agissent au premier appui. Le crochet exécute ce qu'elle rend, rien d'autre.

export type DiodeState = { mode: 'off' | 'on' | 'blink'; seq: number };
/** Un message de l'afficheur : il remplace la ligne 3. */
export type LcdMessage = { text: string; seq: number };
/** La question de confirmation à l'écran (§ 7) : ses deux lignes, et son numéro (une nouvelle question, un nouveau nœud). */
export type LcdAsk = ConfirmAsk & { seq: number };

export interface RemoteKeyHandlers {
  onPointerDown: (e: ReactPointerEvent<HTMLButtonElement>) => void;
  onPointerUp: () => void;
  onPointerLeave: () => void;
  onPointerCancel: () => void;
  onClick: (e: ReactMouseEvent<HTMLButtonElement>) => void;
  onContextMenu: (e: ReactMouseEvent<HTMLButtonElement>) => void;
  onKeyDown: (e: ReactKeyboardEvent<HTMLButtonElement>) => void;
  onKeyUp: (e: ReactKeyboardEvent<HTMLButtonElement>) => void;
}

export interface RemoteKeys {
  /** La touche enfoncée à l'image (de l'appui au relâchement). */
  pressed: RemoteKey | null;
  diode: DiodeState;
  message: LcdMessage | null;
  /** La question de TÉLÉPHONE ou RETOUR, tant que sa demande est armée : elle efface tout l'afficheur. */
  ask: LcdAsk | null;
  /** Le compteur imposé pendant ⏮ REW ; null : celui de la télé. */
  counter: number | null;
  /** Le volume à afficher : celui du doigt tant que la télé n'a pas répondu, sinon le sien. */
  volume: number;
  /** Le message affiché défile : il reste `ms` (au moins REMOTE_MESSAGE_MS). Sans effet sous une question. */
  holdMessage: (ms: number) => void;
  /** Les fonds de course depuis le montage : un appui arrête l'annonce d'un écran en grand (§ 8.2). */
  presses: number;
  /** PLAY vient de rappeler la télé, en liaison perdue : l'afficheur dit « APPEL DE … » le temps de sa réponse. */
  calling: boolean;
  handlers: (key: RemoteKey) => RemoteKeyHandlers;
}

type TimerName = 'bottom' | 'repeat' | 'lcd' | 'diode' | 'giveUp' | 'call';

export function useRemoteKeys(i: {
  filmId: number;
  onBack: () => void;
  /** PLAY sur un échec du Cast : le film repart sur la télé (la demande du lecteur). */
  onSendToTv: () => void;
  /** TÉLÉPHONE sur un échec du Cast, le message effacé : la lecture part ici. */
  onWatchHere: () => void;
  /** Ce que montre la télécommande (remoteScreenFor). */
  screen: RemoteScreen;
  here: HereVariant;
  /** La version que joue la télé (décision unique) et ce que la location offre. */
  version: VersionChoice | null;
  offer: VersionOffer;
  /** LIGHT, au fond de course : la télécommande passe du jour à la nuit ou l'inverse (useNightMode). */
  onLight: () => void;
  /** La fin du film (useRemoteEnd), quand la télécommande la montre ; null pendant le film. */
  end: RemoteEnd | null;
}): RemoteKeys {
  const cast = useStore((s) => s.cast);
  const subtitleSize = useStore((s) => s.castSubtitleSize);
  const castToggle = useStore((s) => s.castToggle);
  const castHalt = useStore((s) => s.castHalt);
  const castReplay = useStore((s) => s.castReplay);
  const castToPhone = useStore((s) => s.castToPhone);
  const castCancel = useStore((s) => s.castCancel);
  const castRetry = useStore((s) => s.castRetry);
  const castDismiss = useStore((s) => s.castDismiss);
  const castVolume = useStore((s) => s.castVolume);
  const castScan = useStore((s) => s.castScan);
  const castRestart = useStore((s) => s.castRestart);
  const castMute = useStore((s) => s.castMute);
  const castVersion = useStore((s) => s.castVersion);
  const setCastSubtitleSize = useStore((s) => s.setCastSubtitleSize);

  const [pressed, setPressed] = useState<RemoteKey | null>(null);
  const [diode, setDiode] = useState<DiodeState>({ mode: 'off', seq: 0 });
  // L'afficheur (lcdReduce), et l'heure du dernier événement qui l'a fait avancer : ce qu'il montre en dérive (lcdShown).
  const [lcd, setLcd] = useState<{ state: LcdState; at: number }>({ state: IDLE_LCD, at: 0 });
  const [draft, setDraft] = useState<{ level: number; base: number } | null>(null);
  const [rewind, setRewind] = useState<{ from: number; at: number } | null>(null);
  const [now, setNow] = useState(0);
  const [presses, setPresses] = useState(0);
  const [calling, setCalling] = useState(false);

  // Le dernier rendu, pour les minuteurs et les rappels : jamais une valeur d'un rendu passé.
  const latest = {
    ...i, cast, subtitleSize, castToggle, castHalt, castReplay, castToPhone, castCancel, castRetry, castDismiss, castVolume,
    castScan, castRestart, castMute, castVersion, setCastSubtitleSize,
  };
  const live = useRef(latest);
  useLayoutEffect(() => {
    live.current = latest;
  });

  // Créé une fois : ses fonctions ne lisent que `live`, leur propre état (`g`) et des setters d'état (stables).
  const engine = useMemo(() => {
    // L'état des gestes : lu et écrit par les gestionnaires et les minuteurs, jamais par le rendu. `call` : l'appel de la
    // télé en liaison perdue (screenPress) ; `sendOnLift` : PLAY d'un échec qui attend le lever du doigt (sendToTv).
    const g: {
      press: PressState;
      lcd: LcdState;
      gesture: VolumeGesture;
      draft: { level: number; base: number } | null;
      diode: DiodeState['mode'];
      diodeAt: number;
      call: ScreenCall;
      sendOnLift: RemoteKey | null;
    } = { press: IDLE_PRESS, lcd: IDLE_LCD, gesture: NO_VOLUME_GESTURE, draft: null, diode: 'off', diodeAt: 0, call: null, sendOnLift: null };
    const timers: Partial<Record<TimerName, number>> = {};

    const stop = (name: TimerName) => {
      const id = timers[name];
      if (id === undefined) return;
      window.clearTimeout(id);
      window.clearInterval(id);
      delete timers[name];
    };
    const after = (name: TimerName, ms: number, run: () => void) => {
      stop(name);
      timers[name] = window.setTimeout(() => {
        delete timers[name];
        run();
      }, ms);
    };

    // ----- L'afficheur : la question de confirmation et le message de la ligne 3 (§ 7, § 8), décidés par lcdReduce -----
    /**
     * L'afficheur prend l'état `state` à l'heure `at` : la page le montre, et un seul minuteur attend la prochaine
     * échéance (question échue, message lu) pour le faire avancer encore.
     */
    const lcdSet = (state: LcdState, at: number) => {
      if (state !== g.lcd) {
        g.lcd = state;
        setLcd({ state, at });
      }
      const next = lcdNextAt(state);
      if (next === null) stop('lcd');
      else after('lcd', Math.max(0, next - at), () => lcdTick(Date.now()));
    };
    /** Un événement de l'afficheur, à l'heure de l'horloge : l'état avance (lcdReduce). Rend l'`act` d'un appui. */
    const lcdStep = (e: LcdEvent) => {
      const r = lcdReduce(g.lcd, e);
      lcdSet(r.state, e.at);
      return r.act;
    };
    /** L'heure a passé (minuteur de l'échéance, retour de la page au premier plan) : l'afficheur la rattrape. */
    const lcdTick = (at: number) => {
      lcdStep({ type: 'tick', at });
    };
    /** Un message pour la ligne 3 ; pendant une question, il attend sous elle (lcdReduce). */
    const showMessage = (text: string) => {
      lcdStep({ type: 'message', text, at: Date.now() });
    };
    const holdMessage = (ms: number) => {
      lcdStep({ type: 'hold', ms, at: Date.now() });
    };

    // ----- La diode : allumée au fond de course, au moins REMOTE_DIODE_MS ; double clignotement pour un refus -----
    const setDiodeMode = (mode: DiodeState['mode'], restart = false) => {
      g.diode = mode;
      setDiode((d) => ({ mode, seq: restart ? d.seq + 1 : d.seq }));
    };
    const lightDiode = () => {
      stop('diode');
      g.diodeAt = performance.now();
      setDiodeMode('on');
    };
    const releaseDiode = () => {
      if (g.diode !== 'on') return;
      const left = Math.max(0, REMOTE_DIODE_MS - (performance.now() - g.diodeAt));
      after('diode', left, () => setDiodeMode('off'));
    };
    const blinkDiode = () => {
      setDiodeMode('blink', true);
      after('diode', REMOTE_BLINK_MS, () => setDiodeMode('off'));
    };

    // ----- Le volume : il s'accumule sous le doigt et part au relâchement, comme le curseur d'avant -----
    const setDraftNow = (d: { level: number; base: number } | null) => {
      g.draft = d;
      setDraft(d);
    };
    const stepVolume = (direction: 1 | -1) => {
      const tv = live.current.cast.volume;
      const level = volumeStep(volumeShown(g.draft, tv), direction);
      stop('giveUp');
      g.gesture = volumeDragged(level);
      setDraftNow({ level, base: tv });
    };
    /** `release` : le doigt s'est levé. Une télé occupée (commande en vol, changement de version) garde la valeur. */
    const settleVolume = (release: boolean) => {
      const l = live.current;
      const step = volumeSettle(g.gesture, { release, busy: l.cast.busy || l.cast.swap !== null, tvVolume: l.cast.volume });
      g.gesture = step.gesture;
      if (step.clear) setDraftNow(null);
      if (step.send === null) return;
      l.castVolume(step.send);
      // Sans réponse, l'afficheur revient au volume de la télé : il ne reste jamais sur une valeur qu'elle n'a pas.
      after('giveUp', CAST_ACK_TIMEOUT_MS, () => setDraftNow(null));
    };
    const startRepeat = (key: RemoteKey, direction: 1 | -1) => {
      const tick = () => {
        if (g.press.key !== key) return stop('repeat');
        stepVolume(direction);
        lightDiode();
      };
      after('repeat', REMOTE_REPEAT_DELAY_MS, () => {
        tick();
        if (g.press.key === key) timers.repeat = window.setInterval(tick, REMOTE_REPEAT_EVERY_MS);
      });
    };

    // ----- Ce que fait la touche -----
    /**
     * La télé a refusé, après coup, les sous-titres demandés (ST FR, ST EN, T) et le choix est revenu à l'ancien : jamais
     * un appui perdu sans signe (§ 6.4) — la diode clignote deux fois, l'afficheur l'écrit le temps de le lire. La tranche
     * ne l'appelle pas pour un choix qu'un appui plus récent a déjà remplacé.
     */
    const refuseSubtitles = () => {
      blinkDiode();
      showMessage(REMOTE_SUBTITLES_REFUSED_LCD);
    };
    const run = (key: RemoteKey, action: RemoteAction) => {
      const l = live.current;
      switch (action.kind) {
        case 'blink': return blinkDiode();
        case 'none': return;
        case 'message': return showMessage(action.text);
        case 'toggle': return l.castToggle();
        // STOP : arrêt de magnétoscope, la séance reste (décision du 15/12) ; PLAY à l'arrêt recharge le film à la position gardée.
        case 'stop': return l.castHalt();
        case 'replay':
          if (!l.castReplay()) blinkDiode();
          return;
        case 'mute': return l.castMute();
        case 'scan': return l.castScan(action.direction);
        case 'restart':
          setRewind({ from: l.cast.position, at: performance.now() });
          return l.castRestart();
        case 'volume':
          stepVolume(action.direction);
          return startRepeat(key, action.direction);
        case 'version':
          if (!l.castVersion(l.filmId, action.version, refuseSubtitles)) blinkDiode();
          return;
        case 'subtitle-size':
          showMessage(action.text);
          // La taille est retenue sur l'appareil ; une télé qui n'accuse pas réception le dit par la diode.
          void l.setCastSubtitleSize(action.size).then((ok) => {
            if (!ok) blinkDiode();
          });
          return;
        case 'light': return l.onLight();
      }
    };

    // ----- L'attente, la liaison perdue et les échecs du Cast (§ 8 ter) : ce que rend screenPress -----
    /** L'appel de la télé est fini (elle a eu le temps de répondre), ou la télécommande a quitté la liaison perdue. */
    const endCall = () => {
      stop('call');
      g.call = null;
      setCalling(false);
    };
    /**
     * PLAY sur un échec : le film repart sur la télé (onSendToTv, la demande du lecteur). La fenêtre de Google Cast exige
     * l'activation du visiteur, qu'au toucher le navigateur ne donne qu'au lever du doigt (screenSendsNow) : doigt encore
     * posé au fond de course, la demande part au lever (lift, screenSendsOnRelease).
     */
    const sendToTv = (key: RemoteKey) => {
      if (screenSendsNow(navigator.userActivation)) live.current.onSendToTv();
      else g.sendOnLift = key;
    };
    const runScreen = (key: RemoteKey, act: ScreenAct) => {
      const l = live.current;
      switch (act) {
        case 'cancel': return l.castCancel();
        case 'leave': return l.onBack();
        case 'retry':
          // Un seul appel à la fois : l'afficheur dit « APPEL DE … » jusqu'à ce que la télé ait pu répondre.
          setCalling(true);
          after('call', CAST_STATUS_TIMEOUT_MS, endCall);
          return l.castRetry();
        case 'to-phone': return l.castToPhone();
        case 'send-to-tv': return sendToTv(key);
        case 'watch-here':
          l.castDismiss();
          return l.onWatchHere();
        case 'dismiss-leave':
          l.castDismiss();
          return l.onBack();
        case 'light': return l.onLight();
        case 'flash': return blinkDiode();
      }
    };

    /** Le fond de course : le clac, la diode, puis la confirmation ou l'action. */
    const fire = (key: RemoteKey) => {
      const l = live.current;
      const at = Date.now();
      setPresses((n) => n + 1);
      if (key !== 'light') lightDiode();
      if (l.end !== null) {
        // La fin du film (§ 8 ter) : endPress décide (remote-screens.ts, par useRemoteEnd), afficheur compris — la question
        // « SORTIR SANS LE CRÉDIT ? » pendant le rembobinage. Ici, seulement l'exécution : sortir, clignoter (avec la ligne
        // de la touche à presser), LIGHT comme toujours.
        const r = l.end.press(key, at, g.lcd);
        lcdSet(r.lcd, at);
        if (r.act === 'leave') return l.end.leave();
        if (r.act === 'flash') return blinkDiode();
        if (r.act === 'light') l.onLight();
        return;
      }
      if (castScreen(l.screen)) {
        // L'attente, la liaison perdue et les échecs (§ 8 ter) : screenPress décide (remote-screens.ts), l'appel en cours
        // compris, et la question du § 7 restée armée tombe. Ici, seulement l'exécution.
        const r = screenPress(g.call, g.lcd, l.screen, key, at);
        g.call = r.call;
        lcdSet(r.lcd, at);
        return runScreen(key, r.act);
      }
      // lcdReduce pose la question, la confirme, ou la fait tomber (autre touche, STOP compris) avant que la touche agisse.
      const act = lcdStep({ type: 'press', key, at });
      if (key === 'telephone' || key === 'retour') {
        // Jamais `pass` pour elles : sans confirmation, rien ne part (le second appui dans les 3 s confirme).
        if (act === 'confirm') {
          if (key === 'telephone') l.castToPhone();
          else l.onBack();
        }
        return;
      }
      run(key, keyAction(key, {
        busy: l.cast.busy,
        scan: l.cast.scan,
        swapping: l.cast.swap !== null,
        halted: l.cast.halted,
        muted: l.cast.muted,
        offer: l.offer,
        current: l.version,
        subtitleSize: readableSubtitleSize(l.subtitleSize),
      }));
    };

    // ----- La course de la touche : pressReduce décide, le crochet ne fait qu'exécuter -----
    /**
     * La touche remonte (`how` : le doigt levé, sorti de la touche, ou le geste repris par le navigateur) : son image, la
     * répétition, la diode ; un geste de volume part.
     */
    const lift = (key: RemoteKey, how: 'up' | 'leave' | 'cancel') => {
      stop('repeat');
      setPressed(null);
      releaseDiode();
      if (key === 'vol-plus' || key === 'vol-moins') settleVolume(true);
      // PLAY d'un échec, doigt resté posé au fond de course : la demande part au lever, avec l'activation qu'il donne ;
      // sortie de la touche ou geste repris, elle est oubliée (screenSendsOnRelease).
      if (g.sendOnLift === key) {
        g.sendOnLift = null;
        if (screenSendsOnRelease(how)) live.current.onSendToTv();
      }
    };
    /** Le doigt se lève (`up`), sort de la touche (`leave`), ou le navigateur reprend le geste (`cancel`). */
    const end = (key: RemoteKey, type: 'up' | 'leave' | 'cancel') => {
      const step = pressReduce(g.press, { type, key });
      g.press = step.state;
      // Doigt levé pendant la descente : la course continue, le fond de course remontera la touche.
      if (!step.release) return;
      stop('bottom');
      lift(key, type);
    };
    const down = (key: RemoteKey) => {
      // Un second doigt sur une autre touche : la première remonte d'abord (une seule course à la fois).
      if (g.press.key !== null && g.press.key !== key) end(g.press.key, 'cancel');
      g.press = pressReduce(g.press, { type: 'down', key }).state;
      setPressed(key);
      after('bottom', REMOTE_TRAVEL_MS, () => {
        const step = pressReduce(g.press, { type: 'bottom', key });
        g.press = step.state;
        if (step.click) remotePressClick();
        if (step.fire) fire(key);
        // Une tape brève : la touche remonte aussitôt après son fond de course (VOL : un seul cran, la répétition s'arrête) ;
        // le doigt s'était levé pendant la descente.
        if (step.release) lift(key, 'up');
      });
    };
    /** Clavier ou lecteur d'écran (un clic sans pointeur) : une tape, qui va au bout de sa course. */
    const tap = (key: RemoteKey) => {
      down(key);
      end(key, 'up');
    };

    const handlers = (key: RemoteKey): RemoteKeyHandlers => ({
      onPointerDown: (e) => {
        if (e.pointerType === 'mouse' && e.button !== 0) return;
        // Le toucher capture d'office le pointeur sur la touche : relâché ici, un doigt qui glisse dehors la fait
        // remonter (pointerleave) avant le fond de course, et rien n'est envoyé.
        if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
        down(key);
      },
      onPointerUp: () => end(key, 'up'),
      onPointerLeave: () => end(key, 'leave'),
      onPointerCancel: () => end(key, 'cancel'),
      onClick: (e) => {
        if (e.detail === 0) tap(key);
      },
      // Une touche maintenue (VOL ▲ ▼) n'ouvre pas le menu de l'appui long.
      onContextMenu: (e) => e.preventDefault(),
      // La touche qui a le focus : Espace reste PLAY/PAUSE (raccourci de la fenêtre), Entrée maintenue ne rappuie pas —
      // le navigateur ne l'active pas lui-même (Espace l'active au relâchement, d'où les deux).
      onKeyDown: (e) => {
        if (focusedKeyBlocks({ key: e.key, repeat: e.repeat })) e.preventDefault();
      },
      onKeyUp: (e) => {
        if (focusedKeyBlocks({ key: e.key, repeat: e.repeat })) e.preventDefault();
      },
    });

    /** Un avis à lire sur l'afficheur (le repli d'un changement de version) : un message ordinaire, qui défile s'il est long. */
    const showNotice = (text: string) => showMessage(text);

    /** La télécommande disparaît : plus aucun minuteur (la demande de confirmation et sa question partent avec elle). */
    const dispose = () => {
      for (const name of Object.keys(timers) as TimerName[]) stop(name);
    };

    return { handlers, holdMessage, settleVolume, tap, showNotice, lcdTick, endCall, dispose };
  }, []);

  useEffect(() => () => engine.dispose(), [engine]);

  // L'appel de la télé ne vaut que sur la liaison perdue : elle a répondu (le film), ou un autre écran est venu.
  useEffect(() => {
    if (i.screen !== 'lost') engine.endCall();
  }, [i.screen, engine]);

  // Un minuteur est retardé tant que la page est en arrière-plan : à son retour, l'afficheur rattrape l'heure (une question
  // échue ne reste pas à l'écran, le message qui l'attendait se lit ou est déjà passé).
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === 'visible') engine.lcdTick(Date.now());
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [engine]);

  // Le clavier du PC (§ 5) : Espace, ←, →, M et T appuient leur touche, comme le doigt (course, diode, attente de la télé,
  // confirmation en cours qui tombe). Échap et E restent au lecteur pendant le film ; sur les autres écrans (la fin,
  // l'attente, la liaison perdue, l'échec), ils appuient RETOUR (remoteShortcut). Écouté tant que la télécommande est là.
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const t = e.target;
      const inField = t instanceof HTMLElement && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable);
      const key = remoteShortcut(
        { key: e.key, repeat: e.repeat, modified: e.ctrlKey || e.metaKey || e.altKey, inField },
        { offer: live.current.offer, current: live.current.version, screen: live.current.screen },
      );
      if (key === null) return;
      e.preventDefault();
      engine.tap(key);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [engine]);

  // Le repli d'un changement de version de ce film se lit sur l'afficheur, une fois, quand il arrive (§ 8).
  const notice = remoteNoticeLcd(cast.notice, i.filmId);
  useEffect(() => {
    if (notice !== null) engine.showNotice(notice);
  }, [notice, engine]);

  // Une commande en vol qui retombe, ou un changement de version fini : le volume relâché pendant ce temps part.
  const tvBusy = cast.busy || cast.swap !== null;
  useEffect(() => {
    if (!tvBusy) engine.settleVolume(false);
  }, [tvBusy, cast.volume, engine]);

  // ⏮ REW : le compteur défile image par image jusqu'à 0, puis rend la main dès que la télé a dit être au début (ou à
  // l'échéance des accusés). La plus petite position qu'elle a donnée depuis l'appui est suivie sur le magasin.
  useEffect(() => {
    if (rewind === null) return;
    let lowest = Number.POSITIVE_INFINITY;
    const settle = () => {
      if (rewindShown(rewind, performance.now(), lowest).over) setRewind(null);
    };
    let frame = 0;
    const loop = () => {
      const t = performance.now();
      setNow(t);
      if (t - rewind.at < REMOTE_REWIND_MS) frame = requestAnimationFrame(loop);
      else settle();
    };
    frame = requestAnimationFrame(loop);
    const unsubscribe = useStore.subscribe((s) => {
      lowest = Math.min(lowest, s.cast.position);
      settle();
    });
    const giveUp = window.setTimeout(settle, REMOTE_REWIND_MS + CAST_ACK_TIMEOUT_MS);
    return () => {
      cancelAnimationFrame(frame);
      unsubscribe();
      window.clearTimeout(giveUp);
    };
  }, [rewind]);

  // Ce que montre l'afficheur, dérivé de son état à l'heure de son dernier événement (lcdShown).
  const shown = lcdShown(lcd.state, lcd.at);
  return {
    pressed,
    diode,
    message: shown.message,
    ask: shown.ask === null ? null : { ...confirmLcd(shown.ask.key, i.here), seq: shown.ask.seq },
    counter: rewind === null ? null : rewindShown(rewind, now, Number.POSITIVE_INFINITY).position,
    volume: volumeShown(draft, cast.volume),
    holdMessage: engine.holdMessage,
    presses,
    calling,
    handlers: engine.handlers,
  };
}
