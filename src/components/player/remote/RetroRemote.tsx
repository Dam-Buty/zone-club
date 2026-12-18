'use client';

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties, RefObject } from 'react';
import { useStore } from '../../../store';
import { castView } from '../../../cast/cast-machine';
import { readHereLabel } from '../here-label';
import { usePlayerVersion } from '../usePlayerVersion';
import suivi from '../../../../public/telecommande/suivi.json';
import {
  LCD_CELL_EM, LCD_DEVICE_GAP_CELLS, LCD_ICON_EM, LCD_ICON_GAP_EM, LCD_PICTOGRAMS, REMOTE_BLINK_MS, REMOTE_KEYS, REMOTE_LAMPS,
  REMOTE_MIN_HIT_PX, REMOTE_TRAVEL_MS,
  castScreenFor, fitRemote, hereVariant, hitZone, keyLabel, lampsOn, lcdDeviceEm, lcdDrawn, lcdFitWords, lcdIconWidthEm, lcdMessage,
  lcdScroll, lcdScrollAt, lcdScrollStepCount, lcdSlice, lcdView, lcdWidthEm,
} from './remote-logic';
import type { HereVariant, LcdInk, LcdPictogram, LcdScrollMode, RemoteKey, RemoteRect, RemoteScreen } from './remote-logic';
import { ANNOUNCE_CQH, announceCells, announceFor, announceNextAt, announceView, endView, screenView } from './remote-screens';
import type { Announce, AnnounceFrame, BigLcdView } from './remote-screens';
import { NIGHT_FADE_MS, nightAt, nightLayers, readNightChoice } from './night-mode';
import { RemoteRelief } from './RemoteCanvas';
import { nightStorage, useNightMode } from './useNightMode';
import { useRemoteEnd } from './useRemoteEnd';
import { useRemoteKeys } from './useRemoteKeys';
import type { DiodeState, RemoteKeyHandlers } from './useRemoteKeys';
import { askTiltPermission } from './useTiltLight';
import styles from './RetroRemote.module.css';

// La télécommande du Cast, photographiée (docs/superpowers/specs/2026-12-15-telecommande-retro-design.md, § 4 à 9.1).
// Dessous, le rendu DOM en lumière fixe (la pose de repos, téléphone tenu à 40°) : l'image « fixe » relevée rendue dans
// Blender (tools/telecommande/), la variante de TÉLÉPHONE, et la même touche reprise dans l'image « enfoncée » quand elle
// s'enfonce ; la nuit, la paire d'images fixes de nuit par-dessus. Par-dessus tout ce rendu DOM, dès la première vraie
// mesure d'inclinaison, le canevas du relief (RemoteCanvas.tsx, § 8 bis) mélange les couches de lumière selon
// l'inclinaison du téléphone, le jour comme la nuit, et peint lui-même la touche enfoncée ; sans mesure (PC), avec
// « moins de mouvement », sur refus, sans WebGL ou à la perte du contexte, le rendu DOM reste seul ou reprend. Au-dessus
// de tout, dessinés par la page : l'afficheur, les voyants, la diode, et une zone d'appui invisible sur chaque touche.
// L'afficheur a ses trois lignes ; au premier appui sur TÉLÉPHONE ou RETOUR, la question de confirmation les efface et
// s'écrit seule, en grand, sur toute sa largeur (§ 7, lcdView). Il écrit en « Afficheur 21 », la police à 21 segments
// (§ 8.1) : seulement ce qu'elle dessine (lcdDrawn), le pictogramme de tête en SVG ; les lecteurs d'écran lisent le texte
// d'origine, posé à côté hors de la vue. Jamais un caractère coupé : le nom de la télé est coupé aux mots entiers
// (lcdFitWords), une ligne trop longue défile d'un caractère entier à la fois (LcdScroll).
//
// À la fin du film sur la télé (§ 8 ter, décision de Rusmir du 16/12), la télécommande reste à l'écran et son afficheur
// parle en grand (endView, remote-screens.ts) : « FIN DU FILM », REW rembobine pour un crédit (useRemoteEnd), RETOUR sort.
// De même pour l'attente de la télé, la liaison perdue et les échecs du Cast de ce film (screenView, tâche 13f) : ils
// disent ce qui se passe et quelle touche presser, au lieu des panneaux d'avant. Chaque écran en grand arrive en faisant
// défiler sa première ligne par cases (§ 8.2, useAnnounce) ; la question du § 7 ne défile pas.
//
// La nuit (§ 8 bis, night-mode.ts et useNightMode.ts) : après le coucher du soleil à Paris, ou à la main avec LIGHT, la
// paire d'images fixes de nuit (relevée, et la touche enfoncée reprise dans l'image « enfoncée » de nuit) se pose en
// fondu par-dessus le jour du rendu DOM, et le canevas du relief passe de ses couches du jour à celles de la nuit : même
// la nuit, la télé éclaire la télécommande de face, faiblement, et l'ombre suit l'inclinaison (décision de Rusmir du
// 15/12 au soir). L'afficheur prend alors une encre plus noire, sur sa vitre rétroéclairée de l'image de nuit ; les
// voyants ne changent pas.
//
// Aucune position n'est inventée ici : toutes viennent de public/telecommande/suivi.json, en pixels de l'image. La
// plaque garde ces pixels et une seule transformation la met à l'échelle de l'écran (`fitRemote`) ; les zones d'appui
// sont agrandies à 48 px CSS quand il le faut (`hitZone`). Les gestes sont dans useRemoteKeys.ts, les décisions dans
// remote-logic.ts.

const [W, H] = suivi.taille;

/** Un rectangle du suivi en style : pixels de l'image, dans la plaque mise à l'échelle. */
function placed(r: RemoteRect): CSSProperties {
  return { left: `${r.x}px`, top: `${r.y}px`, width: `${r.l}px`, height: `${r.h}px` };
}

/** Un cercle du suivi (voyant, diode) : centre et rayon ; `--r` donne au halo sa taille. */
function circle(c: { x: number; y: number; r: number }): CSSProperties {
  return { left: `${c.x - c.r}px`, top: `${c.y - c.r}px`, width: `${2 * c.r}px`, height: `${2 * c.r}px`, '--r': `${c.r}px` } as CSSProperties;
}

/**
 * La touche enfoncée : son rectangle `repeint` (trou et ombre portée, sans jamais toucher une autre touche) pris dans
 * l'image « enfoncée » (`pressed` : celle du jour fixe ou celle de la nuit). TÉLÉPHONE prend celle de la variante de
 * l'appareil (`phonePressed`), qui couvre exactement ce rectangle.
 */
function pressedStyle(key: RemoteKey, phonePressed: string, pressed: string): CSSProperties {
  if (key === 'telephone') return { ...placed(suivi.varianteTelephone), backgroundImage: `url(${phonePressed})`, backgroundSize: '100% 100%' };
  const r = suivi.touches[key].repeint;
  return { ...placed(r), backgroundImage: `url(${pressed})`, backgroundPosition: `${-r.x}px ${-r.y}px`, backgroundSize: `${W}px ${H}px` };
}

const LAMP_KEYS: readonly RemoteKey[] = REMOTE_LAMPS;

/**
 * Les gestes d'une touche, plus la demande d'inclinaison (`requestPermission`, si le navigateur en a une) : l'appui est
 * le geste qu'elle exige. Au relâchement du doigt et au clic (les deux portent l'activation de l'utilisateur ; l'appui
 * d'un doigt, non), toujours après l'action de la touche et sans l'attendre.
 */
function withTiltRequest(h: RemoteKeyHandlers): RemoteKeyHandlers {
  return {
    ...h,
    onPointerUp: () => {
      h.onPointerUp();
      askTiltPermission();
    },
    onClick: (e) => {
      h.onClick(e);
      askTiltPermission();
    },
  };
}

/** La taille de la boîte de la télécommande (largeur de l'écran × 100dvh), suivie quand l'écran change. */
function useBoxSize(ref: RefObject<HTMLDivElement | null>): { w: number; h: number } | null {
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => setSize((s) => (s !== null && s.w === el.clientWidth && s.h === el.clientHeight ? s : { w: el.clientWidth, h: el.clientHeight }));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [ref]);
  return size;
}

/** Un pictogramme de tête (§ 8.1) : son tracé et ses mesures viennent de la logique pure, qui compte aussi sa largeur. */
function Pictogram({ name }: { name: LcdPictogram }) {
  const p = LCD_PICTOGRAMS[name];
  const size: CSSProperties = { width: `${lcdIconWidthEm(name)}em`, height: `${LCD_ICON_EM}em`, marginRight: `${LCD_ICON_GAP_EM}em` };
  return (
    <svg className={styles.lcdIcon} viewBox={`0 0 ${p.w} 10`} style={size}>
      <path d={p.d} />
    </svg>
  );
}

/** Ce que l'afficheur dessine d'une ligne (`lcdDrawn`, ou un morceau de `lcdSlice`) : son pictogramme, puis le texte. */
function Ink({ ink }: { ink: LcdInk }) {
  return (
    <>
      {ink.icon !== null && <Pictogram name={ink.icon} />}
      {ink.text}
    </>
  );
}

/**
 * Un texte de l'afficheur : le dessin, caché aux lecteurs d'écran ; à côté, hors de la vue, le texte d'origine. `fitEm` :
 * la place d'un texte qui ne défile pas (le nom de la télé) ; trop long, il est coupé aux mots entiers (`lcdFitWords`).
 */
function LcdText({ text, fitEm }: { text: string; fitEm?: number }) {
  return (
    <>
      <span aria-hidden="true"><Ink ink={lcdDrawn(fitEm === undefined ? text : lcdFitWords(text, fitEm))} /></span>
      <span className={styles.lcdSpoken}>{text}</span>
    </>
  );
}

/** La place du nom de la télé sur la ligne 1, en em : la même pour tous les écrans (la mise en page est dans la plaque). */
const DEVICE_EM = lcdDeviceEm(suivi.afficheur);
/** La fenêtre de l'annonce (§ 8.2) : ses cases, et sa largeur en em de son texte (ANNOUNCE_CQH). */
const ANNOUNCE_CELLS = announceCells(suivi.afficheur);
const ANNOUNCE_WINDOW_EM = ANNOUNCE_CELLS * LCD_CELL_EM;

/**
 * L'annonce de l'écran en grand affiché (§ 8.2) ; `shown` : l'écran de la télécommande et sa première ligne (null :
 * autre chose à l'afficheur). Elle part à l'arrivée de l'écran et repart quand l'écran ou sa première ligne change
 * (announceFor) ; un appui (`presses`) ou « moins de mouvement » donnent l'écran complet (announceView). La page ne se
 * réveille qu'aux pas, par une minuterie (announceNextAt), et, revenue au premier plan, montre l'image du temps écoulé.
 */
function useAnnounce(shown: { screen: RemoteScreen; first: string } | null, presses: number, reducedMotion: boolean): AnnounceFrame {
  const [run, setRun] = useState<{ announce: Announce | null; now: number }>({ announce: null, now: 0 });
  const screen = shown?.screen ?? null;
  const first = shown?.first ?? null;
  // L'arrivée est datée avant la première peinture : le défilement part de la vitre vide, jamais de l'écran complet.
  useLayoutEffect(() => {
    const at = Date.now();
    setRun((r) => {
      const announce = announceFor(r.announce, screen === null || first === null ? null : { screen, first }, at, presses);
      return announce === r.announce ? r : { announce, now: at };
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- les appuis se comptent à l'arrivée de l'écran, pas après
  }, [screen, first]);

  const { announce } = run;
  const done = announce === null || reducedMotion || presses !== announce.presses;
  useEffect(() => {
    if (announce === null || done) return;
    let timer: number | undefined;
    const schedule = () => {
      const t = Date.now();
      const next = announceNextAt(announce.first, t - announce.at, ANNOUNCE_CELLS);
      if (next !== null) timer = window.setTimeout(tick, Math.max(1, announce.at + next - t));
    };
    const tick = () => {
      setRun((r) => (r.announce === announce ? { announce, now: Date.now() } : r));
      schedule();
    };
    schedule();
    // Une minuterie retardée en arrière-plan : au retour de la page, l'image du temps écoulé (finie si elle devait l'être).
    const onVisible = () => {
      if (document.visibilityState !== 'visible') return;
      window.clearTimeout(timer);
      tick();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [announce, done]);

  return announceView(announce, { now: run.now, presses, cells: ANNOUNCE_CELLS, reducedMotion });
}

/**
 * Un écran en grand (§ 8 ter) : ses lignes centrées, chacune à sa taille (endView) ; la ligne qui nomme la touche à
 * presser clignote lentement, et deux fois avec la diode sur une touche sans effet (`flash`) : l'éclair REMPLACE alors
 * le clignotement lent (une clé par éclair le relance) — imbriqués, leurs opacités se multiplieraient, et un appui tombé
 * dans la phase basse ne se verrait pas. À son arrivée, sa première ligne défile d'abord par cases (`frame`), seule, à
 * ANNOUNCE_CQH, dans une fenêtre centrée de ANNOUNCE_CELLS cases : la logique n'y met que des caractères entiers, déjà
 * écrits par la police (lcdGlyphs). Les lecteurs d'écran ont l'écran complet dès l'arrivée, accents compris, jamais les
 * pas du défilement. Le titre du film qui ne tient pas à son plancher (`scroll`, bigLcdSizes) défile en boucle comme
 * celui de la lecture (LcdScroll), figé par « moins de mouvement ».
 */
function BigLcd({ view, frame, flash, reducedMotion }: { view: BigLcdView; frame: AnnounceFrame; flash: DiodeState; reducedMotion: boolean }) {
  const flashing = flash.mode === 'blink';
  return (
    <div className={styles.lcdAsk}>
      {view.lines.map((line) => (
        <span key={`dit-${line.text}`} className={styles.lcdSpoken}>{line.text}</span>
      ))}
      {frame.phase === 'scroll' && (
        <span aria-hidden="true" className={styles.lcdAnnounce} style={{ fontSize: `${ANNOUNCE_CQH}cqh`, width: `${ANNOUNCE_WINDOW_EM}em`, paddingRight: `${frame.padEm}em` }}>
          {frame.shown}
        </span>
      )}
      {frame.phase === 'full' && view.lines.map((line) => line.scroll ? (
        // Toute la largeur utile pour défiler ; le texte entier est déjà dit aux lecteurs d'écran, plus haut.
        <span key={line.text} aria-hidden="true" className={`${styles.lcdAskLine} ${styles.lcdBigScroll}`} style={{ fontSize: `${line.cqh}cqh` }}>
          <LcdScroll className={styles.lcdBigTitle} text={line.text} mode={reducedMotion ? 'still' : 'loop'} />
        </span>
      ) : (
        <span
          key={line.blink && flashing ? `${line.text}:${flash.seq}` : line.text}
          aria-hidden="true"
          className={`${styles.lcdAskLine}${line.blink ? ` ${flashing ? styles.lcdFlash : styles.lcdBlink}` : ''}`}
          style={{ fontSize: `${line.cqh}cqh` }}
        >
          <Ink ink={lcdDrawn(line.text)} />
        </span>
      ))}
    </div>
  );
}

/**
 * Une ligne de l'afficheur qui défile quand son texte est plus large qu'elle (§ 8.1) : le titre en va-et-vient (`loop`,
 * figé par « moins de mouvement » : `still`), un message une fois (`once`), gardé affiché le temps de le lire
 * (`onNeed`). Elle avance d'un caractère entier à la fois et ne montre que des caractères entiers (`lcdSlice`), au rythme
 * du glissement d'avant (`lcdScroll`, `lcdScrollAt`). Mesurée dans la plaque, donc en pixels de l'image ; le texte
 * d'origine des lecteurs d'écran reste entier, à côté.
 */
function LcdScroll({ text, className, mode, onNeed }: { text: string; className: string; mode: LcdScrollMode; onNeed?: (ms: number) => void }) {
  const box = useRef<HTMLSpanElement>(null);
  // La fenêtre en em et la taille du texte en pixels de l'image, mesurées ; null avant la première mesure.
  const [frame, setFrame] = useState<{ windowEm: number; fontPx: number } | null>(null);
  const [step, setStep] = useState(0);
  const need = useRef(onNeed);
  useLayoutEffect(() => {
    need.current = onNeed;
  });

  useLayoutEffect(() => {
    const b = box.current;
    if (!b) return;
    const measure = () => {
      const fontPx = parseFloat(getComputedStyle(b).fontSize);
      if (!(fontPx > 0)) return;
      // Un pixel de moins : clientWidth est arrondi à l'entier, et un caractère ne doit jamais toucher le bord.
      const windowEm = Math.max(0, b.clientWidth - 1) / fontPx;
      setFrame((f) => (f !== null && f.windowEm === windowEm && f.fontPx === fontPx ? f : { windowEm, fontPx }));
    };
    measure();
    // La place du titre suit celle du nom de la télé, qui change quand la police arrive : on remesure.
    const observer = new ResizeObserver(measure);
    observer.observe(b);
    return () => observer.disconnect();
  }, []);

  const ink = useMemo(() => lcdDrawn(text), [text]);
  const steps = frame === null ? 0 : lcdScrollStepCount(ink, frame.windowEm);
  const overflowPx = frame === null || steps === 0 ? 0 : (lcdWidthEm(text) - frame.windowEm) * frame.fontPx;
  const plan = lcdScroll(overflowPx);

  useEffect(() => {
    if (steps > 0) need.current?.(plan.totalMs);
  }, [steps, plan.totalMs]);

  // Le pas se calcule sur le temps écoulé depuis le début : un minuteur en retard ne décale pas la suite.
  useEffect(() => {
    const started = performance.now();
    let timer: number | undefined;
    const tick = () => {
      const at = lcdScrollAt(plan, steps, performance.now() - started, mode);
      setStep(at.step);
      if (Number.isFinite(at.nextMs)) timer = window.setTimeout(tick, at.nextMs);
    };
    tick();
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- le plan se lit par ses trois durées
  }, [ink, steps, mode, plan.leadMs, plan.travelMs, plan.totalMs]);

  const shown = frame === null || steps === 0 ? ink : lcdSlice(ink, Math.min(step, steps), frame.windowEm);
  return (
    <span ref={box} className={`${styles.lcdScroll} ${className}${steps > 0 ? ` ${styles.lcdScrolling}` : ''}`}>
      <span aria-hidden="true" className={styles.lcdScrollText}><Ink ink={shown} /></span>
      <span className={styles.lcdSpoken}>{text}</span>
    </span>
  );
}

export interface RetroRemoteProps {
  /** Le film du lecteur : sa location dit les versions offertes, la décision unique dit celle qui joue. */
  filmId: number;
  /** Le titre, sur la ligne 1 de l'afficheur (il défile s'il est trop long). */
  title: string;
  /** Ce que montre la télécommande (remoteScreenFor) : le film sur la télé, sa fin, l'attente, la liaison perdue, un échec. */
  screen: RemoteScreen;
  /** RETOUR, confirmé : quitter le lecteur, la télé continue. À la fin du film, RETOUR sort, et le Cast oublie le film. */
  onBack: () => void;
  /** PLAY sur un échec du Cast : le film repart sur la télé, comme « Réessayer » ou « Sur la TV » du lecteur. */
  onSendToTv: () => void;
  /** TÉLÉPHONE sur un échec du Cast, le message effacé : la lecture part ici. */
  onWatchHere: () => void;
}

/**
 * La télé joue, vient de finir, se fait attendre, ne répond plus, ou le Cast vient d'échouer : la télécommande
 * photographiée dit l'état réel et obéit une commande à la fois.
 */
export function RetroRemote({ filmId, title, screen, onBack, onSendToTv, onWatchHere }: RetroRemoteProps) {
  const cast = useStore((s) => s.cast);
  const from = useStore((s) => s.playerFrom);
  const rentals = useStore((s) => s.rentals);
  const previewRental = useStore((s) => s.previewRental);
  // L'appareil, lu comme « Sur ce téléphone » : la touche TÉLÉPHONE porte son nom (TÉLÉPHONE, ORDINATEUR, TABLETTE).
  const [here] = useState<HereVariant>(() => hereVariant(readHereLabel()));
  // La location de ce film (ses adresses disent les versions offertes, et s'il est déjà rembobiné), relue quand les
  // locations changent.
  const rental = useMemo(
    () => useStore.getState().getRental(filmId),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- lues par getRental sur l'état complet
    [filmId, rentals, previewRental],
  );
  const rewindClaimed = !!rental?.rewindClaimed;
  const { offer, version } = usePlayerVersion(filmId, rental?.streamingUrls);
  const night = useNightMode();
  const layers = nightLayers(night.phase);
  // La fin du film (§ 8 ter) : REW rembobine pour un crédit, RETOUR sort ; ses touches passent par elle.
  const end = useRemoteEnd({ filmId, active: screen === 'ended', rewindClaimed, onBack });
  const keys = useRemoteKeys({
    filmId, onBack, onSendToTv, onWatchHere, screen, here, version, offer, onLight: night.toggle, end: screen === 'ended' ? end : null,
  });

  const root = useRef<HTMLDivElement>(null);
  const box = useBoxSize(root);
  const fit = box === null ? null : fitRemote({ w: W, h: H, zoneTop: suivi.zoneUtile.haut, zoneBottom: suivi.zoneUtile.bas }, box);

  const lamps = lampsOn({ version, muted: cast.muted });
  // La ligne 3 du film : le message d'une touche ou d'un avis, sinon « CHARGEMENT DE LA … » pendant un changement de
  // version (§ 6.5).
  const shown = screen === 'film' ? lcdMessage({ message: keys.message, swap: cast.swap }) : null;
  // L'afficheur : la question de TÉLÉPHONE ou RETOUR seule, en grand, tant qu'elle est armée (§ 7) ; sinon ses trois lignes.
  // À la fin du film, ce qu'en dit endView (§ 8 ter) : un écran en grand, le rembobinage, ou sa question. Sur l'attente, la
  // liaison perdue et un échec (castScreenFor : l'échec par son avis), l'écran en grand de screenView (§ 8 ter) : jamais
  // de question, rien ne s'y confirme.
  const lcdScreen = castScreenFor({ view: castView(cast, filmId), swapping: cast.swap !== null, notice: cast.notice, filmId });
  const view = screen === 'ended' ? endView(
    end.state,
    { rewindClaimed, duration: cast.duration, now: end.now, deviceName: cast.deviceName, title },
    keys.ask,
    suivi.afficheur,
  ) : lcdScreen !== null ? screenView(lcdScreen, {
    phase: cast.phase, deviceName: cast.deviceName, title, here, calling: keys.calling,
  }, suivi.afficheur) : lcdView({
    deviceName: cast.deviceName,
    title,
    position: keys.counter ?? cast.position,
    duration: cast.duration,
    paused: cast.paused,
    halted: cast.halted,
    scan: cast.scan,
    version,
    volume: keys.volume,
    muted: cast.muted,
    message: shown?.text ?? null,
  }, keys.ask, suivi.afficheur);
  // Un écran en grand arrive en faisant défiler sa première ligne (§ 8.2) ; la question du § 7, jamais.
  const frame = useAnnounce(view.kind === 'big' ? { screen, first: view.first } : null, keys.presses, night.reducedMotion);
  const variant = suivi.images.telephone[here].fixe;
  const nightVariant = suivi.images.telephone[here].nuit;
  const rootStyle = {
    background: suivi.fond,
    '--remote-travel': `${REMOTE_TRAVEL_MS}ms`,
    '--remote-blink': `${REMOTE_BLINK_MS}ms`,
    // « Moins de mouvement » : le passage jour ↔ nuit est instantané (la phase saute aussi le fondu : nightPhase).
    '--night-fade': `${night.reducedMotion ? 0 : NIGHT_FADE_MS}ms`,
  } as CSSProperties;

  let plate = null;
  if (box !== null && fit !== null) {
    // La part visible de l'image : rognée en bas puis en haut, centrée sur le fond quand elle ne remplit pas l'écran.
    const shownW = W * fit.scale;
    const shownH = H * fit.scale - fit.cropTop - fit.cropBottom;
    const stage: CSSProperties = {
      left: `${(box.w - shownW) / 2}px`,
      top: `${Math.max(0, (box.h - shownH) / 2)}px`,
      width: `${shownW}px`,
      height: `${shownH}px`,
    };
    const scaled: CSSProperties = { width: `${W}px`, height: `${H}px`, transform: `translateY(${-fit.cropTop}px) scale(${fit.scale})` };
    const bounds = { x0: 0, y0: fit.cropTop / fit.scale, x1: W, y1: H - fit.cropBottom / fit.scale };
    const minHit = REMOTE_MIN_HIT_PX / fit.scale;
    const diodeClass = keys.diode.mode === 'on' ? ` ${styles.diodeOn}` : keys.diode.mode === 'blink' ? ` ${styles.diodeBlink}` : '';

    plate = (
      <div className={styles.stage} style={stage}>
        <div className={styles.plate} style={scaled}>
          <img className={styles.photo} src={suivi.images.fixe.releve} alt="" draggable={false} decoding="async" />
          <img className={styles.layer} style={placed(suivi.varianteTelephone)} src={variant.releve} alt="" draggable={false} decoding="async" />

          {REMOTE_KEYS.map((key) => (
            <span
              key={key}
              aria-hidden="true"
              className={`${styles.press}${keys.pressed === key ? ` ${styles.pressDown}` : ''}`}
              style={pressedStyle(key, variant.enfonce, suivi.images.fixe.enfonce)}
            />
          ))}

          {/* La nuit du rendu DOM : la paire d'images fixes de nuit en fondu par-dessus le jour ; seules les inscriptions
              luisent. Opaque une fois posée. */}
          <div className={`${styles.night}${layers.nightShown ? ` ${styles.nightOn}` : ''}`} aria-hidden="true">
            <img className={styles.photo} src={suivi.images.nuit.releve} alt="" draggable={false} decoding="async" />
            <img className={styles.layer} style={placed(suivi.varianteTelephone)} src={nightVariant.releve} alt="" draggable={false} decoding="async" />
            {REMOTE_KEYS.map((key) => (
              <span
                key={key}
                className={`${styles.press}${keys.pressed === key ? ` ${styles.pressDown}` : ''}`}
                style={pressedStyle(key, nightVariant.enfonce, suivi.images.nuit.enfonce)}
              />
            ))}
          </div>

          {/* Le relief selon l'inclinaison, le jour comme la nuit, et la touche enfoncée dans cette lumière : couvre tout
              le rendu DOM qui précède. Il change de jeu de couches avec la phase et n'apparaît que sur un rendu DOM posé. */}
          <RemoteRelief here={here} pressed={keys.pressed} set={layers.reliefSet} settled={layers.settled} />

          {/* Le voyant descend avec sa touche (`dyEnfonce`), dans le même temps qu'elle. */}
          {REMOTE_LAMPS.map((lamp) => (
            <span
              key={lamp}
              aria-hidden="true"
              className={`${styles.lamp}${lamps.has(lamp) ? ` ${styles.lampOn}` : ''}`}
              style={{ ...circle(suivi.voyants[lamp]), transform: keys.pressed === lamp ? `translateY(${suivi.touches[lamp].dyEnfonce}px)` : undefined }}
            />
          ))}

          <span key={keys.diode.seq} aria-hidden="true" className={`${styles.diode}${diodeClass}`} style={circle(suivi.diode)} />

          {/* L'afficheur : lu par les lecteurs d'écran quand il change, sauf le compteur (consultable, jamais annoncé). */}
          <div className={`${styles.lcd}${layers.nightShown ? ` ${styles.lcdNight}` : ''}`} style={placed(suivi.afficheur)} aria-live="polite" aria-atomic="false">
            <div className={styles.lcdFace}>
              {view.kind === 'ask' ? (
                // La question efface les trois lignes. Un nœud neuf par question : le lecteur d'écran la lit en entier.
                // La question reste fixe ; seule la touche à rappuyer clignote, lentement.
                <div key={view.key} className={styles.lcdAsk}>
                  <span className={styles.lcdAskLine} style={{ fontSize: `${view.questionCqh}cqh` }}><LcdText text={view.question} /></span>
                  <span className={`${styles.lcdAskLine} ${styles.lcdBlink}`} style={{ fontSize: `${view.pressCqh}cqh` }}><LcdText text={view.press} /></span>
                </div>
              ) : view.kind === 'big' ? (
                <BigLcd view={view} frame={frame} flash={keys.diode} reducedMotion={night.reducedMotion} />
              ) : (
                <>
                  {/* Entre le nom de la télé et le titre, au moins deux cases : ils ne se lisent jamais d'une traite. */}
                  <div className={styles.lcdTop} style={{ gap: `${LCD_DEVICE_GAP_CELLS * LCD_CELL_EM}em` }}>
                    <span className={styles.lcdDevice}><LcdText text={view.lines.top[0]} fitEm={DEVICE_EM} /></span>
                    <LcdScroll className={styles.lcdTitle} text={view.lines.top[1]} mode={night.reducedMotion ? 'still' : 'loop'} />
                  </div>
                  <div className={styles.lcdMiddle} role="timer" aria-live="off">
                    <span className={styles.lcdTime}>{view.lines.time}</span>
                    <span className={styles.lcdTotal}>{view.lines.total}</span>
                  </div>
                  <div className={styles.lcdBottom}>
                    {shown !== null ? (
                      <LcdScroll key={shown.key} className={styles.lcdMessage} text={view.lines.bottom[0]} mode="once" onNeed={keys.holdMessage} />
                    ) : (
                      <>
                        <span className={styles.lcdState}><LcdText text={view.lines.bottom[0]} /></span>
                        <span className={styles.lcdVersion}><LcdText text={view.lines.bottom[1]} /></span>
                        <span className={styles.lcdVolume}><LcdText text={view.lines.bottom[2]} /></span>
                      </>
                    )}
                  </div>
                </>
              )}
            </div>
          </div>

          {REMOTE_KEYS.map((key) => (
            <button
              key={key}
              aria-label={keyLabel(key, { here, from })}
              type="button"
              className={styles.key}
              style={placed(hitZone(suivi.touches[key], minHit, bounds))}
              aria-pressed={key === 'light' ? layers.nightShown : LAMP_KEYS.includes(key) ? lamps.has(key as (typeof REMOTE_LAMPS)[number]) : undefined}
              {...withTiltRequest(keys.handlers(key))}
            />
          ))}
        </div>
      </div>
    );
  }

  return (
    <div ref={root} className={styles.remote} style={rootStyle} role="group" aria-label="Télécommande de la télé">
      {plate}
    </div>
  );
}

/** Les images de la télécommande déjà demandées et décodées (une fois par page) : gardées pour que le cache les garde. */
const preloaded: HTMLImageElement[] = [];

/** Demande et décode une image d'avance ; gardée pour que le cache la garde. */
function decodeAhead(src: string): Promise<void> {
  const img = new Image();
  img.decoding = 'async';
  img.src = src;
  preloaded.push(img);
  return img.decode().catch(() => {
    // Une image qui ne se décode pas d'avance se chargera au montage : rien n'est perdu.
  });
}

/**
 * Charge et décode d'avance les images du mode en cours, puis celles de l'autre (§ 9 de la spec) : le jour, l'image fixe
 * (relevée, enfoncée) et la variante de TÉLÉPHONE de cet appareil ; la nuit, la paire de nuit et sa variante. Avec la
 * police de l'afficheur : la télécommande apparaît d'un coup, texte compris, quand la télé prend le film, et LIGHT trouve
 * l'autre mode déjà décodé. Les couches du relief, du jour comme de la nuit, ne sont jamais demandées d'avance : le
 * canevas ne charge que celles du mode en cours, à la première vraie mesure d'inclinaison (RemoteRelief), et l'image
 * fixe tient la place d'ici là. Idempotent.
 */
export function preloadRetroRemote(): void {
  if (typeof window === 'undefined' || preloaded.length > 0) return;
  try {
    // La face est déclarée par RetroRemote.module.css (@font-face) ; sans elle, la promesse rend une liste vide.
    void document.fonts?.load('1em "Afficheur 21"').catch(() => {
      // Police introuvable : l'afficheur prend la suivante de --remote-lcd-font.
    });
  } catch {
    // Navigateur sans FontFaceSet : la police se chargera à l'affichage.
  }
  const variant = suivi.images.telephone[hereVariant(readHereLabel())];
  const day = [suivi.images.fixe.releve, suivi.images.fixe.enfonce, variant.fixe.releve, variant.fixe.enfonce];
  const dark = [suivi.images.nuit.releve, suivi.images.nuit.enfonce, variant.nuit.releve, variant.nuit.enfonce];
  const night = nightAt(new Date(), readNightChoice(nightStorage())).night;
  const [first, then] = night ? [dark, day] : [day, dark];
  void Promise.all(first.map(decodeAhead)).then(() => {
    for (const src of then) void decodeAhead(src);
  });
}

/**
 * Monté par les panneaux du lecteur (CastPanels) : dès le sélecteur ou la connexion, les images se chargent — ou dès le
 * chargement, quand le film part sur une séance déjà ouverte, sans sélecteur ni connexion.
 */
export function useRetroRemotePreload(): void {
  const phase = useStore((s) => s.cast.phase);
  useEffect(() => {
    if (phase === 'choosing' || phase === 'connecting' || phase === 'loading') preloadRetroRemote();
  }, [phase]);
}
