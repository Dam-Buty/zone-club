// Les gestes de la télécommande qui changent ce que la télé joue : VF, VO, ST FR, ST EN, et le calcul du changement de
// version. Fonctions pures, testées telles quelles (tests/domain/remote-keys.test.mjs) ; la tranche `cast` du magasin
// n'a plus qu'à les appliquer. Imports de valeur avec leur extension : Node charge ce module sans transformation.
//
// Règle de la télécommande : VF = la VF sans sous-titres ; VO = la VOSTFR si le film a des sous-titres français, sinon la
// VO sans sous-titres ; ST FR / ST EN allument la langue sur la piste qui joue, ou la coupent si elle est déjà active.

import type { CastMediaRequest } from './cast-machine';
import { castMediaRequest, castSubtitleId } from './cast-wire.ts';
import type { CastRentalLike } from './cast-wire.ts';
import { VF, VO, VOSTFR, isOffered, parseVersionChoice, sameVersion } from '../utils/version-choice.ts';
import type { VersionChoice, VersionOffer } from '../utils/version-choice.ts';

/** Ce que dit l'écran de la télécommande pour une version : « VF », « VOSTFR », « VO », « VO · ST EN »… */
export function versionLcd(v: VersionChoice): string {
  const name = v.audio === 'vf' ? 'VF' : 'VO';
  if (v.subtitle === 'off') return name;
  if (v.audio === 'vo' && v.subtitle === 'fr') return 'VOSTFR';
  return `${name} · ST ${v.subtitle === 'fr' ? 'FR' : 'EN'}`;
}

/** Touche VF ou VO. `same` : cette langue joue déjà (la touche ne fait rien) ; `missing` : le film ne l'a pas. */
export function versionForKey(
  key: 'vf' | 'vo',
  offer: VersionOffer,
  current: VersionChoice,
): { kind: 'same' } | { kind: 'missing'; lcd: string } | { kind: 'play'; version: VersionChoice } {
  if (!(key === 'vf' ? offer.vf : offer.vo)) return { kind: 'missing', lcd: `PAS DE ${key === 'vf' ? 'VF' : 'VO'} POUR CE FILM` };
  if (current.audio === key) return { kind: 'same' };
  if (key === 'vf') return { kind: 'play', version: VF };
  return { kind: 'play', version: offer.fr ? VOSTFR : VO };
}

/** Touche ST FR ou ST EN : la langue sur la piste qui joue, ou « sans » si elle est déjà active ; absente → `missing`. */
export function subtitleForKey(
  key: 'fr' | 'en',
  offer: VersionOffer,
  current: VersionChoice,
): { kind: 'missing'; lcd: string } | { kind: 'play'; version: VersionChoice } {
  const label = key === 'fr' ? 'ST FR' : 'ST EN';
  if (!(key === 'fr' ? offer.fr : offer.en)) return { kind: 'missing', lcd: `PAS DE ${label} POUR CE FILM` };
  const version = parseVersionChoice(current.audio, current.subtitle === key ? 'off' : key);
  // Une version illisible ne peut pas arriver (les types la ferment) ; sans elle, la touche ne fait rien de faux.
  if (version === null || !isOffered(offer, version)) return { kind: 'missing', lcd: `PAS DE ${label} POUR CE FILM` };
  return { kind: 'play', version };
}

export type VersionChange =
  /** Rien à faire : même version, version inconnue, ou une source ou une piste de sous-titres qui manque. */
  | { kind: 'none' }
  /** Même piste audio : seuls les sous-titres changent, sans recharger (`null` les coupe). */
  | { kind: 'subtitles'; trackId: number | null }
  /** Autre piste audio : la télé recharge l'autre fichier à la même seconde ; `fallback` remet la version en cours. */
  | { kind: 'reload'; media: CastMediaRequest; fallback: CastMediaRequest; labels: { asked: string; kept: string } };

/**
 * Passer de `current` à `next` sur la télé. `position` : la seconde où la télé en est (le nouveau fichier et le repli
 * partent de là, jamais du début). `scale` : la taille des sous-titres retenue, portée par les deux médias.
 */
export function planVersionChange(i: {
  rental: CastRentalLike | null | undefined;
  title: string | null | undefined;
  position: number;
  current: VersionChoice | null;
  next: VersionChoice;
  subtitles: CastMediaRequest['subtitles'];
  scale: number;
}): VersionChange {
  const { current, next } = i;
  if (current === null || sameVersion(current, next)) return { kind: 'none' };
  if (current.audio === next.audio) {
    const trackId = castSubtitleId(i.subtitles, next.subtitle);
    // Une langue demandée dont la piste n'est pas déclarée ne couperait rien de faux : elle ne ferait simplement rien.
    return next.subtitle !== 'off' && trackId === null ? { kind: 'none' } : { kind: 'subtitles', trackId };
  }
  const request = (v: VersionChoice): CastMediaRequest | null => castMediaRequest({
    rental: i.rental, audio: v.audio, title: i.title, startAt: i.position, subtitles: i.subtitles, subtitle: v.subtitle, subtitleScale: i.scale,
  });
  const media = request(next);
  const fallback = request(current);
  if (!media || !fallback) return { kind: 'none' };
  return { kind: 'reload', media, fallback, labels: { asked: versionLcd(next), kept: versionLcd(current) } };
}

/**
 * La télé a répondu à une bascule de sous-titres seuls (même piste audio, sans rechargement). `kept` : elle l'a prise.
 * `refused` : elle refuse, et le choix du film vaut encore la version demandée (`chosen`) — il revient à l'ancienne et la
 * télécommande le dit (spec 2026-12-15, § 2 et § 6.4 : jamais un appui perdu sans signe). `stale` : un appui plus récent
 * a déjà remplacé ce choix, ou il n'y en a plus — rien à rendre, rien à dire.
 */
export function subtitleSwitchVerdict(i: { ok: boolean; asked: VersionChoice; chosen: VersionChoice | null }): 'kept' | 'refused' | 'stale' {
  if (i.ok) return 'kept';
  return sameVersion(i.chosen, i.asked) ? 'refused' : 'stale';
}

/**
 * Que fait un appui de version selon ce que tient la télé ? `send` : elle joue CE film et accepte (phase `remote`, rien en
 * vol) ; `retain` : elle n'a pas ce film (ou rien), ou elle l'a arrêté par STOP (`halted`, phase `remote` : rien ne se
 * charge, PLAY rechargera la version retenue) — seul le choix du film est retenu ; `ignore` : elle tient ce film mais ne
 * peut pas répondre (chargement, sélecteur, connexion, liaison perdue, commande en vol) — retenir le choix le
 * désynchroniserait de ce qui jouera, comme la machine ignore la demande.
 */
export function versionPressGate(i: { phase: string; serviceFilmId: number | null; filmId: number; busy: boolean; halted: boolean }): 'send' | 'retain' | 'ignore' {
  const holdsFilm = i.serviceFilmId === i.filmId && i.phase !== 'idle' && i.phase !== 'ended';
  if (!holdsFilm) return 'retain';
  if (i.phase === 'remote' && i.halted) return 'retain';
  return i.phase === 'remote' && !i.busy ? 'send' : 'ignore';
}

/**
 * PLAY après STOP : le film arrêté, rechargé sur la télé dans la version retenue (VF / VO / ST choisis à l'arrêt compris),
 * à la position gardée (`position` : celle de la machine, 0 après ⏮ REW), avec la taille des sous-titres retenue. Null :
 * rien à recharger — la télé n'est pas à l'arrêt (`halted`, phase `remote`), attend l'accusé de l'arrêt (`busy`), ou il
 * n'y a ni version ni source lisible. `label` : la version, pour l'afficheur (« CHARGEMENT DE LA VO… »).
 */
export function planReload(i: {
  phase: string;
  halted: boolean;
  busy: boolean;
  rental: CastRentalLike | null | undefined;
  title: string | null | undefined;
  position: number;
  version: VersionChoice | null;
  subtitles: CastMediaRequest['subtitles'];
  scale: number;
}): { media: CastMediaRequest; label: string } | null {
  const { version } = i;
  if (i.phase !== 'remote' || !i.halted || i.busy || version === null) return null;
  const media = castMediaRequest({
    rental: i.rental, audio: version.audio, title: i.title, startAt: i.position, subtitles: i.subtitles, subtitle: version.subtitle, subtitleScale: i.scale,
  });
  return media === null ? null : { media, label: versionLcd(version) };
}
