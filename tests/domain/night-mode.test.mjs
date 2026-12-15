import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { existsSync } from 'node:fs';
import { readText } from '../helpers/repo.mjs';
import {
  NIGHT_CHECK_MAX_MS, NIGHT_FADE_MS, NIGHT_STORAGE_KEY, PARIS, initialNightPhase, manualUntil, nightAt, nightCheckDelay,
  nightFadeDone, nightLayers, nightPhase, readNightChoice, sunTimes, toggleNight, writeNightChoice,
} from '../../src/components/player/remote/night-mode.ts';

// Le mode nuit de la télécommande rétro (tâche 13, spec 2026-12-15-telecommande-retro-design.md, § 8 bis et § 5 ligne
// LIGHT) : le coucher et le lever du soleil calculés pour Paris, la nuit entre les deux, le choix de LIGHT gardé jusqu'au
// prochain coucher ou lever, son stockage, et le fondu de 900 ms entre le jour et la nuit.

const ROOT = process.cwd();
const read = (rel) => readText(path.join(ROOT, rel));
const DIR = 'src/components/player/remote';
const MIN = 60_000;

/** Une heure locale de Paris, avec son décalage (+01:00 l'hiver, +02:00 l'été). */
const at = (date, hm, offset) => new Date(`${date}T${hm}:00${offset}`);
const near = (actual, expected, what) => {
  assert.ok(actual instanceof Date && Number.isFinite(actual.getTime()), `${what} : pas une date`);
  const gap = Math.abs(actual.getTime() - expected.getTime());
  assert.ok(gap <= 2 * MIN, `${what} : ${actual.toISOString()} au lieu de ${expected.toISOString()} (écart ${Math.round(gap / 1000)} s)`);
};

// Table publique relevée le 15/12/2026 sur timeanddate.com, « Sunrise, Sunset, and Daylength », Paris, France
// (https://www.timeanddate.com/sun/france/paris?month=3&year=2026, et month=6, 9, 10, 12) : « All times are local time
// for Paris. Time is adjusted for DST when applicable. » Heures à la minute, heure locale de Paris (décalage ajouté ici
// d'après la page : l'heure d'été commence le 29/03/2026 à 02:00 et finit le 25/10/2026 à 03:00).
// Recoupée le même jour avec https://api.sunrise-sunset.org/json?lat=48.8566&lng=2.3522&date=… (UTC, à la seconde) :
// 20/03 05:53:04Z / 18:03:01Z ; 21/06 03:46:55Z / 19:57:54Z ; 23/09 05:38:39Z / 17:47:14Z ; 21/12 07:41:09Z / 15:56:08Z ;
// 28/03 05:36:13Z / 18:15:03Z ; 29/03 05:34:07Z / 18:16:33Z ; 24/10 06:24:56Z / 16:44:37Z ; 25/10 06:26:30Z / 16:42:49Z ;
// 15/12 07:37:15Z / 15:54:09Z — partout à moins d'une minute de timeanddate.
const SEASONS = [
  // date, lever, coucher, décalage
  ['2026-03-20', '06:53', '19:03', '+01:00'], // équinoxe de mars
  ['2026-06-21', '05:46', '21:57', '+02:00'], // solstice de juin
  ['2026-09-23', '07:38', '19:46', '+02:00'], // équinoxe de septembre
  ['2026-12-21', '08:41', '16:56', '+01:00'], // solstice de décembre
];
const CLOCK_CHANGES = [
  ['2026-03-28', '06:36', '19:15', '+01:00'], // veille du passage à l'heure d'été
  ['2026-03-29', '07:34', '20:16', '+02:00'], // passage à l'heure d'été
  ['2026-10-24', '08:24', '18:44', '+02:00'], // veille du retour à l'heure d'hiver
  ['2026-10-25', '07:26', '17:42', '+01:00'], // retour à l'heure d'hiver
];
// Le 15/12/2026 (même table, month=12) : lever 08:37, coucher 16:54.
const DEC15 = { sunrise: at('2026-12-15', '08:37', '+01:00'), sunset: at('2026-12-15', '16:54', '+01:00') };

// ===== Le soleil à Paris =====

test('NUIT: Paris par défaut, aux coordonnées de la fiche', () => {
  assert.deepEqual(PARIS, { lat: 48.8566, lon: 2.3522 });
  const day = at('2026-06-21', '12:00', '+02:00');
  assert.deepEqual(sunTimes(day), sunTimes(day, PARIS));
});

test('NUIT: lever et coucher du soleil aux solstices et équinoxes 2026, à ± 2 min de la table publique', () => {
  for (const [date, rise, set, offset] of SEASONS) {
    const { sunrise, sunset } = sunTimes(at(date, '12:00', offset));
    near(sunrise, at(date, rise, offset), `${date} lever`);
    near(sunset, at(date, set, offset), `${date} coucher`);
  }
});

test('NUIT: changement d\'heure — l\'horloge saute d\'une heure, le soleil non', () => {
  for (const [date, rise, set, offset] of CLOCK_CHANGES) {
    const { sunrise, sunset } = sunTimes(at(date, '12:00', offset));
    near(sunrise, at(date, rise, offset), `${date} lever`);
    near(sunset, at(date, set, offset), `${date} coucher`);
  }
  // D'un jour à l'autre, les instants avancent de 24 h à quelques minutes près, quel que soit le décalage de l'horloge.
  const DAY = 24 * 60 * MIN;
  const d28 = sunTimes(at('2026-03-28', '12:00', '+01:00'));
  const d29 = sunTimes(at('2026-03-29', '12:00', '+02:00'));
  assert.ok(Math.abs(d29.sunset - d28.sunset - DAY) < 3 * MIN && Math.abs(d29.sunrise - d28.sunrise - DAY) < 3 * MIN);
  // Le jour est le jour civil de Paris : 23:30 UTC le 28/03, c'est déjà 00:30 le 29/03 à Paris ; 22:30 UTC le 24/10,
  // 00:30 le 25/10 (encore à l'heure d'été).
  assert.deepEqual(sunTimes(new Date('2026-03-28T23:30:00Z')), d29);
  assert.deepEqual(sunTimes(new Date('2026-10-24T22:30:00Z')), sunTimes(at('2026-10-25', '12:00', '+01:00')));
  // À la même heure de l'horloge, le jour ou la nuit selon le décalage du jour.
  assert.equal(nightAt(at('2026-03-28', '19:45', '+01:00'), null).night, true, '28/03 19:45 : après le coucher (19:15)');
  assert.equal(nightAt(at('2026-03-29', '19:45', '+02:00'), null).night, false, '29/03 19:45 : avant le coucher (20:16)');
  assert.equal(nightAt(at('2026-10-24', '07:45', '+02:00'), null).night, true, '24/10 07:45 : avant le lever (08:24)');
  assert.equal(nightAt(at('2026-10-25', '07:45', '+01:00'), null).night, false, '25/10 07:45 : après le lever (07:26)');
  assert.equal(nightAt(at('2026-10-24', '18:00', '+02:00'), null).night, false, '24/10 18:00 : avant le coucher (18:44)');
  assert.equal(nightAt(at('2026-10-25', '18:00', '+01:00'), null).night, true, '25/10 18:00 : après le coucher (17:42)');
});

test('NUIT: une date illisible ne casse rien', () => {
  const { sunrise, sunset } = sunTimes(new Date(Number.NaN));
  assert.ok(Number.isFinite(sunrise.getTime()) && Number.isFinite(sunset.getTime()) && sunrise < sunset);
});

// ===== Jour ou nuit, sans choix à la main =====

test('NUIT: sans choix, la nuit va du coucher au lever', () => {
  const day = '2026-12-15';
  const cases = [['00:30', true], ['03:00', true], ['08:30', true], ['08:45', false], ['12:00', false], ['16:50', false], ['17:00', true], ['23:59', true]];
  for (const [hm, night] of cases) assert.deepEqual(nightAt(at(day, hm, '+01:00'), null), { night, manual: null }, hm);
  // Aux instants mêmes : le lever ouvre le jour, le coucher ouvre la nuit.
  const { sunrise, sunset } = sunTimes(at(day, '12:00', '+01:00'));
  near(sunrise, DEC15.sunrise, 'lever du 15/12');
  near(sunset, DEC15.sunset, 'coucher du 15/12');
  assert.equal(nightAt(new Date(sunrise.getTime() - 1), null).night, true);
  assert.equal(nightAt(sunrise, null).night, false);
  assert.equal(nightAt(new Date(sunset.getTime() - 1), null).night, false);
  assert.equal(nightAt(sunset, null).night, true);
});

test('NUIT: manualUntil — le prochain coucher ou lever, toujours après maintenant', () => {
  const today = sunTimes(at('2026-12-15', '12:00', '+01:00'));
  const tomorrow = sunTimes(at('2026-12-16', '12:00', '+01:00'));
  assert.equal(manualUntil(at('2026-12-15', '03:00', '+01:00')), today.sunrise.getTime(), 'avant le lever : le lever');
  assert.equal(manualUntil(at('2026-12-15', '12:00', '+01:00')), today.sunset.getTime(), 'le jour : le coucher');
  assert.equal(manualUntil(at('2026-12-15', '22:00', '+01:00')), tomorrow.sunrise.getTime(), 'après le coucher : le lever du lendemain');
  assert.equal(manualUntil(new Date(at('2026-12-15', '23:59', '+01:00').getTime() + 59_999)), tomorrow.sunrise.getTime(), 'juste avant minuit');
  assert.equal(manualUntil(today.sunset), tomorrow.sunrise.getTime(), 'au coucher même : le suivant');
  assert.equal(manualUntil(today.sunrise), today.sunset.getTime(), 'au lever même : le suivant');
  const bad = manualUntil(new Date(Number.NaN));
  assert.ok(Number.isFinite(bad), 'jamais NaN');
});

// ===== LIGHT : le choix à la main =====

test('NUIT: LIGHT le jour — la nuit jusqu\'au coucher, puis l\'automatique', () => {
  const now = at('2026-12-15', '15:00', '+01:00');
  const { sunset } = sunTimes(now);
  const choice = toggleNight(now, null);
  assert.deepEqual(choice, { night: true, until: sunset.getTime() });
  assert.deepEqual(nightAt(at('2026-12-15', '16:00', '+01:00'), choice), { night: true, manual: choice });
  assert.deepEqual(nightAt(new Date(sunset.getTime() - 1), choice), { night: true, manual: choice });
  // Le coucher : le choix tombe, l'automatique dit nuit.
  assert.deepEqual(nightAt(sunset, choice), { night: true, manual: null });
  // Le lendemain matin, le jour revient de lui-même.
  assert.deepEqual(nightAt(at('2026-12-16', '10:00', '+01:00'), choice), { night: false, manual: null });
});

test('NUIT: LIGHT la nuit — le jour jusqu\'au lever, puis l\'automatique', () => {
  const now = at('2026-12-15', '22:00', '+01:00');
  const { sunrise } = sunTimes(at('2026-12-16', '12:00', '+01:00'));
  const choice = toggleNight(now, null);
  assert.deepEqual(choice, { night: false, until: sunrise.getTime() });
  assert.deepEqual(nightAt(at('2026-12-16', '03:00', '+01:00'), choice), { night: false, manual: choice });
  assert.deepEqual(nightAt(new Date(sunrise.getTime() + MIN), choice), { night: false, manual: null });
  // Le soir suivant, la nuit revient d'elle-même.
  assert.deepEqual(nightAt(at('2026-12-16', '17:30', '+01:00'), choice), { night: true, manual: null });
});

test('NUIT: LIGHT deux fois revient à l\'automatique ; un choix échu ou illisible ne compte pas', () => {
  const now = at('2026-12-15', '15:00', '+01:00');
  const choice = toggleNight(now, null);
  assert.equal(toggleNight(at('2026-12-15', '15:01', '+01:00'), choice), null, 'le second appui rend la main à l\'automatique');
  // Un choix échu ne s'inverse pas : LIGHT part de ce qu'on voit (l'automatique).
  const late = at('2026-12-15', '18:00', '+01:00');
  assert.deepEqual(toggleNight(late, choice), { night: false, until: manualUntil(late) });
  for (const bad of [{ night: true, until: Number.NaN }, { night: 'oui', until: now.getTime() + MIN }, { night: true }, {}, 42]) {
    assert.deepEqual(nightAt(now, bad), { night: false, manual: null }, JSON.stringify(bad));
  }
});

test('NUIT: horloge reculée — un choix qui enjambe un coucher ou un lever tombe', () => {
  // Choix fait le 15/12 à 15:00 : nuit jusqu'au coucher du 15/12. L'heure de l'appareil est ensuite remise au 14/12 à
  // midi : le choix n'est pas « échu », mais il enjamberait le coucher du 14/12 ; il tombe.
  const choice = toggleNight(at('2026-12-15', '15:00', '+01:00'), null);
  assert.deepEqual(nightAt(at('2026-12-14', '12:00', '+01:00'), choice), { night: false, manual: null });
});

// ===== Le stockage local =====

function memoryStorage(initial = {}) {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem: (k) => (data.has(k) ? data.get(k) : null),
    setItem: (k, v) => data.set(k, String(v)),
    removeItem: (k) => data.delete(k),
  };
}

test('NUIT: le choix est gardé sous « telecommande-lumiere », relu tel quel, effacé quand il tombe', () => {
  assert.equal(NIGHT_STORAGE_KEY, 'telecommande-lumiere');
  const s = memoryStorage();
  const choice = { night: true, until: 1_797_000_000_000 };
  writeNightChoice(s, choice);
  assert.deepEqual(JSON.parse(s.data.get('telecommande-lumiere')), choice);
  assert.deepEqual(readNightChoice(s), choice);
  writeNightChoice(s, null);
  assert.equal(s.data.has('telecommande-lumiere'), false);
  assert.equal(readNightChoice(s), null);
});

test('NUIT: stockage illisible → aucun choix, jamais d\'erreur', () => {
  const throwing = { getItem: () => { throw new Error('SecurityError'); }, setItem: () => { throw new Error('QuotaExceededError'); }, removeItem: () => { throw new Error('SecurityError'); } };
  assert.equal(readNightChoice(throwing), null);
  assert.doesNotThrow(() => writeNightChoice(throwing, { night: true, until: 1 }));
  assert.doesNotThrow(() => writeNightChoice(throwing, null));
  assert.equal(readNightChoice(null), null);
  assert.equal(readNightChoice(undefined), null);
  assert.doesNotThrow(() => writeNightChoice(null, { night: true, until: 1 }));
  for (const raw of ['{', 'null', '[]', '42', '"nuit"', '{"night":"oui","until":1}', '{"night":true}', '{"night":true,"until":"demain"}', '{"until":1}', '{"night":true,"until":1e400}']) {
    assert.equal(readNightChoice(memoryStorage({ 'telecommande-lumiere': raw })), null, raw);
  }
});

// ===== Quand regarder l'heure =====

test('NUIT: le prochain coup d\'œil à l\'horloge — au prochain coucher ou lever, au plus tard dans une minute', () => {
  assert.equal(NIGHT_CHECK_MAX_MS, 60_000);
  const { sunset } = sunTimes(at('2026-12-15', '12:00', '+01:00'));
  assert.equal(nightCheckDelay(new Date(sunset.getTime() - 10_000), null), 10_000);
  assert.equal(nightCheckDelay(at('2026-12-15', '12:00', '+01:00'), null), NIGHT_CHECK_MAX_MS);
  // Jamais nul ni négatif, jamais NaN.
  assert.ok(nightCheckDelay(new Date(sunset.getTime() - 1), null) >= 1);
  const bad = nightCheckDelay(new Date(Number.NaN), null);
  assert.ok(Number.isFinite(bad) && bad > 0 && bad <= NIGHT_CHECK_MAX_MS);
});

// ===== Le fondu entre le jour et la nuit =====

test('NUIT: le fondu — 900 ms, le jour reste tel qu\'il est affiché pendant tout le fondu, et rien ne saute', () => {
  assert.equal(NIGHT_FADE_MS, 900);
  // À l'ouverture : directement le bon mode, sans fondu.
  assert.equal(initialNightPhase(true), 'night');
  assert.equal(initialNightPhase(false), 'day');
  // Jour → nuit → jour.
  assert.equal(nightPhase('day', false, false), 'day');
  assert.equal(nightPhase('day', true, false), 'to-night');
  assert.equal(nightPhase('to-night', true, false), 'to-night');
  assert.equal(nightFadeDone('to-night'), 'night');
  assert.equal(nightPhase('night', true, false), 'night');
  assert.equal(nightPhase('night', false, false), 'to-day');
  assert.equal(nightFadeDone('to-day'), 'day');
  assert.equal(nightFadeDone('day'), 'day');
  assert.equal(nightFadeDone('night'), 'night');
  // LIGHT rappuyé pendant le fondu : il repart dans l'autre sens.
  assert.equal(nightPhase('to-night', false, false), 'to-day');
  assert.equal(nightPhase('to-day', true, false), 'to-night');
  // « Moins de mouvement » : sans fondu.
  assert.equal(nightPhase('day', true, true), 'night');
  assert.equal(nightPhase('night', false, true), 'day');
  assert.equal(nightPhase('to-night', false, true), 'day');
  assert.equal(nightPhase('to-day', true, true), 'night');
  // Ce que montre chaque phase (tâche 13d : le relief la nuit aussi, plus rien n'est coupé) : la paire de nuit du rendu
  // DOM, posée en fondu ; le jeu de couches que le canevas du relief doit montrer ; et si le rendu DOM est posé (hors de
  // son fondu), seul moment où un canevas qui n'était pas montré peut apparaître sans saut.
  assert.deepEqual(nightLayers('day'), { nightShown: false, reliefSet: 'jour', settled: true });
  assert.deepEqual(nightLayers('to-night'), { nightShown: true, reliefSet: 'nuit', settled: false });
  assert.deepEqual(nightLayers('night'), { nightShown: true, reliefSet: 'nuit', settled: true });
  assert.deepEqual(nightLayers('to-day'), { nightShown: false, reliefSet: 'jour', settled: false });
});

// ===== Gardes statiques =====

test('NUIT: la logique est pure et chargeable telle quelle', () => {
  const src = read(`${DIR}/night-mode.ts`);
  assert.ok(!/from 'react'/.test(src), 'aucun React');
  for (const m of src.matchAll(/^import (?!type)[^;]*from '([^']+)'/gm)) assert.ok(m[1].endsWith('.ts'), `import de valeur avec extension : ${m[1]}`);
  // Le jour civil de Paris vient du module qui le dit déjà pour la borne.
  assert.ok(src.includes('parisDay('), 'jour civil de Paris : parisDay (src/utils/server-date.ts)');
});

test('NUIT: le crochet lit et écrit le choix sous try, suit l\'horloge et la page revenue', () => {
  const rel = `${DIR}/useNightMode.ts`;
  assert.ok(existsSync(path.join(ROOT, rel)), `${rel} manque`);
  const src = read(rel);
  assert.ok(/try \{[^}]*localStorage/.test(src), 'localStorage lu sous try (son accès même peut lever)');
  for (const fn of ['readNightChoice(', 'writeNightChoice(', 'nightAt(', 'toggleNight(', 'nightCheckDelay(', 'nightPhase(', 'nightFadeDone(', 'initialNightPhase(']) {
    assert.ok(src.includes(fn), `${fn} de la logique pure`);
  }
  assert.ok(/addEventListener\('visibilitychange'/.test(src) && /removeEventListener\('visibilitychange'/.test(src), 'page revenue : on regarde l\'heure');
  assert.ok(src.includes('clearTimeout('), 'minuteurs arrêtés');
  assert.ok(src.includes('NIGHT_FADE_MS'), 'la fin du fondu');
  assert.ok(src.includes('useReducedMotion('), '« moins de mouvement » : sans fondu');
});

test('NUIT: la télécommande pose la paire de nuit sur le jour, le relief par-dessus, jour et nuit ; LIGHT inverse', () => {
  const src = read(`${DIR}/RetroRemote.tsx`);
  assert.ok(src.includes('useNightMode('), 'le mode nuit');
  assert.ok(src.includes('images.nuit.releve') && src.includes('images.nuit.enfonce'), 'la paire de nuit (l\'image fixe de la nuit, repli)');
  assert.ok(/telephone\[here\]\.nuit\b/.test(src), 'la variante de TÉLÉPHONE de nuit');
  assert.ok(src.includes('nightLayers('), 'ce que montre la phase vient de la logique pure');
  // Le relief ne s'éteint plus la nuit (tâche 13d) : il reçoit le jeu de couches de la phase, et si le rendu DOM est posé.
  assert.ok(/<RemoteRelief\b[^>]*set=\{layers\.reliefSet\}/.test(src), 'le jeu de couches suit la phase');
  assert.ok(/<RemoteRelief\b[^>]*settled=\{layers\.settled\}/.test(src), 'le rendu DOM posé dessous');
  assert.ok(!/<RemoteRelief\b[^>]*enabled=/.test(src) && !src.includes('dayLight'), 'plus de relief coupé la nuit');
  // Ordre d'empilement : le rendu DOM du jour (photo, touches), sa paire de nuit en fondu, le canevas du relief qui les
  // couvre jour et nuit, puis voyants, diode, afficheur, zones d'appui.
  const press = src.indexOf('styles.press');
  const night = src.indexOf('styles.night');
  const relief = src.indexOf('<RemoteRelief');
  assert.ok(press > 0 && night > press, 'la paire de nuit par-dessus le jour du rendu DOM');
  assert.ok(relief > night, 'le canevas du relief par-dessus le rendu DOM, jour et nuit');
  assert.ok(relief < src.indexOf('styles.lamp'), 'voyants, diode, afficheur et zones d\'appui au-dessus');
  assert.ok(/--night-fade/.test(src) && src.includes('NIGHT_FADE_MS'), 'la durée du fondu vient de la constante');
  assert.ok(/onLight:\s*night\.toggle/.test(src), 'LIGHT inverse jour et nuit');
  assert.ok(/aria-pressed=\{key === 'light'/.test(src), 'LIGHT dit son état aux lecteurs d\'écran');
  // Le canevas : ni `enabled: true` en dur, ni `enabled` du tout ; le crochet ne reçoit que `drawing`.
  const canvas = read(`${DIR}/RemoteCanvas.tsx`);
  assert.ok(!/enabled/.test(canvas), 'plus d\'interrupteur dans le canevas');
  assert.ok(/useTiltLight\(\{ drawing \}\)/.test(canvas), 'RemoteRelief passe `drawing` au crochet');
  // LIGHT : clac et enfoncement comme les autres, diode éteinte, et l'inversion.
  const hook = read(`${DIR}/useRemoteKeys.ts`);
  assert.ok(hook.includes("if (key !== 'light') lightDiode();"), 'LIGHT n\'allume pas la diode infrarouge');
  assert.ok(/case 'light': return l\.onLight\(\);/.test(hook), 'LIGHT appelle onLight');
  // La feuille : le fondu en opacité, et l'encre de l'afficheur la nuit.
  const css = read(`${DIR}/RetroRemote.module.css`);
  assert.ok(/\.night\s*\{[^}]*transition:[^}]*opacity var\(--night-fade\)/.test(css), 'fondu de la nuit sur --night-fade');
  assert.ok(/\.nightOn\s*\{[^}]*opacity:\s*1/.test(css), 'la nuit posée');
  assert.ok(/\.lcdNight\b/.test(css), 'l\'encre de l\'afficheur la nuit');
});
