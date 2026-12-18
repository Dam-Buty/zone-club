// Les ordres à la télé, sans état de module (extrait de cast-service.ts, qui garde tout ce qui lit ou écrit l'état de
// la page : `state`, `media`, `sdk`, minuteurs, files). Chaque fonction reçoit ce dont elle a besoin : la cible
// (`TvTarget`) et l'accusé (`TvAck`) viennent du service.
//
// Imports avec l'extension : Node charge ce fichier tel quel devant un faux SDK (tests/domain/cast-service.test.mjs).

import type { CastCommand } from './cast-machine.ts';
import { mediaStatusEvent } from './cast-wire.ts';
import type { CastLoadData, CastMediaLike } from './cast-wire.ts';
import type { CafCastSession, CafChromeCast, CafLoadRequest, CafMedia, CafTextTrackStyle } from './cast-sdk.ts';

/** Ce que le service tient de la TV à l'instant de l'ordre. `session` peut être une lecture à la demande. */
export interface TvTarget {
  media: CafMedia | null;
  session: CafCastSession | null;
  chromeCast: CafChromeCast | null;
}

/** Un accusé par ordre : le premier verdict compte (voir commandAck dans le service). */
export interface TvAck {
  done(): void;
  failed(): void;
}

/**
 * Trace de recette, inerte tant que personne ne pose `window.__castTrace = []` dans la console (ou par CDP) : chaque
 * pas de la machine, et ce que le SDK rend au chargement. Ni adresse ni contenu d'événement : des noms et des numéros.
 * C'est elle qui a montré, sur le Pixel, où la réalité du SDK quittait nos hypothèses (voir l'en-tête du service).
 */
function traceSink(): unknown[] | null {
  const sink = (globalThis as { __castTrace?: unknown }).__castTrace;
  return Array.isArray(sink) ? sink : null;
}

export function trace(what: string, detail?: () => unknown): void {
  traceSink()?.push({ at: new Date().toISOString().slice(11, 23), what, detail: detail?.() });
}

export function deviceNameOf(session: CafCastSession | null): string | null {
  try {
    return session?.getCastDevice()?.friendlyName || null;
  } catch {
    return null;                                     // l'événement part sans nom d'appareil
  }
}

/** Pour la trace : l'état de l'objet média de la séance au moment où le chargement se dit réglé. */
export function mediaStateOf(session: CafCastSession): string {
  try {
    return session.getMediaSession()?.playerState ?? 'aucun';
  } catch {
    return 'illisible';
  }
}

function textStyle(chromeCast: CafChromeCast, fontScale: number): CafTextTrackStyle {
  const style = new chromeCast.media.TextTrackStyle();
  style.fontScale = fontScale;
  return style;
}

export function buildLoadRequest(chromeCast: CafChromeCast, data: CastLoadData): CafLoadRequest {
  const m = chromeCast.media;
  const info = new m.MediaInfo(data.contentId, data.contentType);
  info.streamType = m.StreamType.BUFFERED;
  const metadata = new m.GenericMediaMetadata();
  metadata.title = data.title;
  info.metadata = metadata;
  info.customData = data.customData;
  info.textTrackStyle = textStyle(chromeCast, data.textTrackStyle.fontScale);
  // WebVTT side-loadés : le récepteur standard ne lit que les pistes texte. Déclarer des pistes impose le CORS au
  // MP4 comme au VTT (le stockage l'envoie sur les deux).
  if (data.tracks.length > 0) {
    info.tracks = data.tracks.map((t) => {
      const track = new m.Track(t.trackId, m.TrackType.TEXT);
      track.trackContentId = t.trackContentId;
      track.trackContentType = 'text/vtt';
      track.subtype = m.TextTrackType.SUBTITLES;
      track.name = t.name;
      track.language = t.language;
      track.customData = null;
      return track;
    });
  }
  const load = new m.LoadRequest(info);
  load.autoplay = data.autoplay;
  load.currentTime = data.currentTime;
  load.activeTrackIds = data.activeTrackIds;
  return load;
}

/**
 * SEND_COMMAND par la séance média (lecture, pause, saut) ou par la séance (volume, celui du récepteur). Accusé →
 * COMMAND_DONE ; refus ou exception → COMMAND_FAILED (le silence, lui, est tranché par l'accusé du service).
 */
export function sendTvCommand(
  t: TvTarget, command: CastCommand, position: number, paused: boolean, duration: number, ack: TvAck,
): void {
  const current = t.media;
  try {
    switch (command.kind) {
      case 'toggle':
        if (!current) return ack.failed();
        if (paused) current.play(null, ack.done, ack.failed);
        else current.pause(null, ack.done, ack.failed);
        return;
      case 'restart':
        seekTv(t, 0, 'pause', ack);                  // au début, en pause : le visiteur relance quand il veut
        return;
      case 'mute': {
        const session = t.session;
        if (!session) return ack.failed();
        session.setMute(command.on).then(ack.done, ack.failed);
        return;
      }
      case 'volume': {
        const session = t.session;
        if (!session) return ack.failed();
        session.setVolume(Math.min(1, Math.max(0, command.level))).then(ack.done, ack.failed);
        return;
      }
    }
  } catch {
    ack.failed();
  }
}

/**
 * Un saut sur la TV : `resume` dit ce que fait la lecture après (`play` la relance, `pause` la laisse en pause). Accusé →
 * `ack.done` ; refus ou exception → `ack.failed`.
 */
export function seekTv(t: TvTarget, position: number, resume: 'pause' | 'play', ack: TvAck): void {
  const current = t.media;
  const chromeCast = t.chromeCast;
  if (!current || !chromeCast) return ack.failed();
  try {
    const request = new chromeCast.media.SeekRequest();
    request.currentTime = position;
    request.resumeState = resume === 'play' ? chromeCast.media.ResumeState.PLAYBACK_START : chromeCast.media.ResumeState.PLAYBACK_PAUSE;
    current.seek(request, ack.done, ack.failed);
  } catch {
    ack.failed();
  }
}

/**
 * STOP de la télécommande : le média s'arrête sur la télé, qui revient à son accueil ; la séance Cast reste ouverte
 * (`chrome.cast.media.Media.stop`, avec un `StopRequest` sans paramètre). Accusé → `ack.done` ; refus, exception ou pas
 * de média → `ack.failed`.
 */
export function stopTv(t: TvTarget, ack: TvAck): void {
  const current = t.media;
  const chromeCast = t.chromeCast;
  if (!current || !chromeCast) return ack.failed();
  try {
    current.stop(new chromeCast.media.StopRequest(), ack.done, ack.failed);
  } catch {
    ack.failed();
  }
}

/** Le son est-il coupé sur la télé ? Faux quand le SDK ne sait pas (null, absent ou qui lève). */
export function sessionMuted(session: CafCastSession | null): boolean {
  try {
    return session?.isMute?.() === true;
  } catch {
    return false;
  }
}

/** Un accusé qui conclut une seule fois : le premier verdict compte, et l'échéance (`ms`) vaut un échec. */
export function timedAck(ms: number, conclude: (ok: boolean) => void): TvAck {
  let concluded = false;
  const deadline = setTimeout(() => verdict(false), ms);
  function verdict(ok: boolean): void {
    if (concluded) return;
    concluded = true;
    clearTimeout(deadline);
    conclude(ok);
  }
  return { done: () => verdict(true), failed: () => verdict(false) };
}

/**
 * Pistes et style des sous-titres sur la TV, sans recharger le film. `trackIds` : les pistes actives (`[]` les coupe,
 * `null` les laisse comme elles sont). `fontScale` : la taille du texte (`null` garde le style existant). Les deux
 * paramètres de la demande sont facultatifs dans le SDK : un paramètre absent ne change rien.
 */
export function editTvTracks(
  t: TvTarget, request: { trackIds: number[] | null; fontScale: number | null }, ack: TvAck,
): void {
  const current = t.media;
  const chromeCast = t.chromeCast;
  if (!current || !chromeCast) return ack.failed();
  try {
    const style = request.fontScale === null ? undefined : textStyle(chromeCast, request.fontScale);
    const edit = new chromeCast.media.EditTracksInfoRequest(request.trackIds ?? undefined, style);
    // Documenté avec des rappels ; selon les versions la CAF rend aussi une promesse : on accepte les deux.
    const pending = current.editTracksInfo(edit, ack.done, ack.failed);
    if (pending && typeof pending.then === 'function') pending.then(ack.done, ack.failed);
  } catch {
    ack.failed();
  }
}

/**
 * Une entrée brute du statut. Le récepteur peut omettre `media` quand il n'a pas changé : on reprend celui de la
 * séance média courante (`current`), si c'est la même.
 */
export function statusEntry(entry: unknown, current: CafMedia | null): CastMediaLike | null {
  if (typeof entry !== 'object' || entry === null) return null;
  const raw = entry as CastMediaLike & { mediaSessionId?: unknown };
  const sameMedia = current !== null && raw.mediaSessionId !== undefined && raw.mediaSessionId === current.mediaSessionId;
  if ((raw.media === undefined || raw.media === null) && sameMedia) return { ...raw, media: current?.media };
  return raw;
}

export function mediaStatusList(message: unknown): unknown[] | null {
  let data = message;
  if (typeof message === 'string') {
    try {
      data = JSON.parse(message);
    } catch {
      return null;                                   // voir l'appelant : l'échéance de la demande conclut
    }
  }
  if (typeof data !== 'object' || data === null) return null;
  const { type, status } = data as { type?: unknown; status?: unknown };
  return type === 'MEDIA_STATUS' && Array.isArray(status) ? status : null;
}

/** Rejoint une séance par son identifiant, sans fenêtre native. Faux : impossible (l'appelant conclut à la liaison perdue). */
export function askRejoin(session: CafCastSession, chromeCast: CafChromeCast | null): boolean {
  try {
    const id = session.getSessionId?.();
    if (!id || !chromeCast || typeof chromeCast.requestSessionById !== 'function') return false;
    chromeCast.requestSessionById(id);
    return true;
  } catch {
    return false;                                    // l'appelant conclut : liaison perdue
  }
}

export function keepLoop(
  loop: ReturnType<typeof setInterval> | null, wanted: boolean, ms: number, run: () => void,
): ReturnType<typeof setInterval> | null {
  if (wanted) return loop ?? setInterval(run, ms);
  if (loop !== null) clearInterval(loop);
  return null;
}
