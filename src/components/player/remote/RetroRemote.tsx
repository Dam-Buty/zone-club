'use client';

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties, RefObject } from 'react';
import { useStore } from '../../../store';
import { readHereLabel } from '../here-label';
import { usePlayerVersion } from '../usePlayerVersion';
import suivi from '../../../../public/telecommande/suivi.json';
import {
  REMOTE_BLINK_MS, REMOTE_KEYS, REMOTE_LAMPS, REMOTE_MIN_HIT_PX, REMOTE_TRAVEL_MS, fitRemote, hereVariant, hitZone, keyLabel,
  lampsOn, lcdDrawn, lcdMessage, lcdScroll, lcdView,
} from './remote-logic';
import type { HereVariant, LcdPictogram, RemoteKey, RemoteRect } from './remote-logic';
import { NIGHT_FADE_MS, nightAt, nightLayers, readNightChoice } from './night-mode';
import { RemoteRelief } from './RemoteCanvas';
import { nightStorage, useNightMode } from './useNightMode';
import { useRemoteKeys } from './useRemoteKeys';
import type { RemoteKeyHandlers } from './useRemoteKeys';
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
// d'origine, posé à côté hors de la vue.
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

/**
 * Les pictogrammes de l'afficheur (§ 8.1), dans une boîte haute de 10 : ▶, ❚❚ et ■ repris de la maquette validée, ◀◀
 * dans le même esprit (deux triangles pointés à gauche, bout à bout). `w` : la largeur de la boîte.
 */
const PICTOGRAMS: Record<LcdPictogram, { w: number; d: string }> = {
  play: { w: 10, d: 'M1 0L9.5 5L1 10Z' },
  pause: { w: 10, d: 'M1 0H4V10H1ZM6 0H9V10H6Z' },
  stop: { w: 10, d: 'M0.5 0.5H9.5V9.5H0.5Z' },
  rewind: { w: 18, d: 'M9 0L0.5 5L9 10ZM17.5 0L9 5L17.5 10Z' },
};

/** Un pictogramme, haut de 0,72 em (.lcdIcon) : sa largeur suit sa boîte. */
function Pictogram({ name }: { name: LcdPictogram }) {
  const p = PICTOGRAMS[name];
  return (
    <svg className={styles.lcdIcon} viewBox={`0 0 ${p.w} 10`} style={{ width: `${(p.w * 0.072).toFixed(3)}em` }}>
      <path d={p.d} />
    </svg>
  );
}

/** Ce que l'afficheur dessine d'un texte (`lcdDrawn`) : son pictogramme de tête, puis ce que la police écrit. */
function LcdInk({ text }: { text: string }) {
  const drawn = lcdDrawn(text);
  return (
    <>
      {drawn.icon !== null && <Pictogram name={drawn.icon} />}
      {drawn.text}
    </>
  );
}

/** Un texte de l'afficheur : le dessin, caché aux lecteurs d'écran ; à côté, hors de la vue, le texte d'origine. */
function LcdText({ text }: { text: string }) {
  return (
    <>
      <span aria-hidden="true"><LcdInk text={text} /></span>
      <span className={styles.lcdSpoken}>{text}</span>
    </>
  );
}

/**
 * Une ligne de l'afficheur qui défile quand son texte est plus large qu'elle : le titre en boucle (`loop`), un message une
 * fois, en le gardant affiché le temps de le lire (`onNeed`). Mesurée dans la plaque, donc en pixels de l'image. Seul le
 * dessin défile ; le texte d'origine des lecteurs d'écran reste à côté, hors de la mesure.
 */
function LcdScroll({ text, className, loop = false, onNeed }: { text: string; className: string; loop?: boolean; onNeed?: (ms: number) => void }) {
  const box = useRef<HTMLSpanElement>(null);
  const inner = useRef<HTMLSpanElement>(null);
  const [overflow, setOverflow] = useState(0);
  const need = useRef(onNeed);
  useLayoutEffect(() => {
    need.current = onNeed;
  });

  useLayoutEffect(() => {
    const b = box.current;
    const t = inner.current;
    if (!b || !t) return;
    const measure = () => {
      const over = Math.max(0, t.scrollWidth - b.clientWidth);
      setOverflow(over);
      if (over > 0) need.current?.(lcdScroll(over).totalMs);
    };
    measure();
    // La police arrive parfois après le premier rendu : la largeur du texte change, on remesure.
    const observer = new ResizeObserver(measure);
    observer.observe(b);
    observer.observe(t);
    return () => observer.disconnect();
  }, [text]);

  const scroll = lcdScroll(overflow);
  const style = overflow > 0
    ? ({ '--lcd-shift': `${-overflow}px`, '--lcd-lead': `${scroll.leadMs}ms`, '--lcd-travel': `${scroll.travelMs}ms`, '--lcd-total': `${scroll.totalMs}ms` } as CSSProperties)
    : undefined;
  const motion = overflow > 0 ? ` ${loop ? styles.lcdLoop : styles.lcdOnce}` : '';
  return (
    <span ref={box} className={`${styles.lcdScroll} ${className}`}>
      <span ref={inner} aria-hidden="true" className={`${styles.lcdScrollText}${motion}`} style={style}><LcdInk text={text} /></span>
      <span className={styles.lcdSpoken}>{text}</span>
    </span>
  );
}

export interface RetroRemoteProps {
  /** Le film du lecteur : sa location dit les versions offertes, la décision unique dit celle qui joue. */
  filmId: number;
  /** Le titre, sur la ligne 1 de l'afficheur (il défile s'il est trop long). */
  title: string;
  /** RETOUR, confirmé : quitter le lecteur, la télé continue. */
  onBack: () => void;
}

/** La télé joue : la télécommande photographiée dit son état réel et obéit une commande à la fois. */
export function RetroRemote({ filmId, title, onBack }: RetroRemoteProps) {
  const cast = useStore((s) => s.cast);
  const from = useStore((s) => s.playerFrom);
  const rentals = useStore((s) => s.rentals);
  const previewRental = useStore((s) => s.previewRental);
  // L'appareil, lu comme « Sur ce téléphone » : la touche TÉLÉPHONE porte son nom (TÉLÉPHONE, ORDINATEUR, TABLETTE).
  const [here] = useState<HereVariant>(() => hereVariant(readHereLabel()));
  // La location de ce film (ses adresses disent les versions offertes), relue quand les locations changent.
  const urls = useMemo(
    () => useStore.getState().getRental(filmId)?.streamingUrls,
    // eslint-disable-next-line react-hooks/exhaustive-deps -- lues par getRental sur l'état complet
    [filmId, rentals, previewRental],
  );
  const { offer, version } = usePlayerVersion(filmId, urls);
  const night = useNightMode();
  const layers = nightLayers(night.phase);
  const keys = useRemoteKeys({ filmId, onBack, here, version, offer, onLight: night.toggle });

  const root = useRef<HTMLDivElement>(null);
  const box = useBoxSize(root);
  const fit = box === null ? null : fitRemote({ w: W, h: H, zoneTop: suivi.zoneUtile.haut, zoneBottom: suivi.zoneUtile.bas }, box);

  const lamps = lampsOn({ version, muted: cast.muted });
  // La ligne 3 : le message d'une touche ou d'un avis, sinon « CHARGEMENT DE LA … » pendant un changement de version (§ 6.5).
  const shown = lcdMessage({ message: keys.message, swap: cast.swap });
  // L'afficheur : la question de TÉLÉPHONE ou RETOUR seule, en grand, tant qu'elle est armée (§ 7) ; sinon ses trois lignes.
  const view = lcdView({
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
              ) : (
                <>
                  <div className={styles.lcdTop}>
                    <span className={styles.lcdDevice}><LcdText text={view.lines.top[0]} /></span>
                    <LcdScroll className={styles.lcdTitle} text={view.lines.top[1]} loop />
                  </div>
                  <div className={styles.lcdMiddle} role="timer" aria-live="off">
                    <span className={styles.lcdTime}>{view.lines.time}</span>
                    <span className={styles.lcdTotal}>{view.lines.total}</span>
                  </div>
                  <div className={styles.lcdBottom}>
                    {shown !== null ? (
                      <LcdScroll key={shown.key} className={styles.lcdMessage} text={view.lines.bottom[0]} onNeed={keys.holdMessage} />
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
