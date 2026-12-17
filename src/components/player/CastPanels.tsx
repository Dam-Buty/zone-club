'use client';

import { useEffect } from 'react';
import { useStore } from '../../store';
import { castView } from '../../cast/cast-machine';
import { RetroRemote, useRetroRemotePreload } from './remote/RetroRemote';
import { remoteScreenFor } from './remote/remote-logic';

// Ce que le visiteur voit pendant qu'un film passe par le Cast : la télécommande rétro photographiée
// (remote/RetroRemote.tsx, spec 2026-12-15-telecommande-retro-design.md). Le film sur la télé, sa fin, et aussi l'attente
// (sélecteur, connexion, lancement), la liaison perdue et les échecs du Cast de ce film : depuis la tâche 13f (décision
// de Rusmir du 16/12, § 8 ter), son afficheur les dit en grand, avec la touche à presser, au lieu des panneaux d'avant.
//
// Ce composant LIT la tranche `cast` du magasin : aucun état du Cast n'est tenu ici, et aucun n'est écrit. Le lecteur le
// monte par-dessus sa vidéo (tâche 6) ; `castView`, puis remoteScreenFor, disent ce qui s'affiche.

export interface CastPanelsProps {
  /** Le film du lecteur : `castView` compare la machine à lui (un autre film sur la TV n'affiche rien ici). */
  filmId: number;
  /** Titre affiché sur la télécommande et sur l'écran verrouillé. */
  title: string;
  /** RETOUR de la télécommande : quitter le lecteur, la TV continue. */
  onBack: () => void;
  /** PLAY sur un échec du Cast : le film repart sur la télé, comme « Réessayer » ou « Sur la TV » du lecteur. */
  onSendToTv: () => void;
  /** TÉLÉPHONE sur un échec du Cast : le message effacé (par la télécommande), la lecture part ici. */
  onWatchHere: () => void;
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

/**
 * La télécommande du Cast de `filmId`, quand remoteScreenFor le dit — ou rien : lecteur local normal (`local`, avis qui
 * n'est pas un échec de ce film compris : la ligne du lecteur), film d'une autre TV (`other-on-tv`, le lecteur montre son
 * bandeau). Toujours au même endroit : elle n'est jamais remontée entre l'attente, le film, sa fin, la liaison perdue et
 * un échec. L'écran verrouillé ne s'arme que pendant le film sur la télé.
 */
export function CastPanels({ filmId, title, onBack, onSendToTv, onWatchHere, posterUrl }: CastPanelsProps) {
  const cast = useStore((s) => s.cast);
  const view = castView(cast, filmId);
  useLockScreenControls(view === 'remote', title, posterUrl);
  // Les images de la télécommande se chargent dès le sélecteur ou la connexion : elle apparaît d'un coup.
  useRetroRemotePreload();

  const screen = remoteScreenFor({ view, swapping: cast.swap !== null, notice: cast.notice, filmId });
  if (screen === null) return null;
  return <RetroRemote filmId={filmId} title={title} screen={screen} onBack={onBack} onSendToTv={onSendToTv} onWatchHere={onWatchHere} />;
}
