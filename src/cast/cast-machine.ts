// Machine à états du Cast (docs/superpowers/specs/2026-11-18-cast-refonte-design.md, § 5.2 et 5.2 bis).
//
// Une seule fonction pure, (état, événement) → état + effets à lancer, décide de tout ce que fait le Cast. Le
// service (cast-service.ts) traduit les rappels du SDK en événements et exécute les effets ; la tranche du
// store publie l'état ; le lecteur ne fait plus que lire et demander. Avant elle, cinq effets React et deux
// gestionnaires écrivaient le même état et se contredisaient : télécommande qui n'obéit plus (D1), attente
// sans fin (D2), délai qui court pendant le choix de l'appareil (D3), fin du film jamais vue (D4).
//
// Aucun import de valeur : Node la charge telle quelle dans les tests (tests/domain/cast-machine.test.mjs).

import type { CastScan } from './cast-scan.ts';
import { CAST_SCAN_END_MARGIN_S, nextScan, scanStepSeconds } from './cast-scan.ts';
export type { CastScan } from './cast-scan.ts';

/** Délais (ms). Aucun pendant le choix de l'appareil : le visiteur y prend le temps qu'il veut (D3). */
export const CAST_CONNECT_TIMEOUT_MS = 20000;
export const CAST_LOAD_TIMEOUT_MS = 20000;
/** Accusé d'une commande (lecture, saut, volume) attendu par le service avant de la déclarer perdue. */
export const CAST_ACK_TIMEOUT_MS = 5000;
/** Réponse à une demande de statut (GET_STATUS) ; au-delà, la liaison est perdue. */
export const CAST_STATUS_TIMEOUT_MS = 5000;
/** Cadence de surveillance : statut demandé à la TV et position envoyée au serveur. */
export const CAST_REPORT_EVERY_MS = 10000;

/** Fin sans signal FINISHED : au-delà de 95 % de la dernière durée connue, le film est vu (spec § 5.1). */
const END_RATIO = 0.95;

export type CastPhase = 'idle' | 'choosing' | 'connecting' | 'loading' | 'remote' | 'ended' | 'lost';
// `link_lost` : la séance a pris fin sans que la TV ait dit d'arrêt (Wi-Fi coupé) — elle joue peut-être encore.
// `logged_out` : le compte s'est déconnecté pendant le Cast — la TV est arrêtée, la location continue.
export type CastNotice = 'stopped_elsewhere' | 'link_lost' | 'tv_error' | 'rental_over' | 'logged_out' | 'connect_failed' | 'load_failed' | 'unavailable' | 'no_source' | 'version_failed';
export interface CastMediaRequest { url: string; title: string; startAt: number; subtitles: { id: number; url: string; language: 'fr' | 'en'; label: string }[]; activeSubtitleId: number | null; subtitleScale: number }
export interface CastState {
  phase: CastPhase;
  available: boolean | null;      // null tant que le SDK n'a pas répondu
  connected: boolean;             // séance ouverte avec un appareil
  deviceName: string | null;
  /**
   * Film demandé, joué, fini ou perdu. Au repos, seulement le film mémorisé dont le Cast court peut-être
   * encore (page rechargée), sinon null : un film arrêté ou jamais parti est oublié, pour qu'une séance
   * retrouvée plus tard n'aille pas relire sa location et annoncer un arrêt qui n'a pas eu lieu. Le message et
   * la reprise locale portent leur propre film.
   */
  filmId: number | null;
  tracked: boolean;               // faux pour une prévisualisation /admin : aucun appel serveur
  position: number; duration: number; paused: boolean; volume: number;
  muted: boolean;                 // son coupé sur la télé, lu sur son statut
  /**
   * Vrai dès que `position` a été lue sur la TV (statut) ou donnée par le serveur pour ce film. Faux après un
   * rechargement tant que ni l'une ni l'autre n'est arrivée : 0 n'y veut rien dire, et la machine n'envoie
   * alors aucune position (null) au lecteur ni au serveur.
   */
  positionKnown: boolean;
  busy: boolean;                  // une commande attend son accusé
  stopping: boolean;              // arrêt demandé : les statuts tardifs sont ignorés
  /**
   * La télécommande (ou la liaison perdue) a vu la TV sans média et relit la location : seule CETTE relecture conclut
   * (vue, arrêtée). Une relecture partie avant (SDK_READY d'une page rechargée, la séance revenue après coup) est
   * périmée quand la TV joue : elle couperait la télécommande d'un film en cours. Levé dès que la TV rejoue le film.
   */
  rentalAsked: boolean;
  // `detail` : pour `version_failed`, la version qui ne s'est pas lancée et celle qui continue (libellés de la télécommande).
  notice: { code: CastNotice; filmId: number | null; deviceName: string | null; detail?: { failed: string; kept: string } } | null;
  /** À reprendre en local. `position` null : inconnue, le lecteur reprend à la position de la location. */
  resume: { filmId: number; position: number | null; play: boolean } | null;
  /** Média demandé, gardé entre le sélecteur et le chargement ; null dès que la TV a pris le film ou au repos. */
  media: CastMediaRequest | null;
  /**
   * Changement de version (VF ↔ VO) en cours sur la télé : le film reste le même, la séance serveur aussi, seul le
   * fichier chargé change. `fallback` : la demande qui remet l'ancienne version si la nouvelle ne se charge pas — un
   * seul repli, null une fois pris ; `labels` : les noms des deux versions pour le message. Null hors d'un changement ;
   * jamais posé ailleurs qu'en `loading`. PLAY après STOP prend le même chemin (REQUEST_RELOAD) : sans repli, les deux
   * noms sont celui de la version rechargée.
   */
  swap: { fallback: CastMediaRequest | null; labels: { asked: string; kept: string } } | null;
  /**
   * STOP de la télécommande, en arrêt de magnétoscope (décision de Rusmir du 15/12) : la télé a arrêté le film et revient
   * à son accueil, la séance Cast reste ouverte et la télécommande aussi (phase `remote`), `position` est la position
   * gardée au compteur. Vrai seulement en `remote`, en `lost` (la liaison tombée à l'arrêt), ou en `loading` d'un
   * changement de version : l'arrêt attend alors que l'autre fichier joue pour l'arrêter (voir onHalt).
   */
  halted: boolean;
  /**
   * Avance ou retour rapide en cours : une suite de sauts, la télé restant en pause entre deux (voir cast-scan.ts).
   * Null hors de `remote` — chaque sortie de la télécommande le remet à null. `scanSeq` : le dernier `id` donné, pour
   * qu'un défilement neuf n'en reprenne jamais un ancien (un accusé périmé ne doit pas être pris pour le bon).
   */
  scan: CastScan | null;
  scanSeq: number;
}
export type CastCommand = { kind: 'toggle' } | { kind: 'volume'; level: number } | { kind: 'restart' } | { kind: 'mute'; on: boolean };
export type CastEvent =
  // `deviceName` : celui de la séance reprise avant SDK_READY (page rechargée), que la machine n'a pas entendue.
  | { type: 'SDK_READY'; hasSession: boolean; deviceName: string | null; rememberedFilmId: number | null } | { type: 'SDK_UNAVAILABLE' }
  | { type: 'REQUEST_CAST'; filmId: number; tracked: boolean; media: CastMediaRequest }
  // Autre version du film que la télé joue : la télé recharge `media` à la même seconde, `fallback` remet l'ancienne.
  | { type: 'REQUEST_VERSION'; filmId: number; media: CastMediaRequest; fallback: CastMediaRequest; labels: { asked: string; kept: string } }
  // PLAY après STOP : la télé recharge le film arrêté, `media` dans la version retenue, à la position gardée ; `label` la nomme.
  | { type: 'REQUEST_RELOAD'; filmId: number; media: CastMediaRequest; label: string }
  | { type: 'PICKER_CANCELLED' } | { type: 'PICKER_FAILED' }
  | { type: 'SESSION_STARTING'; deviceName: string | null }
  | { type: 'SESSION_STARTED'; deviceName: string | null; resumed: boolean }
  | { type: 'SESSION_ENDED' }
  | { type: 'LOAD_FAILED' }
  // `preview` : lu dans customData.preview — le média a été lancé par une prévisualisation /admin.
  | { type: 'MEDIA_STATUS'; filmId: number | null; playerState: 'PLAYING' | 'PAUSED' | 'BUFFERING' | 'IDLE'; idleReason: 'FINISHED' | 'CANCELLED' | 'INTERRUPTED' | 'ERROR' | null; position: number; duration: number; volume: number; muted: boolean; preview: boolean }
  | { type: 'NO_MEDIA' } | { type: 'STATUS_FAILED' }
  | { type: 'POSITION'; position: number }
  // `watchPosition` : la position notée par le serveur sur la location.
  | { type: 'RENTAL_STATE'; filmId: number; exists: boolean; watchProgress: number; watchPosition: number }
  // La location n'a pas pu être relue (réseau, compte déconnecté) : rien n'en est conclu.
  | { type: 'RENTAL_UNREAD'; filmId: number }
  | { type: 'RENTAL_GONE'; filmId: number }
  // Le compte se déconnecte : la location de `filmId` n'est plus à lui ici, mais elle continue.
  | { type: 'LOGGED_OUT'; filmId: number }
  | { type: 'COMMAND'; command: CastCommand }
  // Touche d'avance (1) ou de retour (-1) rapide ; `at` : l'horloge (ms) donnée par le service, la machine ne la lit jamais.
  | { type: 'SCAN'; direction: 1 | -1; at: number }
  | { type: 'SCAN_STEP_DONE'; id: number; at: number } | { type: 'SCAN_STEP_FAILED'; id: number }
  | { type: 'COMMAND_DONE' } | { type: 'COMMAND_FAILED' }
  | { type: 'TIMEOUT'; timer: 'connect' | 'load' }
  | { type: 'TICK' } | { type: 'PAGE_VISIBLE' } | { type: 'PAGE_HIDDEN' }
  | { type: 'USER_CANCEL' } | { type: 'USER_STOP' } | { type: 'USER_TO_PHONE' } | { type: 'USER_RETRY' } | { type: 'USER_DISMISS' } | { type: 'RESUME_TAKEN' }
  // STOP de la télécommande (arrêt de magnétoscope), puis l'accusé de la télé à l'ordre d'arrêt (STOP_MEDIA).
  | { type: 'USER_HALT' } | { type: 'HALT_DONE' } | { type: 'HALT_FAILED' }
  | { type: 'PLAYER_CLOSED'; filmId: number };
export type CastEffect =
  | { type: 'OPEN_PICKER' } | { type: 'LOAD_MEDIA'; filmId: number; media: CastMediaRequest }
  | { type: 'REQUEST_STATUS' } | { type: 'SEND_COMMAND'; command: CastCommand; position: number; paused: boolean }
  | { type: 'STOP_AND_END_SESSION' }
  // La télé arrête le film, la séance reste ouverte (STOP de la télécommande) ; accusé → HALT_DONE, sinon HALT_FAILED.
  | { type: 'STOP_MEDIA' }
  // Un saut du défilement : `pause` entre deux sauts, `play` au dernier.
  | { type: 'SCAN_SEEK'; id: number; position: number; resume: 'pause' | 'play' }
  | { type: 'START_TIMER'; timer: 'connect' | 'load'; ms: number } | { type: 'CLEAR_TIMER'; timer: 'connect' | 'load' }
  | { type: 'SERVER_OPEN'; filmId: number; position: number; duration: number | null }
  | { type: 'SERVER_REPORT'; filmId: number; position: number; duration: number | null }
  | { type: 'SERVER_CLOSE'; filmId: number; position: number | null; finished: boolean }
  | { type: 'READ_RENTAL'; filmId: number } | { type: 'REMEMBER_FILM'; filmId: number | null };
export type CastView = 'local' | 'choosing' | 'connecting' | 'loading' | 'remote' | 'ended' | 'lost' | 'other-on-tv';

export const initialCastState: CastState = {
  phase: 'idle', available: null, connected: false, deviceName: null, filmId: null,
  // Le suivi est fixé par la demande faite ici, ou, pour un film retrouvé sur la TV, par son média
  // (`preview`). Un film mémorisé est toujours suivi : seul un film suivi est mémorisé.
  tracked: true,
  position: 0, duration: 0, paused: false, volume: 1, muted: false, positionKnown: false, busy: false, stopping: false,
  rentalAsked: false, notice: null, resume: null, media: null, swap: null, halted: false, scan: null, scanSeq: 0,
};

type Step = { state: CastState; effects: CastEffect[] };
type MediaStatus = Extract<CastEvent, { type: 'MEDIA_STATUS' }>;
type CommandEvent = Extract<CastEvent, { type: 'COMMAND' | 'COMMAND_DONE' | 'COMMAND_FAILED' }>;
type WatchEvent = Extract<CastEvent, { type: 'TICK' | 'PAGE_VISIBLE' | 'PAGE_HIDDEN' | 'USER_RETRY' }>;

export function castReduce(state: CastState, event: CastEvent): Step {
  switch (event.type) {
    case 'SDK_UNAVAILABLE': return { state: toIdle(state, { available: false }), effects: [] };
    case 'SDK_READY': return onSdkReady(state, event);
    case 'REQUEST_CAST': return onRequest(state, event);
    case 'REQUEST_VERSION': return onRequestVersion(state, event);
    case 'REQUEST_RELOAD': return onRequestReload(state, event);
    case 'PICKER_CANCELLED': return state.phase === 'choosing' ? { state: toIdle(state), effects: [] } : unchanged(state);
    // La promesse du sélecteur rejette aussi quand la séance échoue APRÈS le choix de l'appareil.
    case 'PICKER_FAILED':
      return state.phase === 'choosing' || state.phase === 'connecting' ? failRequest(state, 'connect_failed', true) : unchanged(state);
    case 'SESSION_STARTING': return onSessionStarting(state, event);
    case 'SESSION_STARTED': return onSessionStarted(state, event);
    case 'SESSION_ENDED': return onSessionEnded(state);
    case 'LOAD_FAILED': return state.phase === 'loading' ? loadFailed(state, true) : unchanged(state);
    case 'TIMEOUT': return onTimeout(state, event.timer);
    case 'MEDIA_STATUS': return onMediaStatus(state, event);
    case 'NO_MEDIA': return onNoMedia(state);
    case 'STATUS_FAILED': return onStatusFailed(state);
    // Pendant un défilement, la position est celle du saut en cours : celle du téléphone ne la ramène pas en arrière. À
    // l'arrêt, c'est la position gardée : l'horloge d'un média arrêté ne la change pas.
    case 'POSITION':
      return state.phase === 'remote' && state.scan === null && !state.halted ? { state: { ...state, position: event.position }, effects: [] } : unchanged(state);
    case 'RENTAL_STATE': return onRentalState(state, event);
    case 'RENTAL_UNREAD': return onRentalUnread(state, event.filmId);
    case 'RENTAL_GONE': return onRentalGone(state, event.filmId, 'rental_over');
    case 'LOGGED_OUT': return onRentalGone(state, event.filmId, 'logged_out');
    case 'COMMAND': case 'COMMAND_DONE': case 'COMMAND_FAILED': return onCommand(state, event);
    case 'SCAN': return onScan(state, event.direction, event.at);
    case 'SCAN_STEP_DONE': return onScanStepDone(state, event.id, event.at);
    case 'SCAN_STEP_FAILED': return onScanStepFailed(state, event.id);
    case 'TICK': case 'PAGE_VISIBLE': case 'PAGE_HIDDEN': case 'USER_RETRY': return onWatch(state, event);
    case 'USER_CANCEL': return onCancel(state);
    case 'USER_STOP': return leaveTv(state, false);
    case 'USER_TO_PHONE': return leaveTv(state, true);
    case 'USER_HALT': return onHalt(state);
    case 'HALT_DONE': case 'HALT_FAILED': return onHaltAck(state, event.type === 'HALT_DONE');
    case 'USER_DISMISS': return onDismiss(state);
    case 'RESUME_TAKEN': return { state: { ...state, resume: null }, effects: [] };
    case 'PLAYER_CLOSED': return onPlayerClosed(state, event.filmId);
  }
}

/**
 * Ce que le lecteur de `filmId` doit montrer. `other-on-tv` : la TV est prise (ou en passe de l'être) par un
 * autre film — lecteur local normal, avec le bandeau « … est en cours sur … ».
 */
export function castView(state: CastState, filmId: number | null): CastView {
  if (state.phase === 'idle') return 'local';
  if (filmId !== null && state.filmId === filmId) return state.phase;
  switch (state.phase) {
    case 'connecting': case 'loading': case 'remote': case 'lost': return 'other-on-tv';
    // Le sélecteur n'a encore rien mis sur la TV ; un film terminé ne l'occupe plus.
    case 'choosing': case 'ended': return 'local';
  }
}

/**
 * La machine attend encore la TV ou le serveur pour `filmId`, le film mémorisé d'une page rechargée (`remembered` :
 * `lastCastFilmId`) : SDK pas encore prêt, statut demandé à la TV, ou location en relecture. `castView` dit alors
 * `local`, mais la TV joue peut-être ce film : tant que c'est vrai, sa vidéo d'ici ne part pas d'elle-même (B9).
 * L'attente est bornée : le SDK se charge en 8 s au plus (puis `available` est connu), la TV répond ou se tait en
 * CAST_STATUS_TIMEOUT_MS, une relecture se règle en 10 s (RENTAL_STATE, ou RENTAL_UNREAD qui lève l'attente).
 */
export function castPending(state: CastState, filmId: number | null, remembered: number | null): boolean {
  if (filmId === null || state.phase !== 'idle') return false;
  // SDK pas encore prêt : la machine ne connaît pas encore le film mémorisé, le magasin si.
  if (state.available === null) return remembered === filmId;
  // Au repos, un film n'est gardé que s'il est mémorisé et que la TV ou le serveur n'a pas encore dit où il en est.
  return state.filmId === filmId;
}

/** Film à signaler par la puce, lecteur fermé : la TV le joue, ne répond plus, ou vient de le finir. */
export function castOwnsFilm(state: CastState): number | null {
  switch (state.phase) {
    case 'remote': case 'lost': case 'ended': return state.filmId;
    case 'idle': case 'choosing': case 'connecting': case 'loading': return null;
  }
}

// ---------------------------------------------------------------------------------------------------------
// Briques communes
// ---------------------------------------------------------------------------------------------------------

const unchanged = (state: CastState): Step => ({ state, effects: [] });
const durationOrNull = (duration: number): number | null => (duration > 0 ? duration : null);
const nearEnd = (state: CastState): boolean => state.duration > 0 && state.position >= END_RATIO * state.duration;
/** Position à transmettre (reprise locale, clôture serveur) : null quand la machine n'en connaît aucune. */
const knownPosition = (state: CastState): number | null => (state.positionKnown ? state.position : null);

/**
 * À poser dans le même pas que STOP_AND_END_SESSION : la séance se ferme. Plus connectée, une nouvelle
 * demande repasse par le sélecteur au lieu de charger sur une séance mourante ; arrêt demandé, les statuts
 * tardifs de l'ancien média n'ouvrent rien.
 */
const closingSession = { connected: false, stopping: true } satisfies Partial<CastState>;

/** Effets serveur (SERVER_*, READ_RENTAL, REMEMBER_FILM) : jamais pour une prévisualisation /admin. */
function ifTracked(state: CastState, ...effects: CastEffect[]): CastEffect[] {
  return state.tracked ? effects : [];
}

function clearTimerOf(phase: CastPhase): CastEffect[] {
  if (phase === 'connecting') return [{ type: 'CLEAR_TIMER', timer: 'connect' }];
  if (phase === 'loading') return [{ type: 'CLEAR_TIMER', timer: 'load' }];
  return [];
}

/** Retour au repos : le film y est oublié (voir `CastState.filmId`), aucune commande ni relecture n'attend plus. */
function toIdle(state: CastState, patch: Partial<CastState> = {}): CastState {
  return { ...state, phase: 'idle', filmId: null, media: null, busy: false, rentalAsked: false, swap: null, halted: false, scan: null, ...patch };
}

function load(filmId: number, media: CastMediaRequest): CastEffect[] {
  return [{ type: 'LOAD_MEDIA', filmId, media }, { type: 'START_TIMER', timer: 'load', ms: CAST_LOAD_TIMEOUT_MS }];
}

/** Ce que dit un statut de lecture. Une durée absente (0) ne remplace pas la dernière connue du même film. */
function tvFields(state: CastState, e: MediaStatus, sameFilm: boolean): Pick<CastState, 'position' | 'positionKnown' | 'duration' | 'paused' | 'volume' | 'muted'> {
  return {
    position: e.position,
    positionKnown: true,
    duration: e.duration > 0 ? e.duration : sameFilm ? state.duration : 0,
    paused: e.playerState === 'PAUSED',
    volume: e.volume,
    muted: e.muted === true,                                      // les statuts d'avant ne le portent pas
  };
}

// ---------------------------------------------------------------------------------------------------------
// Issues : les arrivées que plusieurs événements partagent
// ---------------------------------------------------------------------------------------------------------

/** Lancement raté (appareil injoignable, film refusé, délai dépassé) : repos, message et « Réessayer ». */
function failRequest(state: CastState, code: 'connect_failed' | 'load_failed', clearTimer: boolean): Step {
  return {
    state: toIdle(state, { notice: { code, filmId: state.filmId, deviceName: state.deviceName } }),
    effects: clearTimer ? clearTimerOf(state.phase) : [],
  };
}

/**
 * Chargement raté (refus de la TV ou délai dépassé). Un changement de version a droit à un seul repli : l'ancienne
 * version est rechargée et le visiteur en est prévenu ; au second échec, ou sans changement, le film est abandonné.
 */
function loadFailed(state: CastState, clearTimer: boolean): Step {
  const swap = state.swap;
  if (swap === null) return failRequest(state, 'load_failed', clearTimer);
  const filmId = state.filmId;
  // STOP pendant le changement : rien ne joue, c'est l'arrêt demandé — pas de repli, la télécommande reste à l'arrêt.
  // La séance tombée entre-temps (SESSION_ENDED, puis LOAD_FAILED) : liaison perdue, comme en télécommande.
  if (state.halted && filmId !== null) {
    const timer = clearTimer ? clearTimerOf(state.phase) : [];
    if (!state.connected) {
      const lost = interrupted(state, filmId, 'link_lost', knownPosition(state));
      return { state: lost.state, effects: [...timer, ...lost.effects] };
    }
    return { state: { ...state, phase: 'remote', media: null, swap: null, scan: null, busy: false }, effects: timer };
  }
  if (swap.fallback !== null && filmId !== null) {
    // Le délai repart avec le repli (START_TIMER) : aucun CLEAR_TIMER entre les deux.
    return {
      state: {
        ...state, media: swap.fallback, swap: { ...swap, fallback: null },
        notice: { code: 'version_failed', filmId, deviceName: state.deviceName, detail: { failed: swap.labels.asked, kept: swap.labels.kept } },
      },
      effects: load(filmId, swap.fallback),
    };
  }
  // Le repli a échoué aussi (ou le rechargement de PLAY après STOP, qui n'en a pas) : plus rien ne joue ; la séance
  // serveur est close, la reprise locale se fait en pause.
  const failed = failRequest(state, 'load_failed', clearTimer);
  if (filmId === null) return failed;
  return {
    state: { ...failed.state, resume: { filmId, position: knownPosition(state), play: false } },
    effects: [...failed.effects, ...ifTracked(state, { type: 'SERVER_CLOSE', filmId, position: knownPosition(state), finished: false }, { type: 'REMEMBER_FILM', filmId: null })],
  };
}

/**
 * La TV joue `filmId` : télécommande. `opening` : c'est le film qu'on vient de charger (séance serveur
 * ouverte) ; sinon on l'a retrouvé — page rechargée, liaison revenue — et on reprend son suivi.
 */
function enterRemote(state: CastState, e: MediaStatus, filmId: number, opening: boolean): Step {
  // Un film demandé ici, ou déjà le nôtre (liaison perdue puis revenue), garde son propre suivi. Un film
  // retrouvé sans demande d'ici (page rechargée, lancé ailleurs) est suivi sauf si son média se dit
  // prévisualisation — sinon un /admin rechargé suivrait l'aperçu sur une vraie location.
  const swapped = state.swap !== null;                           // même film, même séance serveur : seul le fichier change
  const ours = opening || swapped || (state.phase === 'lost' && filmId === state.filmId);
  const next: CastState = {
    ...state,
    ...tvFields(state, e, filmId === state.filmId),
    // La TV joue : une relecture de la location en route n'a plus rien à conclure (A1).
    phase: 'remote', filmId, media: null, busy: false, rentalAsked: false, swap: null, halted: false, scan: null,
    tracked: ours ? state.tracked : !e.preview,
    // Un échec annoncé ou une reprise locale de CE film ne sont plus vrais : jamais le film sur les deux écrans. Sauf le
    // repli d'un changement de version : « Le film continue en … » se lit justement une fois la télécommande revenue.
    notice: state.notice?.filmId === filmId && !swapped ? null : state.notice,
    resume: state.resume?.filmId === filmId ? null : state.resume,
  };
  const at = { filmId, position: next.position, duration: durationOrNull(next.duration) };
  const effects: CastEffect[] = opening || swapped ? [{ type: 'CLEAR_TIMER', timer: 'load' }] : [];
  effects.push(...ifTracked(next, opening ? { type: 'SERVER_OPEN', ...at } : { type: 'SERVER_REPORT', ...at }, { type: 'REMEMBER_FILM', filmId }));
  return { state: next, effects };
}

/**
 * Fin du film sur la TV (F3) : la location est vue, la séance serveur close. La durée gardée est celle d'avant
 * la remise à zéro du SDK (D4) ; la position revient à 0, comme celle de la location (100 %, position 0). Le
 * film reste mémorisé jusqu'au rembobinage ou à l'éjection : c'est lui qui fait la puce « Film terminé ». La
 * séance avec la TV reste ouverte pour le film suivant. Le repli d'un changement de version de ce film (« Le film
 * continue en VF ») n'est plus vrai : il part (`endedNotice`).
 */
function finish(state: CastState, filmId: number): Step {
  return {
    state: { ...state, phase: 'ended', position: 0, busy: false, media: null, rentalAsked: false, scan: null, notice: endedNotice(state, filmId) },
    effects: ifTracked(state, { type: 'SERVER_CLOSE', filmId, position: null, finished: true }),
  };
}

/** Le message qui survit à la fin de `filmId` : tous, sauf le repli de sa version (le film ne « continue » plus). */
function endedNotice(state: CastState, filmId: number): CastState['notice'] {
  return state.notice?.code === 'version_failed' && state.notice.filmId === filmId ? null : state.notice;
}

/**
 * Le film s'est arrêté sans que le visiteur le demande ici : télécommande de la TV, notification d'Android,
 * menu Cast de Chrome, erreur de lecture, séance finie. Repos avec un message, lecteur EN PAUSE à la dernière
 * position connue — le visiteur n'est peut-être plus devant son téléphone, la lecture locale n'est jamais
 * relancée d'office. `closeAt` : position notée sur la séance serveur ; null quand la nôtre est périmée ou
 * inconnue.
 */
function interrupted(state: CastState, filmId: number, code: 'stopped_elsewhere' | 'link_lost' | 'tv_error', closeAt: number | null): Step {
  return {
    state: toIdle(state, {
      notice: { code, filmId, deviceName: state.deviceName },
      resume: { filmId, position: knownPosition(state), play: false },
    }),
    effects: ifTracked(state, { type: 'SERVER_CLOSE', filmId, position: closeAt, finished: false }, { type: 'REMEMBER_FILM', filmId: null }),
  };
}

/**
 * La location a disparu (échéance, retour : « Location terminée ») ou le compte s'est déconnecté (« Vous êtes
 * déconnecté », la location continue) : la TV s'arrête, la séance se termine, le message reste. Pas de reprise
 * locale : il n'y a plus rien à reprendre ici.
 */
function rentalOver(state: CastState, filmId: number, code: 'rental_over' | 'logged_out'): Step {
  return {
    state: toIdle(state, {
      ...closingSession,
      notice: { code, filmId, deviceName: state.deviceName },
      resume: state.resume?.filmId === filmId ? null : state.resume,
    }),
    effects: [
      ...clearTimerOf(state.phase),
      { type: 'STOP_AND_END_SESSION' },
      ...ifTracked(state, { type: 'SERVER_CLOSE', filmId, position: null, finished: false }, { type: 'REMEMBER_FILM', filmId: null }),
    ],
  };
}

// ---------------------------------------------------------------------------------------------------------
// SDK, demande et séance
// ---------------------------------------------------------------------------------------------------------

function onSdkReady(state: CastState, e: Extract<CastEvent, { type: 'SDK_READY' }>): Step {
  if (state.phase !== 'idle') return unchanged(state);
  // Le film mémorisé arrive sans position : ni la TV ni le serveur n'ont encore parlé. L'appareil d'une séance reprise
  // est nommé ici : son SESSION_STARTED, arrivé avant, n'a pas atteint la machine (B1).
  const next: CastState = {
    ...state, available: true, connected: e.hasSession, deviceName: e.deviceName ?? state.deviceName,
    filmId: e.rememberedFilmId, positionKnown: false,
  };
  // Une séance reprise dit elle-même ce qu'elle joue (F2) ; sans séance, seul le serveur sait si le film
  // mémorisé a fini ou s'est arrêté pendant que la page dormait.
  if (e.hasSession) return { state: next, effects: [{ type: 'REQUEST_STATUS' }] };
  if (e.rememberedFilmId !== null) return { state: next, effects: ifTracked(next, { type: 'READ_RENTAL', filmId: e.rememberedFilmId }) };
  return { state: next, effects: [] };
}

function onRequest(state: CastState, e: Extract<CastEvent, { type: 'REQUEST_CAST' }>): Step {
  switch (state.phase) {
    case 'choosing': case 'connecting': case 'loading':
      return unchanged(state);                                  // double appui : la première demande suit son cours
    case 'remote': case 'lost':
      // Le même film à l'arrêt (STOP) n'est plus sur la télé : il repart, sur la séance ouverte.
      return e.filmId === state.filmId && !(state.phase === 'remote' && state.halted) ? unchanged(state) : startRequest(state, e);
    case 'idle': case 'ended':
      return startRequest(state, e);
  }
}

/**
 * Autre version du film joué : la télé recharge l'autre fichier à la même seconde, sur la séance ouverte — ni sélecteur,
 * ni fermeture de la séance serveur. Une demande pendant une commande en vol, un autre film ou un changement en cours
 * est ignorée.
 */
function onRequestVersion(state: CastState, e: Extract<CastEvent, { type: 'REQUEST_VERSION' }>): Step {
  // À l'arrêt, rien ne se charge : la tranche retient le choix, PLAY le rechargera (onRequestReload).
  if (state.phase !== 'remote' || e.filmId !== state.filmId || state.busy || state.halted) return unchanged(state);
  return {
    // Un message ancien de ce film (repli d'un changement précédent, erreur de la télé) n'est plus vrai : seul le repli de
    // CE changement, s'il a lieu, en posera un.
    state: {
      // Le nouveau fichier part de son `startAt` : un défilement en cours n'a plus d'objet.
      ...state, phase: 'loading', media: e.media, swap: { fallback: e.fallback, labels: e.labels }, stopping: false, scan: null,
      notice: state.notice?.filmId === e.filmId ? null : state.notice,
    },
    effects: load(e.filmId, e.media),
  };
}

/**
 * PLAY après STOP : la télé recharge le film arrêté, à la position gardée, sur la séance ouverte — le chemin d'un
 * changement de version (`swap`, la télécommande reste et dit « CHARGEMENT DE LA … »), sans repli : un échec rend la main
 * au téléphone comme un repli raté (loadFailed). Seulement à l'arrêt accusé par la télé ; un double PLAY trouve la télé
 * en `loading` et ne recharge rien. Le film qui rejoue rouvre la séance serveur par son rapport (enterRemote).
 */
function onRequestReload(state: CastState, e: Extract<CastEvent, { type: 'REQUEST_RELOAD' }>): Step {
  if (state.phase !== 'remote' || !state.halted || state.busy || e.filmId !== state.filmId) return unchanged(state);
  return {
    state: {
      ...state, phase: 'loading', halted: false, media: e.media, swap: { fallback: null, labels: { asked: e.label, kept: e.label } },
      stopping: false, scan: null, notice: state.notice?.filmId === e.filmId ? null : state.notice,
    },
    effects: load(e.filmId, e.media),
  };
}

function startRequest(state: CastState, e: Extract<CastEvent, { type: 'REQUEST_CAST' }>): Step {
  if (state.available === false) {
    return { state: { ...state, notice: { code: 'unavailable', filmId: e.filmId, deviceName: null } }, effects: [] };
  }
  const released = releaseFilm(state);
  const next: CastState = {
    ...state,
    filmId: e.filmId, tracked: e.tracked, media: e.media,
    // Position demandée, pas encore confirmée par la TV.
    position: e.media.startAt, positionKnown: false, duration: 0, paused: false, busy: false,
    stopping: false, rentalAsked: false, notice: null, resume: null, halted: false, scan: null,
  };
  // Séance déjà ouverte : chargement direct. Jamais le sélecteur sur une séance existante (fenêtre native, D7).
  if (state.connected) return { state: { ...next, phase: 'loading' }, effects: [...released, ...load(e.filmId, e.media)] };
  return { state: { ...next, phase: 'choosing' }, effects: [...released, { type: 'OPEN_PICKER' }] };
}

/** Le film que la nouvelle demande remplace : sa séance serveur est close à sa position, il n'est plus mémorisé. */
function releaseFilm(state: CastState): CastEffect[] {
  const filmId = state.filmId;
  if (filmId === null) return [];
  switch (state.phase) {
    case 'remote': case 'lost':
      return ifTracked(state, { type: 'SERVER_CLOSE', filmId, position: knownPosition(state), finished: false }, { type: 'REMEMBER_FILM', filmId: null });
    case 'ended':
      return ifTracked(state, { type: 'REMEMBER_FILM', filmId: null });
    case 'idle': case 'choosing': case 'connecting': case 'loading':
      return [];
  }
}

function onSessionStarting(state: CastState, e: Extract<CastEvent, { type: 'SESSION_STARTING' }>): Step {
  if (state.phase !== 'choosing') return unchanged(state);
  // Appareil choisi : le délai ne court qu'à partir d'ici (D3).
  return {
    state: { ...state, phase: 'connecting', deviceName: e.deviceName },
    effects: [{ type: 'START_TIMER', timer: 'connect', ms: CAST_CONNECT_TIMEOUT_MS }],
  };
}

function onSessionStarted(state: CastState, e: Extract<CastEvent, { type: 'SESSION_STARTED' }>): Step {
  const connected: CastState = { ...state, connected: true, deviceName: e.deviceName ?? state.deviceName };
  switch (state.phase) {
    case 'choosing': case 'connecting':
      if (state.filmId === null || state.media === null) return failRequest(state, 'load_failed', true);
      return {
        state: { ...connected, phase: 'loading' },
        effects: [{ type: 'CLEAR_TIMER', timer: 'connect' }, ...load(state.filmId, state.media)],
      };
    case 'idle':
      // Séance reprise (rechargement) ou ouverte ailleurs (menu Cast de Chrome) : on demande à la TV ce
      // qu'elle joue (F2). Une nouvelle séance solde l'arrêt demandé sur l'ancienne.
      return { state: { ...connected, stopping: false }, effects: [{ type: 'REQUEST_STATUS' }] };
    case 'loading': case 'remote': case 'lost': case 'ended':
      // Le SDK fait foi pour la connexion : sans elle, le Cast suivant rouvrirait le sélecteur sur une
      // séance existante (fenêtre native parasite, D7).
      return { state: connected, effects: [] };
  }
}

function onSessionEnded(state: CastState): Step {
  switch (state.phase) {
    case 'remote': case 'lost':
      if (state.filmId === null) return unchanged(state);
      // À l'arrêt (STOP), le récepteur standard se ferme de lui-même quelque temps après la fin de la lecture
      // (CastReceiverOptions.disableIdleTimeout est réservé aux applications non média) : ce n'est pas une liaison perdue.
      // Sortie calme : le film reprend ici en pause à la position gardée ; la séance serveur est déjà close (onHalt).
      if (state.halted) {
        const resume = { filmId: state.filmId, position: knownPosition(state), play: false };
        return { state: toIdle(state, { connected: false, stopping: false, resume }), effects: ifTracked(state, { type: 'REMEMBER_FILM', filmId: null }) };
      }
      // Près de la fin (95 %, même règle que l'IDLE sans raison et la séance média disparue), le récepteur qui ferme la
      // séance sans dire FINISHED est une fin de film (vraie télé, 15/12 : « liaison perdue » sur le générique) : finish.
      if (nearEnd(state)) return finish({ ...state, connected: false }, state.filmId);
      // La TV n'a pas dit d'arrêt (elle l'aurait fait par un IDLE, voir onTvIdle) : c'est la liaison qui manque.
      // Wi-Fi coupé, recette du 25/11 : la TV jouait encore une minute — « s'est arrêtée » aurait été faux.
      return interrupted({ ...state, connected: false }, state.filmId, 'link_lost', knownPosition(state));
    case 'idle': case 'choosing': case 'connecting': case 'loading': case 'ended':
      return { state: { ...state, connected: false, stopping: false }, effects: [] };
  }
}

function onTimeout(state: CastState, timer: 'connect' | 'load'): Step {
  if (timer === 'connect' && state.phase === 'connecting') return failRequest(state, 'connect_failed', false);
  if (timer === 'load' && state.phase === 'loading') return loadFailed(state, false);
  return unchanged(state);                                      // délai périmé
}

// ---------------------------------------------------------------------------------------------------------
// Ce que dit la TV
// ---------------------------------------------------------------------------------------------------------

function onMediaStatus(state: CastState, e: MediaStatus): Step {
  const filmId = e.filmId;
  const idle = e.playerState === 'IDLE';
  // Page rechargée, film mémorisé : seul « un film d'ici en lecture » dit quelque chose de neuf. Un IDLE, ou un média
  // qui n'est pas d'ici, disent que notre film n'est plus sur la TV — comme une liste vide, sinon le film mémorisé
  // restait sans suite (B8) ; la fin de CE film est une fin.
  if (state.phase === 'idle' && state.filmId !== null && (filmId === null || idle)) {
    return idle && filmId === state.filmId && e.idleReason === 'FINISHED' ? finish(state, state.filmId) : onNoMedia(state);
  }
  if (filmId === null) return unchanged(state);                // média que nous n'avons pas lancé
  if (!idle && state.stopping) return unchanged(state);         // statut tardif d'un film qu'on a arrêté
  switch (state.phase) {
    case 'loading':
      // Seul le film demandé, en lecture, conclut le chargement : l'ancien média de la TV peut encore
      // parler (IDLE « interrompu », dernier statut de lecture) avant d'être remplacé.
      // Changement de version : la séance serveur est la même, elle n'est pas rouverte.
      if (idle || filmId !== state.filmId) return unchanged(state);
      return state.halted ? haltLoaded(state, e) : enterRemote(state, e, filmId, state.swap === null);
    case 'idle':
      return idle ? unchanged(state) : enterRemote(state, e, filmId, false);
    case 'remote': case 'lost':
      if (filmId !== state.filmId) return idle ? unchanged(state) : replacedOnTv(state, e, filmId);
      // À l'arrêt (STOP), la télé à son accueil est l'arrêt demandé ici, et un statut de lecture de ce film peut dater
      // d'avant l'ordre d'arrêt : la télécommande reste à l'arrêt. Après une liaison perdue, la télé revenue à l'accueil
      // rend l'arrêt ; si elle joue ce film, la télécommande la suit.
      if (state.halted) {
        if (state.phase === 'remote') return unchanged(state);
        return idle ? { state: { ...state, phase: 'remote' }, effects: [] } : enterRemote(state, e, filmId, false);
      }
      if (idle) return onTvIdle(state, filmId, e.idleReason);
      if (state.phase === 'lost') return enterRemote(state, e, filmId, false);
      // Défilement : la position et la pause sont celles du saut en cours, pas celles d'un statut qui peut dater d'avant lui.
      return { state: { ...state, ...tvFields(state, e, true), ...(state.scan === null ? {} : { position: state.position, paused: true }), busy: false, rentalAsked: false }, effects: [] };
    case 'choosing': case 'connecting': case 'ended':
      return unchanged(state);
  }
}

function onTvIdle(state: CastState, filmId: number, reason: MediaStatus['idleReason']): Step {
  switch (reason) {
    case 'FINISHED': return finish(state, filmId);
    case 'ERROR': return interrupted(state, filmId, 'tv_error', knownPosition(state));
    case 'CANCELLED': case 'INTERRUPTED': return interrupted(state, filmId, 'stopped_elsewhere', knownPosition(state));
    // Sans raison : le repli des 95 % joue comme sur une séance média disparue (B3) — position et durée sont les
    // dernières connues, le statut IDLE ne les a pas encore remplacées.
    case null: return nearEnd(state) ? finish(state, filmId) : interrupted(state, filmId, 'stopped_elsewhere', knownPosition(state));
  }
}

/** Un autre film a pris la TV (lancé depuis un autre appareil) : le nôtre s'est arrêté, on suit le nouveau. */
function replacedOnTv(state: CastState, e: MediaStatus, filmId: number): Step {
  if (state.filmId === null) return enterRemote(state, e, filmId, false);
  const left = interrupted(state, state.filmId, 'stopped_elsewhere', knownPosition(state));
  const taken = enterRemote(left.state, e, filmId, false);
  return { state: taken.state, effects: [...left.effects, ...taken.effects] };
}

function onNoMedia(state: CastState): Step {
  const filmId = state.filmId;
  if (filmId === null) return unchanged(state);
  switch (state.phase) {
    case 'idle':
      // Film mémorisé et plus rien sur la TV : seul le serveur sait s'il a fini (fin estimée) ou non.
      return { state, effects: ifTracked(state, { type: 'READ_RENTAL', filmId }) };
    case 'remote':
      // À l'arrêt, plus de média sur la télé : c'est l'arrêt demandé (STOP).
      if (state.halted) return unchanged(state);
      // Le SDK a remis durée et position à zéro sans dire FINISHED : on juge sur les dernières connues (D4).
      return nearEnd(state) ? finish(state, filmId) : noMediaLeft(state, filmId);
    case 'lost':
      // La liaison revient, la télé est à l'accueil comme on l'a laissée : la télécommande revient à l'arrêt.
      return state.halted ? { state: { ...state, phase: 'remote' }, effects: [] } : noMediaLeft(state, filmId);
    case 'choosing': case 'connecting': case 'loading': case 'ended':
      return unchanged(state);
  }
}

/**
 * Plus de média sur la TV, fin non établie : la location dit si le film a été vu. La machine attend désormais CETTE
 * relecture (`rentalAsked`) : c'est elle, et non une plus ancienne, qui conclura.
 */
function noMediaLeft(state: CastState, filmId: number): Step {
  if (state.tracked) return { state: state.rentalAsked ? state : { ...state, rentalAsked: true }, effects: [{ type: 'READ_RENTAL', filmId }] };
  // Prévisualisation : pas de location à relire, la machine tranche avec ce qu'elle sait.
  return nearEnd(state) ? finish(state, filmId) : interrupted(state, filmId, 'stopped_elsewhere', knownPosition(state));
}

function onStatusFailed(state: CastState): Step {
  switch (state.phase) {
    case 'remote':
      // La TV ne répond plus : on le dit, sans clore la séance serveur — elle joue sans doute encore (D1).
      return { state: { ...state, phase: 'lost', scan: null }, effects: [] };
    case 'idle':
      // Page rechargée, film mémorisé, et la TV ne répond pas : même écran, plutôt que de laisser le lecteur
      // repartir en local pendant que la TV joue peut-être.
      return state.filmId === null ? unchanged(state) : { state: { ...state, phase: 'lost' }, effects: [] };
    case 'choosing': case 'connecting': case 'loading': case 'ended': case 'lost':
      return unchanged(state);
  }
}

// ---------------------------------------------------------------------------------------------------------
// Ce que dit le serveur
// ---------------------------------------------------------------------------------------------------------

function onRentalState(state: CastState, e: Extract<CastEvent, { type: 'RENTAL_STATE' }>): Step {
  if (e.filmId !== state.filmId) return unchanged(state);
  switch (state.phase) {
    case 'remote': case 'lost':
      // Une location disparue reste disparue, attendue ou non. Sinon seule la relecture demandée ici (plus de média)
      // conclut : une plus ancienne, partie avant que la TV ne réponde (page rechargée, séance revenue après le délai
      // de reprise), dirait « arrêtée » d'un film qu'elle joue — télécommande coupée, séance serveur close (A1).
      if (!e.exists) return rentalOver(state, e.filmId, 'rental_over');
      return state.rentalAsked ? concludeFromRental(state, e) : unchanged(state);
    case 'idle':
      // Film mémorisé d'une page rechargée, la TV muette ou à l'accueil : le serveur seul sait ce qu'il est devenu.
      if (!e.exists) return rentalOver(state, e.filmId, 'rental_over');
      return concludeFromRental(state, e);
    case 'choosing': case 'connecting': case 'loading': case 'ended':
      return unchanged(state);
  }
}

/** Plus de film sur la TV et la location relue : vue jusqu'au bout, ou arrêtée en route. */
function concludeFromRental(state: CastState, e: Extract<CastEvent, { type: 'RENTAL_STATE' }>): Step {
  // Vue jusqu'au bout : fin vue par la TV avant un gel de la page, ou fin estimée par le serveur.
  if (e.watchProgress >= 100) {
    return { state: { ...state, phase: 'ended', position: 0, busy: false, media: null, rentalAsked: false, scan: null, notice: endedNotice(state, e.filmId) }, effects: [] };
  }
  // Arrêtée en route pendant notre absence. La reprise locale part de la dernière position non nulle que la machine
  // a lue sur la TV ; sinon (page rechargée) de celle du serveur, désormais connue. La séance serveur est close sans
  // position : le serveur garde la sienne.
  const known = state.positionKnown && state.position > 0 ? state : { ...state, position: e.watchPosition, positionKnown: true };
  return interrupted(known, e.filmId, 'stopped_elsewhere', null);
}

/**
 * La location n'a pas pu être relue. Au repos, le film mémorisé cesse d'être attendu (`castPending`) : sans cela il le
 * restait pour la vie de la page, aucune relecture ne repartant au repos. Il reste mémorisé (`lastCastFilmId`) pour la
 * page suivante, et une séance qui le joue le retrouvera (un statut de lecture ouvre la télécommande depuis le repos).
 * En télécommande ou liaison perdue, la surveillance redemandera la TV, puis la location.
 */
function onRentalUnread(state: CastState, filmId: number): Step {
  return state.phase === 'idle' && state.filmId === filmId ? { state: toIdle(state), effects: [] } : unchanged(state);
}

/** La location de `filmId` disparaît (`rental_over`) ou le compte se déconnecte (`logged_out`) : même arrêt, son message. */
function onRentalGone(state: CastState, filmId: number, code: 'rental_over' | 'logged_out'): Step {
  if (filmId !== state.filmId) return unchanged(state);
  switch (state.phase) {
    case 'remote': case 'lost': case 'loading':
      return rentalOver(state, filmId, code);
    case 'ended':
      // Film déjà fini : plus de puce « Film terminé » pour une location qui n'existe plus. La TV reste à
      // son accueil, rien à arrêter.
      return { state: toIdle(state), effects: ifTracked(state, { type: 'REMEMBER_FILM', filmId: null }) };
    case 'idle': case 'choosing': case 'connecting':
      return unchanged(state);
  }
}

// ---------------------------------------------------------------------------------------------------------
// Télécommande et surveillance
// ---------------------------------------------------------------------------------------------------------

function onCommand(state: CastState, e: CommandEvent): Step {
  if (state.phase !== 'remote') return unchanged(state);
  switch (e.type) {
    case 'COMMAND':
      // À l'arrêt, la télé n'a pas de film : ⏮ REW ramène la position gardée au début (PLAY repartira de là, sans rien
      // charger d'ici là) ; le reste n'a rien à commander.
      if (state.halted) return e.command.kind === 'restart' ? { state: { ...state, position: 0, positionKnown: true }, effects: [] } : unchanged(state);
      // Pendant un défilement, lecture/pause est l'arrêt du défilement, même si une commande est en vol.
      if (state.scan !== null && e.command.kind === 'toggle') return stopScan(state);
      // Une commande à la fois : tant que la TV n'a pas accusé réception, les appuis sont ignorés.
      if (state.busy) return unchanged(state);
      return {
        // Revenir au début coupe le défilement : ses sauts se disputeraient la position avec la commande.
        state: { ...state, busy: true, scan: e.command.kind === 'restart' ? null : state.scan },
        effects: [{ type: 'SEND_COMMAND', command: e.command, position: state.position, paused: state.paused }],
      };
    case 'COMMAND_DONE':
      return { state: { ...state, busy: false }, effects: [] };
    case 'COMMAND_FAILED':
      // Échec ou silence : on ne devine pas l'état de la TV, on le lui redemande ; sans réponse, liaison perdue.
      return { state: { ...state, busy: false }, effects: [{ type: 'REQUEST_STATUS' }] };
  }
}

function onWatch(state: CastState, e: WatchEvent): Step {
  const filmId = state.filmId;
  if (filmId === null) return unchanged(state);
  if (state.phase === 'lost') {
    // On redemande à la TV, sans rapporter au serveur une position qu'elle n'a pas confirmée.
    return e.type === 'PAGE_HIDDEN' ? unchanged(state) : { state, effects: [{ type: 'REQUEST_STATUS' }] };
  }
  if (state.phase !== 'remote') return unchanged(state);
  // À l'arrêt, la séance serveur est close (onHalt) : un rapport la rouvrirait, et le vérificateur noterait la location
  // vue à l'heure de fin estimée. La liaison, elle, reste surveillée.
  const reports = state.halted ? [] : ifTracked(state, { type: 'SERVER_REPORT', filmId, position: state.position, duration: durationOrNull(state.duration) });
  switch (e.type) {
    // Pendant un défilement, la position n'est pas encore celle de la télé : rien n'est rapporté avant la fin.
    case 'TICK': return { state, effects: [{ type: 'REQUEST_STATUS' }, ...(state.scan === null ? reports : [])] };
    // Chrome gèle la page 60 s après son passage en arrière-plan : la position part avant.
    case 'PAGE_HIDDEN': return state.scan !== null ? stopScan(state) : { state, effects: reports };
    case 'PAGE_VISIBLE': return { state, effects: [{ type: 'REQUEST_STATUS' }] };
    case 'USER_RETRY': return unchanged(state);
  }
}

// ---------------------------------------------------------------------------------------------------------
// Défilement : avance et retour rapides par sauts (voir cast-scan.ts)
// ---------------------------------------------------------------------------------------------------------

/** Dernière position où l'avance rapide s'arrête : 10 s avant la fin (durée connue), sinon aucune butée. */
const scanLimit = (state: CastState): number | null => (state.duration > 0 ? Math.max(0, state.duration - CAST_SCAN_END_MARGIN_S) : null);

/**
 * Fin d'un défilement : un dernier saut à `position`, la lecture reprend (`play`) ou reste en pause (butée au début), et la
 * position est enfin rapportée au serveur — la seule fois du défilement.
 */
function endScan(state: CastState, id: number, position: number, resume: 'pause' | 'play'): Step {
  const next: CastState = { ...state, scan: null, position, paused: resume === 'pause' };
  const filmId = state.filmId;
  return {
    state: next,
    effects: [
      { type: 'SCAN_SEEK', id, position, resume },
      ...(filmId === null ? [] : ifTracked(next, { type: 'SERVER_REPORT', filmId, position, duration: durationOrNull(next.duration) })),
    ],
  };
}

/** Arrêt par le visiteur (cycle des touches, lecture/pause, page cachée) : la lecture reprend là où le défilement est arrivé. */
function stopScan(state: CastState): Step {
  return state.scan === null ? unchanged(state) : endScan(state, state.scan.id, state.position, 'play');
}

function onScan(state: CastState, direction: 1 | -1, at: number): Step {
  if (state.phase !== 'remote' || state.filmId === null || state.halted) return unchanged(state);
  const next = nextScan(state.scan, direction);
  if (next === null) return stopScan(state);
  // Déjà à la butée (10 s de la fin, ou vidéo de 10 s ou moins) : l'avance rapide n'a rien à faire, jamais un saut en arrière.
  const limit = scanLimit(state);
  if (state.scan === null && direction === 1 && limit !== null && state.position >= limit) return unchanged(state);
  // Chaque vitesse ou sens neuf a son id : l'accusé du saut précédent, encore en route, est alors périmé.
  const id = state.scanSeq + 1;
  return {
    state: { ...state, scan: { id, ...next, lastAt: at }, scanSeq: id, paused: true },
    effects: [{ type: 'SCAN_SEEK', id, position: state.position, resume: 'pause' }],
  };
}

function onScanStepDone(state: CastState, id: number, at: number): Step {
  const scan = state.scan;
  if (state.phase !== 'remote' || scan === null || scan.id !== id) return unchanged(state);   // accusé périmé
  const target = state.position + scan.direction * scanStepSeconds(scan.speed, at - scan.lastAt);
  if (scan.direction === -1 && target <= 0) return endScan(state, id, 0, 'pause');
  const limit = scanLimit(state);
  if (scan.direction === 1 && limit !== null && target >= limit) return endScan(state, id, Math.max(limit, state.position), 'play');
  return {
    state: { ...state, position: target, scan: { ...scan, lastAt: at } },
    effects: [{ type: 'SCAN_SEEK', id, position: target, resume: 'pause' }],
  };
}

/** Un saut a échoué : on ne devine pas où en est la télé, on la lui redemande. Un échec d'un ancien défilement est périmé. */
function onScanStepFailed(state: CastState, id: number): Step {
  if (state.phase !== 'remote') return unchanged(state);
  // Le dernier saut (celui qui relance la lecture ou pose la télé à 0) garde l'id du défilement, déjà fini : son échec
  // laisserait la télé dans un état que la machine ignore. Un id plus ancien que le dernier donné est périmé.
  if (state.scan === null ? id !== state.scanSeq : state.scan.id !== id) return unchanged(state);
  return { state: { ...state, scan: null }, effects: [{ type: 'REQUEST_STATUS' }] };
}

// ---------------------------------------------------------------------------------------------------------
// Gestes du visiteur
// ---------------------------------------------------------------------------------------------------------

function onCancel(state: CastState): Step {
  switch (state.phase) {
    case 'choosing':
      return { state: toIdle(state), effects: [] };
    case 'connecting':
      // L'appareil est choisi, le récepteur se lance : la séance qui s'ouvre est arrêtée aussi, sinon le récepteur
      // resterait lancé sur la TV et la séance ouverte (B10).
      return { state: toIdle(state, closingSession), effects: [...clearTimerOf('connecting'), { type: 'STOP_AND_END_SESSION' }] };
    case 'loading':
      // Le film part peut-être déjà sur la TV : on arrête tout, et ses statuts tardifs sont ignorés — sinon
      // la télécommande réapparaîtrait juste après l'annulation.
      return { state: toIdle(state, closingSession), effects: [...clearTimerOf('loading'), { type: 'STOP_AND_END_SESSION' }] };
    case 'idle': case 'remote': case 'lost': case 'ended':
      return unchanged(state);
  }
}

/**
 * « Arrêter » (`play` faux) ou « Sur ce téléphone » (`play` vrai) : la TV s'arrête ET la séance se termine (la
 * TV revient à son accueil). La séance serveur est close à la position connue — sinon le vérificateur
 * noterait la location vue en plein visionnage local. Les statuts tardifs sont ignorés jusqu'à la fin de séance.
 * Position inconnue (page rechargée, la TV n'a encore rien dit) : null des deux côtés — le lecteur reprend à
 * la position de la location, le serveur garde la sienne.
 */
function leaveTv(state: CastState, play: boolean): Step {
  const filmId = state.filmId;
  const swapping = state.phase === 'loading' && state.swap !== null;
  if (filmId === null || (state.phase !== 'remote' && state.phase !== 'lost' && !swapping)) return unchanged(state);
  const position = knownPosition(state);
  // À l'arrêt (STOP), la séance serveur est déjà close (onHalt) : elle ne l'est pas deux fois.
  const close: CastEffect[] = state.halted ? [] : [{ type: 'SERVER_CLOSE', filmId, position, finished: false }];
  return {
    // Pendant un changement de version, « Le film continue en … » n'est plus vrai : la télé s'arrête.
    state: toIdle(state, { ...closingSession, resume: { filmId, position, play }, notice: state.notice?.code === 'version_failed' ? null : state.notice }),
    effects: [
      ...(swapping ? clearTimerOf('loading') : []),
      { type: 'STOP_AND_END_SESSION' },
      ...ifTracked(state, ...close, { type: 'REMEMBER_FILM', filmId: null }),
    ],
  };
}

/**
 * STOP de la télécommande, en arrêt de magnétoscope (décision de Rusmir du 15/12, après l'essai sur la vraie télé :
 * l'ancien « Arrêter », qui renvoyait le film en pause sur le téléphone, était brusque et doublait TÉLÉPHONE). La télé
 * arrête le film et revient à son accueil (STOP_MEDIA) ; la séance Cast reste ouverte, la télécommande aussi (`remote`),
 * la position est gardée. Agit toujours, commande en vol ou défilement compris (§ 6.4).
 *
 * La séance serveur est close à cette position, après l'avoir notée (rapport : position de la séance et de la location) :
 * restée ouverte, le vérificateur noterait la location vue à l'heure de fin estimée, téléphone éteint
 * (lib/cast-completion.ts), et remettrait sa position à 0. Le film n'est plus mémorisé : il ne joue plus. PLAY
 * (onRequestReload) rouvre l'une et l'autre quand il rejoue.
 *
 * Pendant un changement de version, la télé charge l'autre fichier : il n'y a rien à arrêter encore. L'arrêt attend
 * qu'il joue (haltLoaded) ; s'il ne se lance pas, la télécommande reste à l'arrêt (loadFailed).
 */
function onHalt(state: CastState): Step {
  const filmId = state.filmId;
  const swapping = state.phase === 'loading' && state.swap !== null;
  if (filmId === null || state.halted || (state.phase !== 'remote' && !swapping)) return unchanged(state);
  const position = knownPosition(state);
  const server: CastEffect[] = [
    ...(position === null ? [] : [{ type: 'SERVER_REPORT', filmId, position, duration: durationOrNull(state.duration) } satisfies CastEffect]),
    { type: 'SERVER_CLOSE', filmId, position, finished: false },
    { type: 'REMEMBER_FILM', filmId: null },
  ];
  // « Le film continue en … » (repli d'un changement de version) n'est plus vrai : il est arrêté.
  const notice = state.notice?.code === 'version_failed' && state.notice.filmId === filmId ? null : state.notice;
  if (swapping) return { state: { ...state, halted: true, notice }, effects: ifTracked(state, ...server) };
  return {
    state: { ...state, halted: true, busy: true, paused: true, scan: null, notice },
    effects: [{ type: 'STOP_MEDIA' }, ...ifTracked(state, ...server)],
  };
}

/**
 * L'autre fichier d'un changement de version joue, STOP a été appuyé pendant son chargement : il est arrêté aussitôt, à la
 * position gardée. La télé dit ce qu'elle sait du film (durée, volume, son coupé), pas la position.
 */
function haltLoaded(state: CastState, e: MediaStatus): Step {
  return {
    state: {
      ...state, ...tvFields(state, e, true), position: state.position, positionKnown: state.positionKnown, paused: true,
      phase: 'remote', media: null, swap: null, scan: null, busy: true, rentalAsked: false,
    },
    effects: [{ type: 'CLEAR_TIMER', timer: 'load' }, { type: 'STOP_MEDIA' }],
  };
}

/**
 * L'accusé de l'ordre d'arrêt. Reçu : la télécommande, à l'arrêt, reprend les appuis. Refusé ou sans réponse : la télé
 * joue peut-être encore, on ne le devine pas — la télécommande la suit de nouveau, son statut est redemandé, le film
 * est de nouveau mémorisé, et le prochain rapport rouvre la séance serveur. Hors de l'arrêt, un accusé est périmé.
 */
function onHaltAck(state: CastState, ok: boolean): Step {
  const filmId = state.filmId;
  if (!state.halted || filmId === null || (state.phase !== 'remote' && state.phase !== 'lost')) return unchanged(state);
  if (ok) return state.busy ? { state: { ...state, busy: false }, effects: [] } : unchanged(state);
  return {
    state: { ...state, halted: false, busy: false },
    effects: [...(state.phase === 'remote' ? [{ type: 'REQUEST_STATUS' } satisfies CastEffect] : []), ...ifTracked(state, { type: 'REMEMBER_FILM', filmId })],
  };
}

/**
 * Le lecteur de `filmId` se ferme : le message qu'il montrait (celui de ce film, ou sans film) et une reprise locale de
 * ce film qu'il n'a pas prise n'ont plus d'objet — sinon ils restaient indéfiniment, et reparaissaient à une ouverture
 * lointaine (B6). Sauf « Location terminée » et « Vous êtes déconnecté », que la borne montre lecteur fermé. La phase
 * ne bouge pas : un film terminé reste signalé (« Film terminé ») jusqu'au rembobinage ou à l'éjection.
 */
function onPlayerClosed(state: CastState, filmId: number): Step {
  const kioskSays = state.notice?.code === 'rental_over' || state.notice?.code === 'logged_out';
  const shown = state.notice !== null && !kioskSays && (state.notice.filmId === filmId || state.notice.filmId === null);
  const pending = state.resume?.filmId === filmId;
  if (!shown && !pending) return unchanged(state);
  return { state: { ...state, notice: shown ? null : state.notice, resume: pending ? null : state.resume }, effects: [] };
}

function onDismiss(state: CastState): Step {
  // Rembobiné ou éjecté : le film terminé est oublié, plus de puce « Film terminé ».
  if (state.phase === 'ended') return { state: toIdle(state), effects: ifTracked(state, { type: 'REMEMBER_FILM', filmId: null }) };
  return { state: { ...state, notice: null }, effects: [] };
}
