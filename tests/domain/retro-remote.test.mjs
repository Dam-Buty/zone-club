import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { existsSync, readFileSync } from 'node:fs';
import { readText, walkFiles } from '../helpers/repo.mjs';
import {
  REMOTE_KEYS, REMOTE_LAMPS, REMOTE_MESSAGE_MS, REMOTE_MIN_HIT_PX, REMOTE_REWIND_MS, REMOTE_LCD_SCROLL_LEAD_MS,
  REMOTE_LCD_SCROLL_TAIL_MS, REMOTE_LCD_SCROLL_PX_PER_S, fitRemote, hitZone, keyAction, keyLabel, lcdScroll, rewindShown,
  volumeStep, confirmLcd,
} from '../../src/components/player/remote/remote-logic.ts';
// Import par espace de noms (RL) : une fonction absente fait échouer son test, pas le chargement du fichier.
import * as RL from '../../src/components/player/remote/remote-logic.ts';
import { remotePressClick } from '../../src/components/player/remote/remote-haptics.ts';
import { CAST_ACK_TIMEOUT_MS } from '../../src/cast/cast-machine.ts';
import { VF, VO, VOSTFR, parseVersionChoice } from '../../src/utils/version-choice.ts';

// La télécommande photographiée (tâche 10, spec 2026-12-15-telecommande-retro-design.md, § 5 à 9.1) : ce que fait chaque
// touche, les zones d'appui posées sur le vrai fichier de suivi, le compteur du retour au début, le défilement de
// l'afficheur, le clac ; puis les gardes statiques de ce que seul le texte des composants peut montrer.

const ROOT = process.cwd();
const read = (rel) => readText(path.join(ROOT, rel));
const DIR = 'src/components/player/remote';
const COMPONENT = `${DIR}/RetroRemote.tsx`;
const CSS = `${DIR}/RetroRemote.module.css`;
const HAPTICS = `${DIR}/remote-haptics.ts`;
const HOOK = `${DIR}/useRemoteKeys.ts`;
const SUIVI = JSON.parse(read('public/telecommande/suivi.json'));

// ===== Ce que fait chaque touche =====

const FULL = { vf: true, vo: true, fr: true, en: true };
const idle = { busy: false, scan: null, swapping: false, muted: false, offer: FULL, current: VF, subtitleSize: 'normal' };
const act = (key, ctx = {}) => keyAction(key, { ...idle, ...ctx });

test('TÉLÉCOMMANDE PHOTO: chaque touche, la télé libre', () => {
  assert.deepEqual(act('play'), { kind: 'toggle' });
  assert.deepEqual(act('back'), { kind: 'scan', direction: -1 });
  assert.deepEqual(act('ff'), { kind: 'scan', direction: 1 });
  assert.deepEqual(act('rew'), { kind: 'restart' });
  assert.deepEqual(act('stop'), { kind: 'stop' });
  assert.deepEqual(act('mute'), { kind: 'mute' });
  assert.deepEqual(act('tv'), { kind: 'message', text: 'DÉJÀ SUR LA TV' });
  // LIGHT inverse jour et nuit (tâche 13) : rien ne part vers la télé.
  assert.deepEqual(act('light'), { kind: 'light' });
  assert.deepEqual(act('vol-plus'), { kind: 'volume', direction: 1 });
  assert.deepEqual(act('vol-moins'), { kind: 'volume', direction: -1 });
  // ▲ rétablit le son coupé, comme sur une télé ; ▼ baisse toujours.
  assert.deepEqual(act('vol-plus', { muted: true }), { kind: 'mute' });
  assert.deepEqual(act('vol-moins', { muted: true }), { kind: 'volume', direction: -1 });
});

test('TÉLÉCOMMANDE PHOTO: TAILLE ST fait défiler normale → grande → très grande → normale, et le dit', () => {
  assert.deepEqual(act('taille-st'), { kind: 'subtitle-size', size: 'grand', text: 'ST GRAND' });
  assert.deepEqual(act('taille-st', { subtitleSize: 'grand' }), { kind: 'subtitle-size', size: 'tres-grand', text: 'ST TRÈS GRAND' });
  assert.deepEqual(act('taille-st', { subtitleSize: 'tres-grand' }), { kind: 'subtitle-size', size: 'normal', text: 'ST NORMAL' });
});

test('TÉLÉCOMMANDE PHOTO: VF, VO, ST FR, ST EN passent par la version, ou disent ce qui manque', () => {
  const VO_STEN = parseVersionChoice('vo', 'en');
  // VO = VOSTFR quand le film a des sous-titres français ; la langue déjà jouée ne recharge rien.
  assert.deepEqual(act('vo'), { kind: 'version', version: VOSTFR });
  assert.deepEqual(act('vf'), { kind: 'none' });
  assert.deepEqual(act('vf', { current: VOSTFR }), { kind: 'version', version: VF });
  assert.deepEqual(act('vo', { offer: { ...FULL, fr: false } }), { kind: 'version', version: VO });
  // ST FR coupe les sous-titres déjà affichés ; ST EN les met sur la piste qui joue.
  assert.deepEqual(act('st-fr', { current: VOSTFR }), { kind: 'version', version: VO });
  assert.deepEqual(act('st-en', { current: VOSTFR }), { kind: 'version', version: VO_STEN });
  // Aucune touche morte : ce qui n'existe pas le dit sur l'afficheur.
  assert.deepEqual(act('vf', { offer: { ...FULL, vf: false }, current: VOSTFR }), { kind: 'message', text: 'PAS DE VF POUR CE FILM' });
  assert.deepEqual(act('vo', { offer: { ...FULL, vo: false } }), { kind: 'message', text: 'PAS DE VO POUR CE FILM' });
  assert.deepEqual(act('st-en', { offer: { ...FULL, en: false } }), { kind: 'message', text: 'PAS DE ST EN POUR CE FILM' });
  assert.deepEqual(act('st-fr', { offer: { ...FULL, fr: false } }), { kind: 'message', text: 'PAS DE ST FR POUR CE FILM' });
  // Sans version lisible, rien ne part, mais l'appui se voit.
  for (const key of ['vf', 'vo', 'st-fr', 'st-en']) assert.deepEqual(act(key, { current: null }), { kind: 'blink' }, key);
});

test('TÉLÉCOMMANDE PHOTO: pendant qu\'une commande attend la télé (§ 6.4)', () => {
  const busy = { busy: true };
  // STOP, TV, LIGHT agissent toujours ; le volume s'accumule.
  assert.deepEqual(act('stop', busy), { kind: 'stop' });
  assert.deepEqual(act('tv', busy), { kind: 'message', text: 'DÉJÀ SUR LA TV' });
  assert.deepEqual(act('light', busy), { kind: 'light' });
  assert.deepEqual(act('vol-plus', busy), { kind: 'volume', direction: 1 });
  assert.deepEqual(act('vol-moins', busy), { kind: 'volume', direction: -1 });
  // Les autres commandes du film : la diode clignote deux fois, rien ne part.
  for (const key of ['play', 'back', 'ff', 'rew', 'mute', 'vf', 'vo', 'st-fr', 'st-en', 'taille-st']) {
    assert.deepEqual(act(key, busy), { kind: 'blink' }, key);
  }
  // ▲ son coupé : rétablir le son est une commande, elle attendrait — clignotement, jamais un appui perdu sans signe.
  assert.deepEqual(act('vol-plus', { busy: true, muted: true }), { kind: 'blink' });
  // Pendant un défilement, PLAY/PAUSE, BACK et FF restent actifs.
  const scan = { busy: true, scan: { id: 1, direction: 1, speed: 2, lastAt: 0 } };
  assert.deepEqual(act('play', scan), { kind: 'toggle' });
  assert.deepEqual(act('ff', scan), { kind: 'scan', direction: 1 });
  assert.deepEqual(act('back', scan), { kind: 'scan', direction: -1 });
  assert.deepEqual(act('rew', scan), { kind: 'blink' });
});

test('TÉLÉCOMMANDE PHOTO: pendant un changement de version (§ 6.5)', () => {
  const swap = { swapping: true };
  for (const key of ['play', 'back', 'ff', 'rew', 'mute', 'vf', 'vo', 'st-fr', 'st-en', 'taille-st']) {
    assert.deepEqual(act(key, swap), { kind: 'blink' }, key);
  }
  assert.deepEqual(act('stop', swap), { kind: 'stop' });
  assert.deepEqual(act('tv', swap), { kind: 'message', text: 'DÉJÀ SUR LA TV' });
  assert.deepEqual(act('vol-moins', swap), { kind: 'volume', direction: -1 });
  assert.deepEqual(act('light', swap), { kind: 'light' });
  // La télé recharge : un « rétablir le son » serait ignoré par la machine.
  assert.deepEqual(act('vol-plus', { swapping: true, muted: true }), { kind: 'blink' });
});

// Tâche 13b : STOP en arrêt de magnétoscope (spec § 5, ligne ■ STOP, réécrite le 15/12).
test('TÉLÉCOMMANDE PHOTO: à l\'arrêt (STOP), PLAY recharge, REW ramène au début, le reste ne charge jamais rien', () => {
  const halted = { halted: true };
  assert.deepEqual(act('stop'), { kind: 'stop' }, 'en lecture, STOP arrête');
  assert.deepEqual(act('stop', halted), { kind: 'none' }, 'déjà arrêtée : rien de plus');
  assert.deepEqual(act('play', halted), { kind: 'replay' }, 'PLAY relance le film à la position gardée');
  assert.deepEqual(act('rew', halted), { kind: 'restart' }, '⏮ REW ramène la position gardée à 0:00:00');
  // VF / VO / ST changent le choix retenu (castVersion le retient sans charger) ; TAILLE ST est retenue pour le chargement.
  assert.deepEqual(act('vo', halted), { kind: 'version', version: VOSTFR });
  assert.deepEqual(act('st-fr', halted), { kind: 'version', version: parseVersionChoice('vf', 'fr') });
  assert.deepEqual(act('taille-st', halted), { kind: 'subtitle-size', size: 'grand', text: 'ST GRAND' });
  // BACK, FF, MUTE, VOL : rien à commander sur une télé à l'accueil — la diode clignote, jamais un chargement.
  for (const key of ['back', 'ff', 'mute', 'vol-plus', 'vol-moins']) assert.deepEqual(act(key, halted), { kind: 'blink' }, key);
  assert.deepEqual(act('vol-plus', { halted: true, muted: true }), { kind: 'blink' });
  // TV, LIGHT : comme toujours.
  assert.deepEqual(act('tv', halted), { kind: 'message', text: 'DÉJÀ SUR LA TV' });
  assert.deepEqual(act('light', halted), { kind: 'light' });
  // L'accusé de l'arrêt en route : la règle de l'attente (§ 6.4) passe d'abord.
  assert.deepEqual(act('play', { halted: true, busy: true }), { kind: 'blink' });
  assert.deepEqual(act('stop', { halted: true, busy: true }), { kind: 'none' });
});

test('TÉLÉCOMMANDE PHOTO: le volume par pas de 5, jamais hors de 0..100', () => {
  assert.equal(volumeStep(0.6, 1), 0.65);
  assert.equal(volumeStep(0.6, -1), 0.55);
  // Un volume réglé ailleurs (0,28) va au pas suivant, sans en sauter un.
  assert.equal(volumeStep(0.28, 1), 0.3);
  assert.equal(volumeStep(0.28, -1), 0.25);
  assert.equal(volumeStep(0.3, 1), 0.35);
  assert.equal(volumeStep(1, 1), 1);
  assert.equal(volumeStep(0, -1), 0);
  assert.equal(volumeStep(Number.NaN, 1), 0.05);
});

// ===== Le compteur de ⏮ REW =====

test('TÉLÉCOMMANDE PHOTO: ⏮ REW — le compteur défile jusqu\'à 0, puis rend la main à la télé', () => {
  const r = { from: 2530, at: 1000 };
  assert.deepEqual(rewindShown(r, 1000, 2530), { position: 2530, over: false });
  const mid = rewindShown(r, 1000 + REMOTE_REWIND_MS / 2, 2530);
  assert.ok(mid.position > 0 && mid.position < 2530 / 2, `vite d'abord, puis ralentit (${mid.position})`);
  // La télé au début pendant le défilement : le compteur finit quand même sa course.
  assert.equal(rewindShown(r, 1000 + REMOTE_REWIND_MS / 2, 0).over, false);
  // Arrivé à 0, il y reste tant que la télé n'a pas dit qu'elle est au début…
  assert.deepEqual(rewindShown(r, 1000 + REMOTE_REWIND_MS, 2530), { position: 0, over: false });
  // … et la lui rend dès qu'elle l'a dit, même si la lecture a repris depuis (`lowest`), ou à l'échéance des accusés.
  assert.deepEqual(rewindShown(r, 1000 + REMOTE_REWIND_MS + 10, 0), { position: 0, over: true });
  assert.equal(rewindShown(r, 1000 + REMOTE_REWIND_MS + CAST_ACK_TIMEOUT_MS - 1, 2530).over, false);
  assert.equal(rewindShown(r, 1000 + REMOTE_REWIND_MS + CAST_ACK_TIMEOUT_MS, 2530).over, true);
  // Rien de dit par la télé (aucune position depuis l'appui) : seule l'échéance rend la main.
  assert.equal(rewindShown(r, 1000 + REMOTE_REWIND_MS + 10, Number.POSITIVE_INFINITY).over, false);
  // Jamais NaN.
  const bad = rewindShown({ from: Number.NaN, at: 0 }, 100, 0);
  assert.ok(Number.isFinite(bad.position));
});

// ===== L'afficheur =====

test('TÉLÉCOMMANDE PHOTO: un texte trop long défile ; un message reste au moins REMOTE_MESSAGE_MS', () => {
  assert.deepEqual(lcdScroll(0), { leadMs: 0, travelMs: 0, totalMs: REMOTE_MESSAGE_MS });
  assert.deepEqual(lcdScroll(Number.NaN), { leadMs: 0, travelMs: 0, totalMs: REMOTE_MESSAGE_MS });
  const long = lcdScroll(500);
  assert.equal(long.leadMs, REMOTE_LCD_SCROLL_LEAD_MS);
  assert.equal(long.travelMs, (500 / REMOTE_LCD_SCROLL_PX_PER_S) * 1000);
  assert.equal(long.totalMs, REMOTE_LCD_SCROLL_LEAD_MS + long.travelMs + REMOTE_LCD_SCROLL_TAIL_MS);
  assert.ok(lcdScroll(1).totalMs >= REMOTE_MESSAGE_MS);
});

// ===== Les touches et les zones d'appui, sur le vrai fichier de suivi =====

test('TÉLÉCOMMANDE PHOTO: les 17 touches du suivi, chacune avec son nom pour les lecteurs d\'écran', () => {
  assert.deepEqual([...REMOTE_KEYS].sort(), Object.keys(SUIVI.touches).sort());
  for (const from of ['kiosk', 'store']) {
    for (const here of ['telephone', 'ordinateur', 'tablette']) {
      for (const key of REMOTE_KEYS) assert.ok(keyLabel(key, { here, from }).trim().length > 1, `${key} sans nom`);
    }
  }
  assert.equal(keyLabel('telephone', { here: 'telephone', from: 'store' }), 'Téléphone');
  assert.equal(keyLabel('telephone', { here: 'tablette', from: 'store' }), 'Tablette');
  assert.equal(keyLabel('telephone', { here: 'ordinateur', from: 'store' }), 'Ordinateur');
  assert.equal(keyLabel('retour', { here: 'telephone', from: 'kiosk' }), 'Retour à la borne');
  assert.equal(keyLabel('retour', { here: 'telephone', from: 'store' }), 'Retour au vidéoclub');
  // Les voyants que la page allume sont ceux du suivi.
  for (const lamp of REMOTE_LAMPS) assert.ok(SUIVI.voyants[lamp], `voyant ${lamp} absent du suivi`);
});

test('TÉLÉCOMMANDE PHOTO: la variante de TÉLÉPHONE recouvre exactement la touche enfoncée', () => {
  // Le composant montre la variante (TÉLÉPHONE, ORDINATEUR, TABLETTE) relevée ET enfoncée sur ce seul rectangle.
  assert.deepEqual(SUIVI.touches.telephone.repeint, SUIVI.varianteTelephone);
  for (const here of ['telephone', 'ordinateur', 'tablette']) {
    const v = SUIVI.images.telephone[here].fixe;
    assert.ok(v.releve && v.enfonce, here);
  }
});

const SCREENS = [[360, 780], [393, 852], [412, 915], [1440, 900], [320, 568]];

test('TÉLÉCOMMANDE PHOTO: chaque zone d\'appui fait au moins 48 px, couvre sa touche, reste visible, sans chevauchement', () => {
  const [w, h] = SUIVI.taille;
  for (const [sw, sh] of SCREENS) {
    const fit = fitRemote({ w, h, zoneTop: SUIVI.zoneUtile.haut, zoneBottom: SUIVI.zoneUtile.bas }, { w: sw, h: sh });
    const bounds = { x0: 0, y0: fit.cropTop / fit.scale, x1: w, y1: h - fit.cropBottom / fit.scale };
    const zones = REMOTE_KEYS.map((key) => [key, SUIVI.touches[key], hitZone(SUIVI.touches[key], REMOTE_MIN_HIT_PX / fit.scale, bounds)]);
    for (const [key, t, z] of zones) {
      const where = `${sw}x${sh} ${key}`;
      assert.ok(z.l * fit.scale >= REMOTE_MIN_HIT_PX - 1e-6 && z.h * fit.scale >= REMOTE_MIN_HIT_PX - 1e-6, `${where} : ${z.l * fit.scale}×${z.h * fit.scale} px`);
      assert.ok(z.x <= t.x && z.y <= t.y && z.x + z.l >= t.x + t.l && z.y + z.h >= t.y + t.h, `${where} couvre sa touche`);
      assert.ok(z.y >= bounds.y0 - 1e-6 && z.y + z.h <= bounds.y1 + 1e-6 && z.x >= 0 && z.x + z.l <= w, `${where} reste visible`);
    }
    for (let i = 0; i < zones.length; i += 1) {
      for (let j = i + 1; j < zones.length; j += 1) {
        const [ka, , a] = zones[i];
        const [kb, , b] = zones[j];
        const apart = a.x + a.l <= b.x || b.x + b.l <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y;
        assert.ok(apart, `${sw}x${sh} : ${ka} et ${kb} se chevauchent`);
      }
    }
  }
});

test('TÉLÉCOMMANDE PHOTO: hitZone n\'agrandit que ce qui est trop petit, et jamais hors de l\'image visible', () => {
  const big = { x: 100, y: 100, l: 200, h: 200 };
  assert.deepEqual(hitZone(big, 48, { x0: 0, y0: 0, x1: 1000, y1: 1000 }), big);
  assert.deepEqual(hitZone({ x: 100, y: 100, l: 20, h: 40 }, 60, { x0: 0, y0: 0, x1: 1000, y1: 1000 }), { x: 80, y: 90, l: 60, h: 60 });
  // Collée au bord visible : la zone se pousse vers l'intérieur au lieu d'en sortir.
  assert.deepEqual(hitZone({ x: 0, y: 10, l: 100, h: 20 }, 60, { x0: 0, y0: 5, x1: 1000, y1: 1000 }), { x: 0, y: 5, l: 100, h: 60 });
});

// ===== Le clac (§ 6.2) =====

test('TÉLÉCOMMANDE PHOTO: le clac — 10 ms, sans vibreur ou refusé : rien, jamais d\'erreur', () => {
  const calls = [];
  const restore = Object.getOwnPropertyDescriptor(navigator, 'vibrate');
  try {
    Object.defineProperty(navigator, 'vibrate', { value: (ms) => { calls.push(ms); return true; }, configurable: true });
    remotePressClick();
    assert.deepEqual(calls, [10]);
    Object.defineProperty(navigator, 'vibrate', { value: () => { throw new Error('refusé'); }, configurable: true });
    assert.doesNotThrow(() => remotePressClick());
    Object.defineProperty(navigator, 'vibrate', { value: undefined, configurable: true });
    assert.doesNotThrow(() => remotePressClick());
  } finally {
    if (restore) Object.defineProperty(navigator, 'vibrate', restore);
    else delete navigator.vibrate;
  }
});

// ===== Gardes statiques =====

test('TÉLÉCOMMANDE PHOTO: les quatre fichiers existent, aucun bouton grisé', () => {
  for (const rel of [COMPONENT, CSS, HAPTICS, HOOK]) {
    assert.ok(existsSync(path.join(ROOT, rel)), `${rel} manque`);
    assert.ok(!/disabled/i.test(read(rel)), `${rel} : un bouton grisé avale l'appui sur mobile sans rien dire`);
  }
});

test('TÉLÉCOMMANDE PHOTO: navigator.vibrate n\'est appelé qu\'à un seul endroit', () => {
  const haptics = read(HAPTICS);
  assert.ok(haptics.includes('navigator.vibrate('), 'le clac est dans remote-haptics.ts');
  assert.ok(/try \{/.test(haptics) && /typeof navigator\.vibrate !== 'function'/.test(haptics), 'gardé : absence de l\'API, refus');
  assert.ok(!/^import /m.test(haptics), 'sans import : chargé tel quel par Node');
  for (const file of walkFiles(path.join(ROOT, 'src'))) {
    if (file.endsWith(path.join('remote', 'remote-haptics.ts'))) continue;
    assert.ok(!/\bvibrate\s*\(/.test(readText(file)), `${path.relative(ROOT, file)} appelle vibrate : seul remote-haptics.ts le fait`);
  }
});

test('TÉLÉCOMMANDE PHOTO: toutes les positions viennent du fichier de suivi', () => {
  const src = read(COMPONENT);
  assert.ok(/from '(\.\.\/){4}public\/telecommande\/suivi\.json'/.test(src), 'le composant lit public/telecommande/suivi.json');
  for (const rel of [COMPONENT, HOOK]) {
    const text = read(rel);
    assert.ok(!/\d(\.\d+)?px\b/.test(text), `${rel} : aucun nombre de pixels écrit en dur`);
    assert.ok(!/\b(left|top|width|height|right|bottom)\s*:\s*-?\d/.test(text), `${rel} : aucune position numérique en dur`);
  }
  assert.ok(!/(^|[\s;{])(left|top|width|height)\s*:\s*-?\d+(\.\d+)?px/m.test(read(CSS)), 'la feuille ne place rien en pixels');
  // Le rendu DOM : la paire « fixe » et la paire de nuit (tâche 13, voir night-mode.test.mjs) ; les couches du jour sont
  // lues par RemoteCanvas.tsx seul (tâche 12, voir remote-light.test.mjs).
  assert.ok(src.includes('images.fixe'), 'image fixe');
  assert.ok(src.includes('images.nuit'), 'paire de nuit');
  assert.ok(!/images\.jour\b/.test(src), 'les couches du jour ne sont pas dans le rendu DOM (RemoteCanvas.tsx)');
  assert.ok(src.includes('varianteTelephone') && src.includes('images.telephone'), 'la variante de TÉLÉPHONE est posée sur son rectangle');
  assert.ok(src.includes('repeint'), 'la touche enfoncée reprend son rectangle « repeint »');
  assert.ok(src.includes('dyEnfonce'), 'le voyant descend avec sa touche');
  assert.ok(src.includes('fitRemote(') && src.includes('hitZone(') && src.includes('REMOTE_MIN_HIT_PX'), 'adaptation à l\'écran et zones de 48 px');
});

test('TÉLÉCOMMANDE PHOTO: chaque touche a un nom, l\'afficheur est annoncé poliment', () => {
  const src = read(COMPONENT);
  const buttons = src.match(/<button\b[\s\S]*?>/g) ?? [];
  assert.ok(buttons.length >= 1, 'les touches sont des boutons');
  for (const b of buttons) assert.ok(/aria-label=\{keyLabel\(/.test(b), `bouton sans aria-label : ${b.slice(0, 80)}`);
  assert.ok(/REMOTE_KEYS\.map\(/.test(src), 'un bouton par touche du suivi');
  assert.ok(src.includes('aria-live="polite"'), 'l\'afficheur a aria-live="polite"');
  // Le compteur change chaque seconde : il ne doit pas être lu à chaque fois.
  assert.ok(src.includes('role="timer"'), 'le compteur est un minuteur, consultable sans être annoncé');
});

test('TÉLÉCOMMANDE PHOTO: police de l\'afficheur en une seule propriété, hauteur en dvh, fondu de la course', () => {
  const css = read(CSS);
  assert.ok(/--remote-lcd-font:\s*'Courier Prime', 'Courier New', monospace;/.test(css), 'Courier Prime, à un seul endroit');
  assert.equal((css.match(/--remote-lcd-font:/g) ?? []).length, 1, 'une seule définition');
  assert.ok(/font-family:\s*var\(--remote-lcd-font\)/.test(css));
  // Courier Prime (choix de Rusmir), servie par le site depuis public/fonts/, licence et provenance écrites.
  const face = css.match(/@font-face\s*\{([^}]*)\}/)?.[1] ?? '';
  assert.ok(/font-family:\s*'Courier Prime'/.test(face), '@font-face de Courier Prime');
  assert.ok(/font-weight:\s*700/.test(face) && /font-display:\s*swap/.test(face), 'graisse 700, font-display: swap');
  assert.ok(face.includes("url('/fonts/courier-prime-latin-700-normal.woff2') format('woff2')"), 'servie depuis public/fonts/');
  const file = path.join(ROOT, 'public/fonts/courier-prime-latin-700-normal.woff2');
  assert.ok(existsSync(file), 'le fichier de police est dans le dépôt');
  assert.equal(readFileSync(file).subarray(0, 4).toString('latin1'), 'wOF2', 'un vrai WOFF2');
  assert.ok(css.includes('SIL Open Font License 1.1') && css.includes('@fontsource/courier-prime 5.3.0'), 'licence et provenance');
  for (const rel of [COMPONENT, CSS]) assert.ok(!read(rel).includes('fonts.googleapis'), `${rel} : pas de Google Fonts`);
  assert.ok(css.includes('100dvh'), 'la hauteur suit la barre d\'adresse mobile');
  assert.ok(/var\(--remote-travel\)/.test(css) && read(COMPONENT).includes('REMOTE_TRAVEL_MS'), 'la course (40 ms) vient de la constante');
  // La feuille porte toutes les classes que le composant emploie.
  const used = new Set([...read(COMPONENT).matchAll(/styles\.(\w+)/g)].map((m) => m[1]));
  assert.ok(used.size > 8);
  for (const name of used) assert.ok(new RegExp(`\\.${name}\\b`).test(css), `.${name} manque dans RetroRemote.module.css`);
});

test('TÉLÉCOMMANDE PHOTO: TÉLÉPHONE et RETOUR n\'agissent que sur confirmation', () => {
  const hook = read(HOOK);
  const at = hook.indexOf("c.act === 'confirm'");
  assert.ok(at > 0, 'la confirmation est lue');
  for (const call of ['castToPhone()', 'onBack()']) {
    const first = hook.indexOf(call);
    assert.ok(first > at && first - at < 400, `${call} juste après la confirmation`);
    assert.equal(hook.indexOf(call, first + 1), -1, `${call} une seule fois`);
  }
  assert.ok(hook.includes('confirmReduce(') && hook.includes('confirmLcd('), 'la demande vient de la logique pure');
});

test('TÉLÉCOMMANDE PHOTO: le crochet applique la logique pure et ne perd aucun appui', () => {
  const hook = read(HOOK);
  assert.ok(hook.includes('pressReduce(') && hook.includes('REMOTE_TRAVEL_MS'), 'la course de 40 ms');
  assert.ok(hook.includes('remotePressClick()'), 'le clac au fond de course');
  assert.ok(hook.includes('keyAction('), 'chaque touche décidée par keyAction');
  assert.ok(/swapping:\s*[\w.]+\.swap !== null/.test(hook), 'un changement de version compte comme « occupé »');
  assert.ok(/if \(!\w+\.castVersion\(/.test(hook), 'un changement de version refusé fait clignoter la diode');
  assert.ok(hook.includes('volumeDragged(') && hook.includes('volumeSettle('), 'le volume s\'accumule comme le curseur d\'avant');
  assert.ok(hook.includes('REMOTE_REPEAT_DELAY_MS') && hook.includes('REMOTE_REPEAT_EVERY_MS'), 'VOL ▲ ▼ répètent');
  assert.ok(hook.includes('castRestart()') && hook.includes('rewindShown('), '⏮ REW fait défiler le compteur');
  assert.ok(hook.includes('releasePointerCapture('), 'un doigt qui glisse hors de la touche la fait remonter sans rien envoyer');
  // Une tape brève va au bout de sa course : le crochet suit `release` de pressReduce, sans seconde logique.
  assert.ok(/onPointerUp: \(\) => end\(key, 'up'\)/.test(hook), 'pointerup = up');
  assert.ok(/onPointerLeave: \(\) => end\(key, 'leave'\)/.test(hook), 'pointerleave = leave');
  assert.ok(/onPointerCancel: \(\) => end\(key, 'cancel'\)/.test(hook), 'pointercancel = cancel');
  assert.ok(/if \(step\.release\) lift\(key\)/.test(hook), 'au fond d\'une course levée, la touche remonte');
  assert.ok(/if \(!step\.release\) return;/.test(hook), 'un doigt levé pendant la descente ne coupe pas le fond de course');
  // Sélecteurs individuels, jamais le magasin entier.
  for (const rel of [COMPONENT, HOOK]) {
    const src = read(rel);
    const calls = src.match(/useStore\(/g) ?? [];
    const single = src.match(/useStore\(\s*\(?\s*(\w+)\s*\)?\s*=>\s*\1(\.\w+)+\s*\)/g) ?? [];
    assert.equal(single.length, calls.length, `${rel} : chaque useStore( lit un seul champ`);
  }
});

test('TÉLÉCOMMANDE PHOTO: les images sont préchargées dès que le Cast démarre', () => {
  const src = read(COMPONENT);
  assert.ok(/export function preloadRetroRemote\(/.test(src));
  assert.ok(/export function useRetroRemotePreload\(/.test(src));
  const hook = src.slice(src.indexOf('export function useRetroRemotePreload('));
  assert.ok(hook.includes("'choosing'") && hook.includes("'connecting'"), 'au sélecteur et à la connexion');
  // Une séance déjà ouverte charge sans sélecteur ni connexion (cast-machine, startRequest) : le chargement aussi.
  assert.ok(hook.includes("'loading'"), 'au chargement d\'un film sur une séance déjà ouverte');
  // La police de l'afficheur part avec les images : le texte ne change pas de forme à l'apparition.
  const preload = src.slice(src.indexOf('export function preloadRetroRemote('), src.indexOf('export function useRetroRemotePreload('));
  assert.ok(/document\.fonts[^\n]*\.load\('700 1em "Courier Prime"'\)/.test(preload), 'document.fonts.load de Courier Prime');
  assert.ok(/try \{[\s\S]*document\.fonts[\s\S]*\} catch/.test(preload), 'sous try');
});

// ===== Branchée dans le lecteur (tâche 11) =====

test('TÉLÉCOMMANDE LECTEUR: le clavier appuie les touches comme le doigt, sans double action ni répétition', () => {
  const hook = read(HOOK);
  // Un écouteur sur la fenêtre tant que la télécommande est là, retiré avec elle.
  assert.ok(/window\.addEventListener\('keydown', \w+\)/.test(hook) && /window\.removeEventListener\('keydown', \w+\)/.test(hook), 'écouteur posé et retiré');
  const at = hook.indexOf('remoteShortcut(');
  assert.ok(at > 0, 'la décision vient de remoteShortcut (logique pure)');
  const after = hook.slice(at, at + 500);
  assert.ok(after.includes('e.preventDefault()') && after.includes('engine.tap(key)'), 'la touche est tapée comme au doigt, la page ne défile pas');
  assert.ok(after.indexOf('if (key === null) return;') < after.indexOf('e.preventDefault()'), 'une touche sans raccourci garde son effet ordinaire');
  assert.ok(hook.includes('repeat: e.repeat') && hook.includes('modified: e.ctrlKey || e.metaKey || e.altKey'), 'répétition et modificateurs passés à la décision');
  // Sur la touche qui a le focus, la même logique pure retient Espace (PLAY/PAUSE reste le raccourci) et Entrée répétée.
  for (const event of ['onKeyDown', 'onKeyUp']) {
    assert.ok(new RegExp(`${event}: \\(e\\) => \\{\\s*if \\(focusedKeyBlocks\\(\\{ key: e\\.key, repeat: e\\.repeat \\}\\)\\) e\\.preventDefault\\(\\);`).test(hook), event);
  }
});

test('TÉLÉCOMMANDE LECTEUR: pendant un changement de version, l\'afficheur dit le chargement, puis le repli de ce film', () => {
  const src = read(COMPONENT);
  assert.ok(src.includes('lcdMessage({ message: keys.message, swap: cast.swap })'), 'ligne 3 : un message, sinon « CHARGEMENT DE LA … »');
  assert.ok(/message: shown\?\.text \?\? null/.test(src), 'lcdLines reçoit ce que dit la ligne 3');
  const hook = read(HOOK);
  assert.ok(hook.includes('remoteNoticeLcd(cast.notice, i.filmId)'), 'l\'avis de ce film seulement');
  assert.ok(/if \(notice !== null\) engine\.showNotice\(notice\);/.test(hook), 'dit une fois, quand il arrive');
});

test('TÉLÉCOMMANDE LECTEUR: l\'appareil se lit dans un module neutre, RETOUR dit la destination de castBackLabel', () => {
  const src = read(COMPONENT);
  assert.ok(src.includes("import { readHereLabel } from '../here-label';"), 'readHereLabel vient de here-label.ts');
  assert.ok(!src.includes("from '../CastPanels'"), 'RetroRemote n\'importe plus CastPanels, qui l\'importe : pas de cycle');
  const logic = read(`${DIR}/remote-logic.ts`);
  assert.ok(/castBackLabel\((\w+\.)?from\)/.test(logic), 'la destination de RETOUR (nom de la touche) vient de castBackLabel(playerFrom)');
  const keyLabelBody = logic.slice(logic.indexOf('export function keyLabel('), logic.indexOf('\n}\n', logic.indexOf('export function keyLabel(')));
  assert.ok(keyLabelBody.includes('backPlace(ctx.from)'), 'le nom de la touche pour les lecteurs d\'écran dit la destination');
  // Tâche 13c : la question est « SORTIR ? » (§ 7, réécrit le 15/12) — elle ne dépend plus de l'origine du lecteur.
  const confirmBody = logic.slice(logic.indexOf('export function confirmLcd('), logic.indexOf('\n}\n', logic.indexOf('export function confirmLcd(')));
  assert.ok(confirmBody.length > 0 && !/\bfrom\b|backPlace/.test(confirmBody), 'la question ne dit pas la destination');
});

// Correction avant relecture (spec § 2, § 6.4) : la télé refuse plus tard des sous-titres seuls → la diode clignote deux
// fois et l'afficheur écrit REMOTE_SUBTITLES_REFUSED_LCD le temps de le lire. La tranche ne prévient que d'un refus du
// choix encore en place (subtitleSwitchVerdict) : un choix déjà remplacé ne dit rien.
test('TÉLÉCOMMANDE LECTEUR: un refus tardif des sous-titres fait clignoter la diode et s\'écrit', () => {
  const hook = read(HOOK);
  assert.ok(hook.includes('if (!l.castVersion(l.filmId, action.version, refuseSubtitles)) blinkDiode();'), 'castVersion reçoit le signal du refus tardif');
  const at = hook.indexOf('const refuseSubtitles = () => {');
  assert.ok(at > 0, 'un signal nommé');
  const body = hook.slice(at, hook.indexOf('};', at));
  assert.ok(body.includes('blinkDiode();'), 'double clignotement de la diode');
  assert.ok(body.includes('showMessage(REMOTE_SUBTITLES_REFUSED_LCD);'), 'le message, le temps de le lire (REMOTE_MESSAGE_MS, showMessage)');
});

// Tâche 13b : STOP en arrêt de magnétoscope, branché dans le crochet et l'afficheur.
test('TÉLÉCOMMANDE LECTEUR 13b: STOP arrête la télé sans fermer la séance ; PLAY à l\'arrêt recharge, ou la diode clignote', () => {
  const hook = read(HOOK);
  assert.ok(hook.includes("case 'stop': return l.castHalt();"), 'STOP → castHalt');
  assert.ok(!hook.includes('castStop'), 'l\'ancien « Arrêter » (castStop → leaveTv) n\'est plus appelé par la télécommande');
  assert.ok(hook.includes("case 'replay':") && hook.includes('if (!l.castReplay()) blinkDiode();'), 'PLAY à l\'arrêt');
  assert.ok(/halted: l\.cast\.halted,/.test(hook), 'keyAction sait que la télé est arrêtée');
  const src = read(COMPONENT);
  assert.ok(/halted: cast\.halted,/.test(src), 'l\'afficheur dit « ■ STOP »');
  // L'écran verrouillé garde l'« Arrêter » d'avant (castStop), inchangé.
  assert.ok(read('src/components/player/CastPanels.tsx').includes("navigator.mediaSession.setActionHandler('stop', castStop);"));
});

// ===== Tâche 13c : la question de confirmation en grand sur tout l'afficheur (§ 7, décision de Rusmir du 15/12) =====

const ASKS = [['retour', 'telephone'], ['telephone', 'telephone'], ['telephone', 'ordinateur'], ['telephone', 'tablette']];

test('TÉLÉCOMMANDE 13c: la question tient dans la vitre du suivi, sans défiler ni déborder, aussi grande que possible', () => {
  const glass = SUIVI.afficheur;
  const L = RL.LCD_LAYOUT;
  // La logique suppose la mise en page de la feuille : elle est vérifiée ici, pour qu'elles ne divergent jamais.
  const css = read(CSS);
  assert.ok(new RegExp(`\\.lcdFace\\s*\\{[^}]*padding:\\s*${L.padTopCqh}cqh ${L.padSideCqw}cqw ${L.padBottomCqh}cqh;`).test(css), 'marges de .lcdFace');
  assert.ok(new RegExp(`\\.lcdTime\\s*\\{[^}]*font-size:\\s*${L.timeCqh}cqh;`).test(css), 'taille du compteur');
  assert.ok(new RegExp(`\\.lcdTop,\\s*\\.lcdBottom\\s*\\{[^}]*font-size:\\s*${L.lineCqh}cqh;`).test(css), 'taille des lignes ordinaires');
  // Chasse fixe de Courier Prime 700 (1 228 / 2 048 em, relue dans la police ; Courier New : 1 229 / 2 048).
  assert.equal(RL.LCD_ADVANCE_EM, 1228 / 2048);
  // En cqh : la largeur utile de la vitre (sans les marges de côté) et sa hauteur utile (sans celles du haut et du bas).
  const usableW = ((100 - 2 * L.padSideCqw) / 100) * (glass.l / glass.h) * 100;
  const usableH = 100 - L.padTopCqh - L.padBottomCqh;
  for (const [key, here] of ASKS) {
    const ask = confirmLcd(key, here);
    const s = RL.askSizes(ask, glass);
    const where = `${key} ${here}`;
    for (const [text, size, cap] of [[ask.question, s.question, L.timeCqh], [ask.press, s.press, RL.LCD_ASK_PRESS_MAX_CQH]]) {
      const width = [...text].length * RL.LCD_ADVANCE_EM * size;
      assert.ok(width <= usableW, `${where} « ${text} » : ${width.toFixed(1)} > ${usableW.toFixed(1)} cqh, il déborderait`);
      // « Sur toute sa largeur » : la ligne remplit la largeur utile, sauf si elle a atteint sa taille maximale.
      assert.ok(width >= 0.95 * usableW || size === cap, `${where} « ${text} » : ${(width / usableW * 100).toFixed(0)} % de la largeur`);
      assert.ok(size <= cap, `${where} « ${text} » plafonnée`);
    }
    assert.ok(s.question > s.press, `${where} : la question est la plus grande`);
    assert.ok(s.press >= 2 * L.lineCqh, `${where} : en grand, au moins deux fois les lignes ordinaires`);
    assert.ok(s.question + s.press <= usableH, `${where} : les deux lignes tiennent en hauteur`);
  }
  // RETOUR : « SORTIR ? » à la taille du compteur.
  assert.equal(RL.askSizes(confirmLcd('retour', 'telephone'), glass).question, L.timeCqh);
});

test('TÉLÉCOMMANDE 13c: la question vient de la demande armée, tombe au délai ou à une autre touche ; un message attend sous elle', () => {
  const hook = read(HOOK);
  // Posée au premier appui avec les mots de confirmLcd et l'appareil ; retirée au bout de REMOTE_CONFIRM_MS (le délai de
  // confirmReduce), la demande avec elle.
  assert.ok(hook.includes('setAsk({ ...confirmLcd(key, live.current.here), seq: g.seq });'), 'la question et son numéro');
  const open = hook.slice(hook.indexOf('const openAsk = '), hook.indexOf('const closeAsk = '));
  assert.ok(/after\('ask', REMOTE_CONFIRM_MS, \(\) => \{\s*g\.confirm = null;\s*closeAsk\(\);\s*\}\);/.test(open), 'délai écoulé : la demande et la question tombent');
  assert.ok(open.includes('if (!asking) dropMessage();'), 'le message que la question couvre s\'en va ; celui qui attend sous une question reste');
  const close = hook.slice(hook.indexOf('const closeAsk = '), hook.indexOf('\n    };\n', hook.indexOf('const closeAsk = ')));
  assert.ok(close.includes("stop('ask');") && close.includes('setAsk(null);'), 'l\'afficheur revient à son contenu');
  assert.ok(close.includes("if (g.message !== null) after('message', REMOTE_MESSAGE_MS, dropMessage);"), 'le message arrivé pendant la question se lit ensuite');
  // Un message (avis du Cast, refus des sous-titres) arrivé pendant la question ne l'écrase pas : son temps ne court pas.
  const show = hook.slice(hook.indexOf('const showMessage = '), hook.indexOf('const dropMessage = '));
  assert.ok(/if \(g\.confirm === null\) after\('message', REMOTE_MESSAGE_MS, dropMessage\);\s*else stop\('message'\);/.test(show), 'il attend sous la question');
  const hold = hook.slice(hook.indexOf('const holdMessage = '), hook.indexOf('\n    };\n', hook.indexOf('const holdMessage = ')));
  assert.ok(hold.includes('if (g.message === null || g.confirm !== null) return;'), 'pas de temps de lecture sous la question');
  // Au fond de course : confirmation → la question tombe avant d'agir ; autre touche (STOP compris) → elle tombe, puis la
  // touche agit normalement.
  const fire = hook.slice(hook.indexOf('const fire = '), hook.indexOf('// ----- La course de la touche'));
  assert.ok(fire.includes('const asking = g.confirm !== null;'), 'une question est à l\'écran tant que sa demande est armée');
  assert.ok(/c\.act === 'confirm'\) \{\s*dropMessage\(\);\s*closeAsk\(\);/.test(fire), 'confirmée : la question tombe');
  assert.ok(fire.includes('openAsk(key, asking);'), 'premier appui : la question');
  assert.ok(fire.indexOf('if (asking) closeAsk();') < fire.indexOf('run(key, keyAction('), 'autre touche : la question tombe, puis la touche agit');
  // Plus aucune confirmation sous forme de message clignotant.
  assert.ok(!/\bblink: (true|false)\b/.test(hook) && !hook.includes('.blink'), 'un message ne clignote plus');
});

test('TÉLÉCOMMANDE 13c: l\'afficheur montre la question seule, en grand, la seconde ligne clignote lentement', () => {
  const src = read(COMPONENT);
  assert.ok(src.includes('lcdView(') && src.includes('keys.ask') && src.includes('suivi.afficheur'), 'lcdView décide, la vitre du suivi');
  const at = src.indexOf("view.kind === 'ask' ?");
  assert.ok(at > 0, 'la question, sinon les trois lignes');
  const askBlock = src.slice(at, src.indexOf('styles.lcdTop'));
  assert.ok(askBlock.includes('key={view.key}') && askBlock.includes('styles.lcdAsk'), 'un nœud neuf par question : lue en entier par le lecteur d\'écran');
  assert.ok(askBlock.includes('{view.question}') && askBlock.includes('{view.press}'), 'les deux lignes');
  assert.ok(askBlock.includes('`${view.questionCqh}cqh`') && askBlock.includes('`${view.pressCqh}cqh`'), 'les tailles de askSizes, en unités de la vitre');
  // Seule la seconde ligne clignote : la question reste lisible à tout instant.
  const lines = askBlock.split('\n').filter((l) => l.includes('{view.question}') || l.includes('{view.press}'));
  assert.equal(lines.length, 2);
  assert.ok(!lines.find((l) => l.includes('{view.question}')).includes('lcdBlink'), 'la question ne clignote pas');
  assert.ok(lines.find((l) => l.includes('{view.press}')).includes('styles.lcdBlink'), 'la touche à rappuyer clignote');
  // Les trois lignes ordinaires ne sont rendues que hors de la question.
  for (const cls of ['styles.lcdTop', 'styles.lcdMiddle', 'styles.lcdBottom']) assert.ok(src.indexOf(cls) > at, cls);
  assert.ok(src.includes('view.lines.'), 'les lignes viennent de la vue');
  // Le message ne clignote plus jamais (les confirmations n'en sont plus).
  assert.ok(!src.includes('shown.blink'));
  const css = read(CSS);
  const blink = css.match(/\.lcdBlink\s*\{([^}]*)\}/)?.[1] ?? '';
  const period = Number(blink.match(/animation:\s*lcdBlink\s+(\d+(?:\.\d+)?)s/)?.[1]);
  assert.ok(period >= 1.2, `clignotement lent (${period} s)`);
  // La question et la touche à rappuyer sont des blocs : le lecteur d'écran les sépare.
  assert.ok(/\.lcdAskLine\s*\{[^}]*display:\s*block/.test(css), 'deux lignes en blocs');
  assert.ok(!/\.lcdAskLine\s*\{[^}]*animation/.test(css), 'la question elle-même ne clignote pas');
});
