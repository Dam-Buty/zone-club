'use client';

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties, RefObject } from 'react';
import { useStore } from '../../../store';
import { readHereLabel } from '../here-label';
import { usePlayerVersion } from '../usePlayerVersion';
import suivi from '../../../../public/telecommande/suivi.json';
import {
  REMOTE_BLINK_MS, REMOTE_KEYS, REMOTE_LAMPS, REMOTE_MIN_HIT_PX, REMOTE_TRAVEL_MS, fitRemote, hereVariant, hitZone, keyLabel,
  lampsOn, lcdLines, lcdMessage, lcdScroll,
} from './remote-logic';
import type { HereVariant, RemoteKey, RemoteRect } from './remote-logic';
import { RemoteCanvas, dayLayerUrls } from './RemoteCanvas';
import { useRemoteKeys } from './useRemoteKeys';
import type { RemoteKeyHandlers } from './useRemoteKeys';
import { askTiltPermission } from './useTiltLight';
import styles from './RetroRemote.module.css';

// La télécommande du Cast, photographiée (docs/superpowers/specs/2026-12-15-telecommande-retro-design.md, § 4 à 9.1).
// Dessous, le rendu DOM en lumière fixe : l'image « fixe » relevée rendue dans Blender (tools/telecommande/), la
// variante de TÉLÉPHONE, et la même touche reprise dans l'image « enfoncée » quand elle s'enfonce. Par-dessus, le
// canevas du jour (RemoteCanvas.tsx, § 8 bis) mélange les couches de lumière selon l'inclinaison du téléphone et peint
// lui-même la touche enfoncée ; sans WebGL ou à la perte du contexte, il se cache et le rendu DOM reprend. Au-dessus de
// tout, dessinés par la page : l'afficheur, les voyants, la diode, et une zone d'appui invisible sur chaque touche. La
// nuit vient ensuite (tâche 13).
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
 * l'image « enfoncée ». TÉLÉPHONE prend celle de la variante de l'appareil, qui couvre exactement ce rectangle.
 */
function pressedStyle(key: RemoteKey, phonePressed: string): CSSProperties {
  if (key === 'telephone') return { ...placed(suivi.varianteTelephone), backgroundImage: `url(${phonePressed})`, backgroundSize: '100% 100%' };
  const r = suivi.touches[key].repeint;
  return { ...placed(r), backgroundImage: `url(${suivi.images.fixe.enfonce})`, backgroundPosition: `${-r.x}px ${-r.y}px`, backgroundSize: `${W}px ${H}px` };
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
 * Une ligne de l'afficheur qui défile quand son texte est plus large qu'elle : le titre en boucle (`loop`), un message une
 * fois, en le gardant affiché le temps de le lire (`onNeed`). Mesurée dans la plaque, donc en pixels de l'image.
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
      <span ref={inner} className={`${styles.lcdScrollText}${motion}`} style={style}>{text}</span>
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
  const keys = useRemoteKeys({ filmId, onBack, here, version, offer });

  const root = useRef<HTMLDivElement>(null);
  const box = useBoxSize(root);
  const fit = box === null ? null : fitRemote({ w: W, h: H, zoneTop: suivi.zoneUtile.haut, zoneBottom: suivi.zoneUtile.bas }, box);

  const lamps = lampsOn({ version, muted: cast.muted });
  // La ligne 3 : le message d'une touche ou d'un avis, sinon « CHARGEMENT DE LA … » pendant un changement de version (§ 6.5).
  const shown = lcdMessage({ message: keys.message, swap: cast.swap });
  const lines = lcdLines({
    deviceName: cast.deviceName,
    title,
    position: keys.counter ?? cast.position,
    duration: cast.duration,
    paused: cast.paused,
    scan: cast.scan,
    version,
    volume: keys.volume,
    muted: cast.muted,
    message: shown?.text ?? null,
  });
  const variant = suivi.images.telephone[here].fixe;
  const rootStyle = { background: suivi.fond, '--remote-travel': `${REMOTE_TRAVEL_MS}ms`, '--remote-blink': `${REMOTE_BLINK_MS}ms` } as CSSProperties;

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
              style={pressedStyle(key, variant.enfonce)}
            />
          ))}

          {/* La lumière du jour selon l'inclinaison, et la touche enfoncée dans cette lumière : couvre ce qui précède. */}
          <RemoteCanvas here={here} pressed={keys.pressed} />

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
          <div className={styles.lcd} style={placed(suivi.afficheur)} aria-live="polite" aria-atomic="false">
            <div className={styles.lcdFace}>
              <div className={styles.lcdTop}>
                <span className={styles.lcdDevice}>{lines.top[0]}</span>
                <LcdScroll className={styles.lcdTitle} text={lines.top[1]} loop />
              </div>
              <div className={styles.lcdMiddle} role="timer" aria-live="off">
                <span className={styles.lcdTime}>{lines.time}</span>
                <span className={styles.lcdTotal}>{lines.total}</span>
              </div>
              <div className={styles.lcdBottom}>
                {shown !== null ? (
                  <LcdScroll
                    key={shown.key}
                    className={`${styles.lcdMessage}${shown.blink ? ` ${styles.lcdBlink}` : ''}`}
                    text={lines.bottom[0]}
                    onNeed={keys.holdMessage}
                  />
                ) : (
                  <>
                    <span className={styles.lcdState}>{lines.bottom[0]}</span>
                    <span className={styles.lcdVersion}>{lines.bottom[1]}</span>
                    <span className={styles.lcdVolume}>{lines.bottom[2]}</span>
                  </>
                )}
              </div>
            </div>
          </div>

          {REMOTE_KEYS.map((key) => (
            <button
              key={key}
              aria-label={keyLabel(key, { here, from })}
              type="button"
              className={styles.key}
              style={placed(hitZone(suivi.touches[key], minHit, bounds))}
              aria-pressed={LAMP_KEYS.includes(key) ? lamps.has(key as (typeof REMOTE_LAMPS)[number]) : undefined}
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

/**
 * Charge et décode d'avance l'image fixe (relevée, enfoncée), la variante de TÉLÉPHONE de cet appareil et la police de
 * l'afficheur : la télécommande apparaît d'un coup, texte compris, quand la télé prend le film. Les couches du jour
 * sont seulement demandées (cache HTTP) : le canevas les décode à son montage, et l'image fixe tient la place d'ici là.
 * Idempotent.
 */
export function preloadRetroRemote(): void {
  if (typeof window === 'undefined' || preloaded.length > 0) return;
  try {
    // La face est déclarée par RetroRemote.module.css (@font-face) ; sans elle, la promesse rend une liste vide.
    void document.fonts?.load('700 1em "Courier Prime"').catch(() => {
      // Police introuvable : l'afficheur prend la suivante de --remote-lcd-font.
    });
  } catch {
    // Navigateur sans FontFaceSet : la police se chargera à l'affichage.
  }
  const here = hereVariant(readHereLabel());
  const variant = suivi.images.telephone[here].fixe;
  for (const src of [suivi.images.fixe.releve, suivi.images.fixe.enfonce, variant.releve, variant.enfonce]) {
    const img = new Image();
    img.decoding = 'async';
    img.src = src;
    img.decode().catch(() => {
      // Une image qui ne se décode pas d'avance se chargera au montage : rien n'est perdu.
    });
    preloaded.push(img);
  }
  const layers = dayLayerUrls(here);
  for (const src of [...layers.full.releve, ...layers.full.enfonce, ...layers.phone.releve, ...layers.phone.enfonce]) {
    void fetch(src).then((r) => r.blob()).catch(() => {
      // Une couche qui n'arrive pas d'avance sera demandée par le canevas ; sans elle, l'image fixe reste.
    });
  }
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
