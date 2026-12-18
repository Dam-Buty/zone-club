// Le mode nuit de la télécommande rétro (spec docs/superpowers/specs/2026-12-15-telecommande-retro-design.md, § 8 bis
// « La nuit » et § 5, ligne LIGHT) : après le coucher du soleil à Paris, la télécommande passe en mode nuit (boîtier
// presque noir, seules les inscriptions luisent, la télé l'éclaire faiblement de face) ; au lever, elle revient au jour.
// LIGHT inverse à la main, et ce choix tient jusqu'au prochain coucher ou lever, puis l'automatique reprend. Aucun React
// ici : tout se teste tel quel (tests/domain/night-mode.test.mjs) ; useNightMode.ts le branche sur l'horloge et le
// stockage local ; RetroRemote.tsx pose la paire d'images fixes de nuit par-dessus le jour (le rendu DOM), et le canevas
// du relief (RemoteCanvas.tsx) passe des couches du jour à celles de la nuit — le relief existe la nuit aussi (tâche 13d).
//
// Le coucher et le lever : l'algorithme du calculateur solaire de la NOAA (Global Monitoring Laboratory, « NOAA Solar
// Calculator », d'après Meeus, « Astronomical Algorithms »), soleil levé ou couché quand son centre passe à 90,833° du
// zénith (réfraction 34' et demi-diamètre 16', la convention des éphémérides publiques). Vérifié par node --test contre
// la table de timeanddate.com pour Paris aux solstices, équinoxes et changements d'heure 2026, à ± 2 min.
//
// Imports de valeur avec leur extension et vers des modules eux-mêmes chargeables : Node charge ce fichier sans transformation.

import { parisDay } from '../../../utils/server-date.ts';

/** Un lieu, en degrés : latitude nord positive, longitude est positive. */
export type Place = { lat: number; lon: number };

/** Paris (spec § 13 : le soleil de Paris, quel que soit l'endroit où se trouve le visiteur). */
export const PARIS: Readonly<Place> = Object.freeze({ lat: 48.8566, lon: 2.3522 });

const DAY_MS = 86_400_000;
const rad = (deg: number) => (deg * Math.PI) / 180;
const deg = (r: number) => (r * 180) / Math.PI;
const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));

/** La position apparente du soleil au siècle julien `t` (depuis J2000) : déclinaison (degrés) et équation du temps (minutes). */
function sunAt(t: number): { declination: number; equationOfTime: number } {
  const meanLong = (((280.46646 + t * (36000.76983 + 0.0003032 * t)) % 360) + 360) % 360;
  const meanAnomaly = 357.52911 + t * (35999.05029 - 0.0001537 * t);
  const e = 0.016708634 - t * (0.000042037 + 0.0000001267 * t);
  const m = rad(meanAnomaly);
  const center = Math.sin(m) * (1.914602 - t * (0.004817 + 0.000014 * t))
    + Math.sin(2 * m) * (0.019993 - 0.000101 * t)
    + Math.sin(3 * m) * 0.000289;
  const omega = rad(125.04 - 1934.136 * t);
  const apparentLong = meanLong + center - 0.00569 - 0.00478 * Math.sin(omega);
  const seconds = 21.448 - t * (46.815 + t * (0.00059 - t * 0.001813));
  const obliquity = 23 + (26 + seconds / 60) / 60 + 0.00256 * Math.cos(omega);
  const declination = deg(Math.asin(Math.sin(rad(obliquity)) * Math.sin(rad(apparentLong))));
  const y = Math.tan(rad(obliquity) / 2) ** 2;
  const l0 = rad(meanLong);
  const eq = y * Math.sin(2 * l0) - 2 * e * Math.sin(m) + 4 * e * y * Math.sin(m) * Math.cos(2 * l0)
    - 0.5 * y * y * Math.sin(4 * l0) - 1.25 * e * e * Math.sin(2 * m);
  return { declination, equationOfTime: 4 * deg(eq) };
}

/**
 * Le lever (`rising`) ou le coucher, en minutes après 0 h UTC du jour dont `jd0` est le jour julien à 0 h UTC. Comme le
 * calculateur de la NOAA : un premier calcul avec le soleil de midi, puis on le refait avec le soleil de l'instant trouvé.
 * Au-delà du cercle polaire (pas de lever ou pas de coucher), l'angle horaire est borné : lever et coucher se confondent.
 */
function sunEventMinutes(jd0: number, place: Place, rising: boolean): number {
  let minutes = 720 - 4 * place.lon;
  for (let pass = 0; pass < 3; pass++) {
    const t = (jd0 + minutes / 1440 - 2451545) / 36525;
    const { declination, equationOfTime } = sunAt(t);
    const lat = rad(place.lat);
    const d = rad(declination);
    const cosH = Math.cos(rad(90.833)) / (Math.cos(lat) * Math.cos(d)) - Math.tan(lat) * Math.tan(d);
    const hourAngle = deg(Math.acos(clamp(cosH, -1, 1)));
    const noon = 720 - 4 * place.lon - equationOfTime;
    minutes = rising ? noon - 4 * hourAngle : noon + 4 * hourAngle;
  }
  return minutes;
}

/** L'horloge de l'appareil, lisible ; une horloge illisible compte pour l'époque (jamais un NaN plus loin). */
function clockMs(now: Date): number {
  const ms = now.getTime();
  return Number.isFinite(ms) ? ms : 0;
}

/** Le jour civil de Paris de l'instant `ms` (parisDay, le jour que compte déjà la borne). */
function parisDate(ms: number): { y: number; m: number; d: number } {
  const [y, m, d] = parisDay(ms).split('-').map(Number);
  return { y, m, d };
}

/** Le lever et le coucher d'un jour civil (`y`, `m` de 1 à 12, `d` ; Date.UTC normalise un jour hors du mois). */
function sunOn(y: number, m: number, d: number, place: Place): { sunrise: Date; sunset: Date } {
  const midnightUtc = Date.UTC(y, m - 1, d);
  const jd0 = midnightUtc / DAY_MS + 2440587.5;
  const at = (rising: boolean) => new Date(midnightUtc + Math.round(sunEventMinutes(jd0, place, rising) * 60_000));
  return { sunrise: at(true), sunset: at(false) };
}

/**
 * Le lever et le coucher du soleil à `place` (Paris par défaut) le jour civil de Paris qui contient l'instant `day` : à
 * 00:30 à Paris le 29/03, c'est le 29/03, même si l'UTC dit encore le 28. Les instants rendus ne dépendent pas de
 * l'heure d'été : seul l'affichage de l'horloge saute d'une heure au changement d'heure.
 */
export function sunTimes(day: Date, place: Place = PARIS): { sunrise: Date; sunset: Date } {
  const { y, m, d } = parisDate(clockMs(day));
  return sunOn(y, m, d, place);
}

/** Les levers et couchers de la veille, du jour et du lendemain (jour civil de Paris de `ms`), dans l'ordre du temps. */
function eventsAround(ms: number): { at: number; night: boolean }[] {
  const { y, m, d } = parisDate(ms);
  const events: { at: number; night: boolean }[] = [];
  for (const offset of [-1, 0, 1]) {
    const { sunrise, sunset } = sunOn(y, m, d + offset, PARIS);
    events.push({ at: sunrise.getTime(), night: false }, { at: sunset.getTime(), night: true });
  }
  return events.sort((a, b) => a.at - b.at);
}

/** La nuit selon le soleil seul : le dernier lever ou coucher passé décide (le coucher ouvre la nuit, le lever le jour). */
function automaticNight(ms: number): boolean {
  let night = true;
  for (const e of eventsAround(ms)) {
    if (e.at > ms) break;
    night = e.night;
  }
  return night;
}

/**
 * Le prochain coucher ou lever du soleil à Paris, strictement après `now` (millisecondes) : l'échéance d'un choix fait
 * avec LIGHT (§ 8 bis : « jusqu'au prochain coucher ou lever du soleil »).
 */
export function manualUntil(now: Date): number {
  const ms = clockMs(now);
  const next = eventsAround(ms).find((e) => e.at > ms);
  // La veille, le jour et le lendemain contiennent toujours le prochain événement ; par sûreté, jamais rien d'échu.
  return next !== undefined ? next.at : ms + DAY_MS;
}

/** Un choix fait avec LIGHT : la nuit ou le jour, tenu jusqu'à `until` (millisecondes), le prochain coucher ou lever. */
export type NightChoice = { night: boolean; until: number };

/** Un choix lisible : `night` booléen et `until` un nombre fini ; sinon, aucun choix. */
function readableChoice(value: unknown): NightChoice | null {
  if (typeof value !== 'object' || value === null) return null;
  const { night, until } = value as { night?: unknown; until?: unknown };
  if (typeof night !== 'boolean' || typeof until !== 'number' || !Number.isFinite(until)) return null;
  return { night, until };
}

/**
 * Jour ou nuit à l'instant `now`. Sans choix à la main : la nuit entre le coucher et le lever du soleil. Avec un choix
 * encore valable : le choix. Un choix échu (`until` atteint) tombe (`manual: null`), comme un choix qui enjamberait un
 * coucher ou un lever (l'horloge de l'appareil a été reculée depuis : un essai, un autre fuseau) — un choix ne tient
 * jamais au-delà du prochain coucher ou lever.
 */
export function nightAt(now: Date, manual: NightChoice | null): { night: boolean; manual: NightChoice | null } {
  const ms = clockMs(now);
  const choice = readableChoice(manual);
  if (choice !== null && ms < choice.until && choice.until <= manualUntil(now)) return { night: choice.night, manual: choice };
  return { night: automaticNight(ms), manual: null };
}

/**
 * LIGHT : l'inverse de ce qu'on voit, tenu jusqu'au prochain coucher ou lever. Un choix qui redonnerait ce que dit
 * l'automatique ne sert à rien : LIGHT rappuyé rend la main au soleil (null).
 */
export function toggleNight(now: Date, manual: NightChoice | null): NightChoice | null {
  const night = !nightAt(now, manual).night;
  if (night === automaticNight(clockMs(now))) return null;
  return { night, until: manualUntil(now) };
}

// ===== Le stockage local =====

/** La clé du choix de LIGHT dans le stockage local de l'appareil : `{ night, until }`. */
export const NIGHT_STORAGE_KEY = 'telecommande-lumiere';

type NightStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

/** Le choix gardé, ou null : pas de stockage, accès refusé, texte illisible ou de mauvaise forme. Jamais d'erreur. */
export function readNightChoice(storage: NightStorage | null | undefined): NightChoice | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(NIGHT_STORAGE_KEY);
    return raw === null ? null : readableChoice(JSON.parse(raw));
  } catch {
    // Stockage refusé (navigation privée, réglages) ou texte illisible : aucun choix, l'automatique décide.
    return null;
  }
}

/** Garde le choix, ou l'efface (null). Un stockage plein ou refusé n'empêche rien : le choix vaut pour cette page. */
export function writeNightChoice(storage: NightStorage | null | undefined, choice: NightChoice | null): void {
  if (!storage) return;
  try {
    if (choice === null) storage.removeItem(NIGHT_STORAGE_KEY);
    else storage.setItem(NIGHT_STORAGE_KEY, JSON.stringify({ night: choice.night, until: choice.until }));
  } catch {
    // Quota dépassé, stockage refusé : le choix reste en mémoire tant que la télécommande est à l'écran.
  }
}

// ===== Quand regarder l'horloge =====

/**
 * On regarde l'heure au moins toutes les minutes : une minuterie ne suit ni une horloge changée à la main (l'essai sur
 * l'appareil avance son heure) ni toujours un téléphone en veille ; le passage n'a jamais plus d'une minute de retard.
 */
export const NIGHT_CHECK_MAX_MS = 60_000;

/** Le délai avant le prochain coup d'œil à l'horloge : jusqu'au prochain coucher ou lever s'il est proche, sinon une minute. */
export function nightCheckDelay(now: Date, manual: NightChoice | null): number {
  const ms = clockMs(now);
  const choice = nightAt(now, manual).manual;
  const next = Math.min(manualUntil(now), choice?.until ?? Number.POSITIVE_INFINITY);
  return clamp(next - ms, 1, NIGHT_CHECK_MAX_MS);
}

// ===== Le fondu entre le jour et la nuit =====

/** Passage du jour à la nuit et retour : un fondu d'environ 0,9 s (§ 8 bis). */
export const NIGHT_FADE_MS = 900;

/**
 * `day`, `night` : posés ; `to-night`, `to-day` : le fondu du rendu DOM en cours (la paire d'images fixes de nuit qui se
 * pose ou s'efface par-dessus l'image fixe du jour). Le canevas du relief, lui, mène son propre fondu entre ses deux
 * jeux de couches (setFadeToward de remote-light.ts) : il attend que le jeu voulu soit chargé.
 */
export type NightPhase = 'day' | 'to-night' | 'night' | 'to-day';

/**
 * Un jeu de couches du relief : celles du jour (`images.jour` du suivi), ou celles de la nuit (`images.nuitCouches` :
 * l'ambiance de nuit et les trois lumières de la télé à 10 % de leur force du jour). Les mêmes poids les mélangent.
 */
export type LayerSet = 'jour' | 'nuit';

/** À l'ouverture de la télécommande : directement le bon mode, sans fondu. */
export function initialNightPhase(night: boolean): NightPhase {
  return night ? 'night' : 'day';
}

/**
 * La phase quand le mode voulu devient `night` : un fondu commence vers lui, ou repart dans l'autre sens s'il en suivait
 * un autre (LIGHT rappuyé en route). « Moins de mouvement » : sans fondu, le mode est posé d'un coup.
 */
export function nightPhase(prev: NightPhase, night: boolean, reducedMotion: boolean): NightPhase {
  if (reducedMotion) return night ? 'night' : 'day';
  if (night) return prev === 'night' || prev === 'to-night' ? prev : 'to-night';
  return prev === 'day' || prev === 'to-day' ? prev : 'to-day';
}

/** La fin du fondu (NIGHT_FADE_MS après son début) : le mode est posé. */
export function nightFadeDone(phase: NightPhase): NightPhase {
  if (phase === 'to-night') return 'night';
  if (phase === 'to-day') return 'day';
  return phase;
}

/**
 * Ce que montre une phase. Rien n'est plus coupé la nuit (décision de Rusmir du 15/12 au soir : « même la nuit tu as la
 * lumière du téléviseur qui arrive de face ») : le relief suit l'inclinaison dans toutes les phases.
 * - `nightShown` : la paire d'images fixes de nuit du rendu DOM est posée par-dessus le jour (sinon elle s'efface, en
 *   fondu) — c'est aussi l'état de LIGHT et l'encre de l'afficheur ;
 * - `reliefSet` : le jeu de couches que le canevas du relief doit montrer, celui du mode voulu dès le début du fondu ;
 * - `settled` : le rendu DOM est posé, hors de son fondu. Un canevas qui n'était pas à l'écran (première mesure, contexte
 *   rendu) n'apparaît qu'alors : sa première image, à la pose de repos, est exactement l'image fixe dessous.
 */
export function nightLayers(phase: NightPhase): { nightShown: boolean; reliefSet: LayerSet; settled: boolean } {
  const night = phase === 'to-night' || phase === 'night';
  return { nightShown: night, reliefSet: night ? 'nuit' : 'jour', settled: phase === 'day' || phase === 'night' };
}
