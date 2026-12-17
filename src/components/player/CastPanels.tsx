'use client';

import { useEffect, useRef, useState } from 'react';
import { useStore } from '../../store';
import { CAST_STATUS_TIMEOUT_MS, castView } from '../../cast/cast-machine';
import { CAST_CHOOSING_TEXT, castWaitingParts, continueHereLabel } from '../../cast/cast-labels';
import { readHereLabel } from './here-label';
import { RetroRemote, useRetroRemotePreload } from './remote/RetroRemote';
import { remoteScreenFor } from './remote/remote-logic';
import styles from './CastPanels.module.css';

// Ce que le visiteur voit pendant qu'un film passe par le Cast : l'attente (sélecteur, connexion, lancement), la
// télécommande, la liaison perdue (docs/superpowers/specs/2026-11-18-cast-refonte-design.md, § 5.2 et 5.5). La
// télécommande est la télécommande rétro photographiée (remote/RetroRemote.tsx, spec 2026-12-15-telecommande-retro-design.md).
//
// Ces panneaux LISENT la tranche `cast` du magasin et DEMANDENT par ses actions : aucun état du Cast n'est tenu ici,
// et aucun n'est écrit. Le lecteur les monte par-dessus sa vidéo (tâche 6) ; `castView` dit lequel s'affiche.

export interface CastPanelsProps {
  /** Le film du lecteur : `castView` compare la machine à lui (un autre film sur la TV n'affiche rien ici). */
  filmId: number;
  /** Titre affiché sur la télécommande et sur l'écran verrouillé. */
  title: string;
  /** RETOUR de la télécommande, « Fermer » de la liaison perdue : quitter le lecteur, la TV continue. */
  onBack: () => void;
  /** Jaquette montrée sur l'écran verrouillé, si le lecteur en a une. */
  posterUrl?: string;
}

/**
 * Commandes de l'écran verrouillé et notification média d'Android, tant que la télécommande est affichée : lecture et
 * pause basculent la TV, « stop » l'arrête. Retirées dès que la télécommande disparaît.
 */
function useLockScreenControls(active: boolean, title: string, posterUrl: string | undefined): void {
  const castToggle = useStore((s) => s.castToggle);
  const castStop = useStore((s) => s.castStop);

  useEffect(() => {
    if (!active || typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
    try {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: title || 'Zone Club',
        artist: 'Zone Club',
        artwork: posterUrl ? [{ src: posterUrl, sizes: '200x300', type: 'image/jpeg' }] : [],
      });
    } catch {
      // Une affiche dont l'adresse est refusée lève ici : l'écran verrouillé s'en passe, la télécommande reste.
    }
    try {
      navigator.mediaSession.setActionHandler('play', castToggle);
      navigator.mediaSession.setActionHandler('pause', castToggle);
      navigator.mediaSession.setActionHandler('stop', castStop);
    } catch {
      // Un navigateur qui ne connaît pas une de ces actions la refuse : la télécommande de l'écran verrouillé est un
      // confort, son absence ne doit pas faire tomber le panneau.
    }
    return () => {
      try {
        navigator.mediaSession.setActionHandler('play', null);
        navigator.mediaSession.setActionHandler('pause', null);
        navigator.mediaSession.setActionHandler('stop', null);
      } catch {
        // Même refus qu'à la pose.
      }
      navigator.mediaSession.metadata = null;
    };
  }, [active, title, posterUrl, castToggle, castStop]);
}

/** Le sélecteur est ouvert, ou la télé se connecte, ou le film se lance : on attend, et on peut annuler. */
function WaitingPanel({ phase, deviceName }: { phase: 'choosing' | 'connecting' | 'loading'; deviceName: string | null }) {
  const castCancel = useStore((s) => s.castCancel);
  const parts = phase === 'choosing' ? null : castWaitingParts(phase, deviceName);

  return (
    <div className={styles.castingOverlay}>
      <div className={styles.awaitingIcon}>
        <span className={styles.awaitingRing} />
        <span className={styles.awaitingDish} role="img" aria-label="satellite">📡</span>
      </div>
      <div className={styles.castingTitle}>
        {parts === null ? (
          CAST_CHOOSING_TEXT
        ) : (
          <>
            {parts.before}
            {parts.named ? <span className={styles.awaitingDeviceName}>{parts.device}</span> : parts.device}
            <span className={styles.awaitingDots}>{parts.after}</span>
          </>
        )}
      </div>
      <button type="button" className={styles.awaitingCancelBtn} onClick={castCancel}>
        Annuler
      </button>
    </div>
  );
}

/** La TV ne répond plus (la séance serveur reste ouverte, elle joue peut-être encore) : trois issues, jamais une impasse. */
function LostPanel({ onBack }: Pick<CastPanelsProps, 'onBack'>) {
  const castRetry = useStore((s) => s.castRetry);
  const castToPhone = useStore((s) => s.castToPhone);
  const [here] = useState(readHereLabel);

  // « Réessayer » ne change rien à l'écran tant que la TV se tait : le bouton dit qu'il a entendu (aria-busy, estompé)
  // et ignore les appuis suivants, le temps que la TV ait pu répondre. Le panneau disparaît si elle répond.
  const [retrying, setRetrying] = useState(false);
  const retryTimer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(retryTimer.current), []);
  const retry = () => {
    if (retrying) return;
    setRetrying(true);
    castRetry();
    retryTimer.current = window.setTimeout(() => setRetrying(false), CAST_STATUS_TIMEOUT_MS);
  };

  return (
    <div className={styles.castingOverlay}>
      <div className={styles.castingTitle} role="alert">
        La télé ne répond plus
      </div>
      <div className={styles.lostActions}>
        <button
          type="button"
          className={`${styles.nowPlayingSecondaryBtn} ${styles.lostBtn} ${styles.lostBtnPrimary}${retrying ? ` ${styles.nowPlayingBusy}` : ''}`}
          aria-busy={retrying}
          onClick={retry}
        >
          Réessayer
        </button>
        <button type="button" className={`${styles.nowPlayingSecondaryBtn} ${styles.lostBtn}`} onClick={castToPhone}>
          {continueHereLabel(here)}
        </button>
        <button type="button" className={`${styles.nowPlayingSecondaryBtn} ${styles.lostBtn}`} onClick={onBack}>
          Fermer
        </button>
      </div>
    </div>
  );
}

/**
 * Le panneau du Cast de `filmId`, ou rien : lecteur local normal (`local`), film d'une autre TV (`other-on-tv`, le
 * lecteur montre son bandeau). La télécommande, quand remoteScreenFor le dit : la télé joue ce film, en recharge l'autre
 * version (§ 6.5 : elle reste, sans être remontée, et dit « CHARGEMENT DE LA … »), ou vient de le finir (§ 8 ter : elle
 * reste à l'écran et son afficheur parle). Toujours au même endroit : elle n'est jamais remontée entre le film et sa fin.
 */
export function CastPanels({ filmId, title, onBack, posterUrl }: CastPanelsProps) {
  const cast = useStore((s) => s.cast);
  const view = castView(cast, filmId);
  useLockScreenControls(view === 'remote', title, posterUrl);
  // Les images de la télécommande se chargent dès le sélecteur ou la connexion : elle apparaît d'un coup.
  useRetroRemotePreload();

  const screen = remoteScreenFor({ view, swapping: cast.swap !== null });
  if (screen !== null) return <RetroRemote filmId={filmId} title={title} screen={screen} onBack={onBack} />;
  switch (view) {
    // Un premier lancement garde son panneau d'attente.
    case 'loading':
    case 'choosing':
    case 'connecting':
      return <WaitingPanel phase={view} deviceName={cast.deviceName} />;
    case 'lost':
      return <LostPanel onBack={onBack} />;
    case 'remote':
    case 'ended':
    case 'local':
    case 'other-on-tv':
      return null;
  }
}
