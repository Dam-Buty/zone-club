import test from 'node:test';
import assert from 'node:assert/strict';
import {
  REMOTE_TRAVEL_MS, REMOTE_CONFIRM_MS, REMOTE_MESSAGE_MS, REMOTE_VOLUME_STEP, REMOTE_REPEAT_DELAY_MS, REMOTE_REPEAT_EVERY_MS,
  lampsOn, pressReduce, confirmReduce, whileBusy, lcdText, lcdLines, confirmLcd, hereVariant, fitRemote, IDLE_PRESS,
} from '../../src/components/player/remote/remote-logic.ts';
import * as RL from '../../src/components/player/remote/remote-logic.ts';
import { VF, VO, VOSTFR, parseVersionChoice } from '../../src/utils/version-choice.ts';
import { watchHereLabel } from '../../src/components/kiosk/kiosk-logic.ts';
import { versionLcd } from '../../src/cast/remote-keys.ts';

// La logique pure de la télécommande rétro (src/components/player/remote/remote-logic.ts) : l'appui, les confirmations,
// l'attente de la télé, l'afficheur et l'adaptation aux écrans. Spec 2026-12-15-telecommande-retro-design.md.

const sorted = (set) => [...set].sort();

test('TÉLÉCOMMANDE: les constantes de la spec', () => {
  assert.deepEqual(
    [REMOTE_TRAVEL_MS, REMOTE_CONFIRM_MS, REMOTE_MESSAGE_MS, REMOTE_VOLUME_STEP, REMOTE_REPEAT_DELAY_MS, REMOTE_REPEAT_EVERY_MS],
    [40, 3000, 1500, 0.05, 400, 120],
  );
});

test('TÉLÉCOMMANDE: les voyants (TV toujours, TÉLÉPHONE jamais)', () => {
  const sub = (a, s) => parseVersionChoice(a, s);
  const table = [
    [{ version: null, muted: false }, ['tv']],
    [{ version: null, muted: true }, ['mute', 'tv']],
    [{ version: VF, muted: false }, ['tv', 'vf']],
    [{ version: VO, muted: false }, ['tv', 'vo']],
    [{ version: VOSTFR, muted: false }, ['st-fr', 'tv', 'vo']],
    [{ version: sub('vo', 'en'), muted: false }, ['st-en', 'tv', 'vo']],
    [{ version: sub('vf', 'fr'), muted: true }, ['mute', 'st-fr', 'tv', 'vf']],
    [{ version: sub('vf', 'en'), muted: false }, ['st-en', 'tv', 'vf']],
  ];
  for (const [input, lamps] of table) {
    assert.deepEqual(sorted(lampsOn(input)), lamps, JSON.stringify(input));
    assert.equal(lampsOn(input).has('telephone'), false);
  }
});

/** [fire, click, release] d'un pas de pressReduce. */
const out = (r) => [r.fire, r.click, r.release];

test('TÉLÉCOMMANDE: appui complet — fire et click au fond de course, une seule fois', () => {
  let r = pressReduce(IDLE_PRESS, { type: 'down', key: 'play' });
  assert.deepEqual(out(r), [false, false, false]);
  r = pressReduce(r.state, { type: 'bottom', key: 'play' });
  assert.deepEqual(out(r), [true, true, false], 'doigt encore posé : la touche reste enfoncée');
  const again = pressReduce(r.state, { type: 'bottom', key: 'play' });
  assert.deepEqual(out(again), [false, false, false]);
  // Un relâchement après le fond de course est ordinaire : la touche remonte, rien ne repart.
  const up = pressReduce(r.state, { type: 'up', key: 'play' });
  assert.deepEqual(out(up), [false, false, true]);
  assert.deepEqual(up.state, IDLE_PRESS);
  for (const type of ['leave', 'cancel']) {
    const gone = pressReduce(r.state, { type, key: 'play' });
    assert.deepEqual(out(gone), [false, false, true], type);
    assert.deepEqual(gone.state, IDLE_PRESS, type);
  }
});

test('TÉLÉCOMMANDE: tape brève — le doigt levé à 5 ms, la course va au bout et la commande part une fois', () => {
  let r = pressReduce(IDLE_PRESS, { type: 'down', key: 'play' });
  r = pressReduce(r.state, { type: 'up', key: 'play' });
  // Levé avant le fond de course : rien ne part encore, la touche continue de descendre.
  assert.deepEqual(out(r), [false, false, false]);
  assert.equal(r.state.key, 'play');
  // Le toucher envoie pointerleave juste après pointerup : la course n'est pas abandonnée pour autant.
  for (const type of ['leave', 'cancel', 'up']) {
    const after = pressReduce(r.state, { type, key: 'play' });
    assert.deepEqual(out(after), [false, false, false], type);
    assert.deepEqual(after.state, r.state, type);
  }
  // À 40 ms : fond de course (clac, commande), puis la touche remonte aussitôt.
  r = pressReduce(r.state, { type: 'bottom', key: 'play' });
  assert.deepEqual(out(r), [true, true, true]);
  assert.deepEqual(r.state, IDLE_PRESS);
  // Une seule fois.
  const late = pressReduce(r.state, { type: 'bottom', key: 'play' });
  assert.deepEqual(out(late), [false, false, false]);
});

test('TÉLÉCOMMANDE: appui abandonné — le doigt glisse hors de la touche à 10 ms, ou le geste est annulé : rien n\'est envoyé', () => {
  for (const ev of ['leave', 'cancel']) {
    let r = pressReduce(IDLE_PRESS, { type: 'down', key: 'ff' });
    r = pressReduce(r.state, { type: ev, key: 'ff' });
    assert.deepEqual(out(r), [false, false, true], `${ev} : la touche remonte sans rien envoyer`);
    assert.deepEqual(r.state, IDLE_PRESS);
    // Le minuteur de 40 ms, s'il tombe quand même après, ne fait rien.
    const late = pressReduce(r.state, { type: 'bottom', key: 'ff' });
    assert.deepEqual(out(late), [false, false, false], ev);
  }
});

test('TÉLÉCOMMANDE: un relâchement d\'une autre touche ne touche pas à la course', () => {
  const r = pressReduce(IDLE_PRESS, { type: 'down', key: 'ff' });
  for (const type of ['up', 'leave', 'cancel']) {
    const other = pressReduce(r.state, { type, key: 'back' });
    assert.deepEqual(out(other), [false, false, false], type);
    assert.deepEqual(other.state, r.state, type);
  }
  // Au repos, un relâchement ne fait rien non plus.
  assert.deepEqual(out(pressReduce(IDLE_PRESS, { type: 'up', key: 'ff' })), [false, false, false]);
});

test('TÉLÉCOMMANDE: un fond de course d\'une autre touche ne part pas', () => {
  let r = pressReduce(IDLE_PRESS, { type: 'down', key: 'ff' });
  r = pressReduce(r.state, { type: 'bottom', key: 'back' });
  assert.deepEqual([r.fire, r.click], [false, false]);
});

test('TÉLÉCOMMANDE: confirmation — ask, puis confirm sur la même touche dans les 3 s', () => {
  let r = confirmReduce(null, { key: 'retour', at: 1000 });
  assert.equal(r.act, 'ask');
  assert.deepEqual(r.state, { key: 'retour', at: 1000 });
  const ok = confirmReduce(r.state, { key: 'retour', at: 3999 });
  assert.equal(ok.act, 'confirm');
  assert.equal(ok.state, null);
});

test('TÉLÉCOMMANDE: confirmation périmée — 3 001 ms → ask ; reset puis second appui → ask', () => {
  const asked = confirmReduce(null, { key: 'telephone', at: 0 }).state;
  const stale = confirmReduce(asked, { key: 'telephone', at: 3001 });
  assert.equal(stale.act, 'ask');
  assert.deepEqual(stale.state, { key: 'telephone', at: 3001 });
  const reset = confirmReduce(asked, { type: 'reset' });
  assert.equal(reset.state, null);
  assert.equal(confirmReduce(reset.state, { key: 'telephone', at: 500 }).act, 'ask');
});

test('TÉLÉCOMMANDE: confirmation — bornes : 2 999 ms confirme, 3 000 ms redemande', () => {
  const asked = confirmReduce(null, { key: 'retour', at: 0 }).state;
  assert.equal(confirmReduce(asked, { key: 'retour', at: 2999 }).act, 'confirm');
  const edge = confirmReduce(asked, { key: 'retour', at: 3000 });
  assert.equal(edge.act, 'ask');
  assert.deepEqual(edge.state, { key: 'retour', at: 3000 });
});

test('TÉLÉCOMMANDE: confirmation — une autre touche annule la demande et agit normalement', () => {
  const asked = confirmReduce(null, { key: 'retour', at: 0 }).state;
  const other = confirmReduce(asked, { key: 'play', at: 100 });
  assert.equal(other.act, 'pass');
  assert.equal(other.state, null);
  // Une touche qui ne demande pas de confirmation n'en ouvre jamais.
  assert.deepEqual(confirmReduce(null, { key: 'stop', at: 0 }), { state: null, act: 'pass' });
  // L'autre touche à confirmer demande la sienne, au lieu de confirmer l'ancienne.
  const swap = confirmReduce(asked, { key: 'telephone', at: 100 });
  assert.equal(swap.act, 'ask');
  // Jamais d'action sans confirmation : TÉLÉPHONE et RETOUR ne rendent jamais `pass`, quels que soient l'état et le temps.
  for (const key of ['telephone', 'retour']) {
    for (const state of [null, { key: 'telephone', at: 0 }, { key: 'retour', at: 0 }]) {
      for (const at of [0, 1, 2999, 3000, 3001, 99999]) assert.notEqual(confirmReduce(state, { key, at }).act, 'pass', `${key} ${at}`);
    }
  }
  assert.deepEqual(swap.state, { key: 'telephone', at: 100 });
});

test('TÉLÉCOMMANDE: attente de la télé — la table de whileBusy', () => {
  const idle = { busy: false, scan: null, swapping: false };
  const busy = { busy: true, scan: null, swapping: false };
  const scanning = { busy: true, scan: { id: 1, direction: 1, speed: 2, lastAt: 0 }, swapping: false };
  const swapping = { busy: false, scan: null, swapping: true };
  const keys = ['tv', 'telephone', 'retour', 'vf', 'vo', 'mute', 'st-fr', 'st-en', 'taille-st', 'rew', 'back', 'ff', 'stop', 'play', 'vol-plus', 'vol-moins', 'light'];
  // Le volume passe toujours par la file (elle part aussitôt quand la télé est libre) ; tout le reste agit.
  for (const k of keys) assert.equal(whileBusy(k, idle), k.startsWith('vol-') ? 'queue' : 'act', `libre ${k}`);
  const always = ['stop', 'telephone', 'retour', 'tv', 'light'];
  for (const c of [busy, scanning, swapping]) {
    for (const k of always) assert.equal(whileBusy(k, c), 'act', k);
    for (const k of ['vol-plus', 'vol-moins']) assert.equal(whileBusy(k, c), 'queue', k);
  }
  for (const k of ['vf', 'vo', 'mute', 'st-fr', 'st-en', 'taille-st', 'rew', 'play', 'back', 'ff']) {
    assert.equal(whileBusy(k, busy), 'blink', `occupé ${k}`);
    assert.equal(whileBusy(k, swapping), 'blink', `changement ${k}`);
  }
  for (const k of ['play', 'back', 'ff']) assert.equal(whileBusy(k, scanning), 'act', `défilement ${k}`);
  for (const k of ['vf', 'vo', 'mute', 'st-fr', 'st-en', 'taille-st', 'rew']) assert.equal(whileBusy(k, scanning), 'blink', `défilement ${k}`);
});

test('TÉLÉCOMMANDE: lcdText — majuscules, espace insécable avant « ? », « ! », « : »', () => {
  assert.equal(lcdText('RETOUR ? RAPPUYER').includes(' ?'), true);
  assert.equal(lcdText('retour ? rappuyer'), 'RETOUR ? RAPPUYER');
  assert.equal(lcdText('Rappuyer!'), 'RAPPUYER !');
  assert.equal(lcdText('Attention : vite'), 'ATTENTION : VITE');
  assert.equal(lcdText('très grand'), 'TRÈS GRAND');
  assert.equal(lcdText('1:02:05'), '1:02:05');
});

// Tâche 13c (décision de Rusmir du 15/12, après l'essai sur le Pixel : « RETOUR À LA BORNE ? RAPPUYER » sur une ligne ne
// se voyait pas) : la question, puis la touche à rappuyer, en deux lignes ; espace insécable avant « ? ».
test('TÉLÉCOMMANDE: les confirmations de l\'afficheur — la question, puis la touche à rappuyer (§ 7)', () => {
  const NB = '\u00a0';
  for (const here of ['telephone', 'ordinateur', 'tablette']) {
    assert.deepEqual(confirmLcd('retour', here), { question: `SORTIR${NB}?`, press: 'RÉAPPUYER SUR RETOUR' }, here);
  }
  assert.deepEqual(confirmLcd('telephone', 'telephone'), { question: `SUR LE TÉLÉPHONE${NB}?`, press: 'RÉAPPUYER SUR TÉLÉPHONE' });
  assert.deepEqual(confirmLcd('telephone', 'ordinateur'), { question: `SUR L'ORDINATEUR${NB}?`, press: 'RÉAPPUYER SUR ORDINATEUR' });
  assert.deepEqual(confirmLcd('telephone', 'tablette'), { question: `SUR LA TABLETTE${NB}?`, press: 'RÉAPPUYER SUR TABLETTE' });
  // Les anciens textes d'une ligne (« … ? RAPPUYER ») ont disparu.
  for (const key of ['retour', 'telephone']) {
    for (const here of ['telephone', 'ordinateur', 'tablette']) {
      const ask = confirmLcd(key, here);
      assert.ok(!/RAPPUYER/.test(`${ask.question} ${ask.press}`), `${key} ${here}`);
    }
  }
});

test('TÉLÉCOMMANDE: hereVariant lit les libellés de watchHereLabel', () => {
  assert.equal(hereVariant(watchHereLabel({ coarsePointer: true, shortSide: 390 })), 'telephone');
  assert.equal(hereVariant(watchHereLabel({ coarsePointer: true, shortSide: 820 })), 'tablette');
  assert.equal(hereVariant(watchHereLabel({ coarsePointer: false, shortSide: 900 })), 'ordinateur');
});

const base = {
  deviceName: 'Salon', title: 'Le Grand Bleu', position: 247, duration: 7325, paused: false, scan: null,
  version: VOSTFR, volume: 0.6, muted: false, message: null,
};

test('TÉLÉCOMMANDE: l\'afficheur en lecture', () => {
  assert.deepEqual(lcdLines(base), {
    top: ['SALON', 'LE GRAND BLEU'], time: '0:04:07', total: '/2:02:05', bottom: ['▶ PLAY', 'VOSTFR', 'VOL 60'],
  });
});

test('TÉLÉCOMMANDE: le compteur d\'un magnétoscope, toujours H:MM:SS (maquette validée, spec § 13)', () => {
  const at = (position, duration = 9360) => lcdLines({ ...base, position, duration });
  assert.equal(at(2530).time, '0:42:10');
  assert.equal(at(2530).total, '/2:36:00');
  assert.equal(at(0).time, '0:00:00');
  assert.equal(at(59.9).time, '0:00:59');
  assert.equal(at(3600).time, '1:00:00');
  // Au-delà de 10 h, les heures prennent deux chiffres.
  assert.equal(at(36061, 40000).time, '10:01:01');
  assert.equal(at(36061, 40000).total, '/11:06:40');
  // Un temps que la télé n'a pas donné : le compteur à zéro, jamais « NaN ».
  assert.equal(at(Number.NaN).time, '0:00:00');
  assert.equal(at(-5).time, '0:00:00');
});

test('TÉLÉCOMMANDE: l\'afficheur en pause, nom ou version ou durée inconnus', () => {
  const l = lcdLines({ ...base, paused: true, deviceName: null, version: null, duration: 0 });
  assert.deepEqual(l.top, ['TV', 'LE GRAND BLEU']);
  assert.equal(l.total, '');
  assert.deepEqual(l.bottom, ['❚❚ PAUSE', '', 'VOL 60']);
});

test('TÉLÉCOMMANDE: l\'afficheur en défilement, son coupé, avec un message', () => {
  const scan = { id: 3, direction: -1, speed: 4, lastAt: 0 };
  assert.equal(lcdLines({ ...base, scan }).bottom[0], 'REW x4');
  assert.equal(lcdLines({ ...base, scan: { ...scan, direction: 1, speed: 2 } }).bottom[0], 'FF x2');
  assert.equal(lcdLines({ ...base, muted: true }).bottom[2], 'MUTE');
  assert.equal(lcdLines({ ...base, volume: 0.05 }).bottom[2], 'VOL 5');
  const msg = lcdLines({ ...base, message: 'Pas de VF pour ce film' });
  assert.deepEqual(msg.bottom, ['PAS DE VF POUR CE FILM', '', '']);
  assert.equal(msg.time, '0:04:07');
});

// Tâche 13b : à l'arrêt (STOP), la ligne d'état dit « ■ STOP » et le compteur garde la position.
test('TÉLÉCOMMANDE: l\'afficheur à l\'arrêt', () => {
  const l = lcdLines({ ...base, halted: true, paused: true });
  assert.deepEqual(l.bottom, ['■ STOP', 'VOSTFR', 'VOL 60']);
  assert.equal(l.time, '0:04:07', 'la position gardée');
  assert.equal(lcdLines({ ...base, halted: true, position: 0 }).time, '0:00:00', 'après ⏮ REW');
  assert.equal(lcdLines({ ...base, halted: true, scan: { id: 3, direction: 1, speed: 2, lastAt: 0 } }).bottom[0], '■ STOP');
  // Un message garde la priorité sur la ligne 3.
  assert.deepEqual(lcdLines({ ...base, halted: true, message: 'ST grand' }).bottom, ['ST GRAND', '', '']);
  assert.equal(lcdLines({ ...base, halted: false }).bottom[0], '▶ PLAY');
});

// Tâche 13c : la question efface tout l'afficheur (§ 7), puis il revient à son contenu.
test('TÉLÉCOMMANDE: pendant la question, aucune des trois lignes ; après, l\'afficheur revient à son contenu', () => {
  const glass = { l: 938, h: 231 };
  const swap = { fallback: { url: 'x' }, labels: { asked: 'VOSTFR', kept: 'VF' } };
  for (const [key, here] of [['retour', 'telephone'], ['telephone', 'telephone'], ['telephone', 'ordinateur'], ['telephone', 'tablette']]) {
    const ask = { ...confirmLcd(key, here), seq: 4 };
    // En lecture, avec un message sur la ligne 3, pendant un chargement, à l'arrêt : la question seule.
    for (const input of [base, { ...base, message: 'DÉJÀ SUR LA TV' }, { ...base, message: RL.swapLcd(swap) }, { ...base, halted: true }]) {
      const v = RL.lcdView(input, ask, glass);
      assert.equal(v.kind, 'ask', `${key} ${here}`);
      assert.equal(v.question, ask.question);
      assert.equal(v.press, ask.press);
      assert.equal(v.key, 'ask4', 'une nouvelle question est un nouveau nœud : le lecteur d\'écran la lit en entier');
      for (const line of ['lines', 'top', 'time', 'total', 'bottom']) assert.equal(line in v, false, `${key} ${here} : ${line}`);
      assert.ok(v.questionCqh > 0 && v.pressCqh > 0);
    }
  }
  // Question tombée (délai écoulé, autre touche, confirmation) : exactement les trois lignes d'avant.
  for (const input of [base, { ...base, message: 'DÉJÀ SUR LA TV' }, { ...base, halted: true, paused: true }]) {
    assert.deepEqual(RL.lcdView(input, null, glass), { kind: 'lines', lines: lcdLines(input) });
  }
});

test('TÉLÉCOMMANDE: fitRemote — la zone utile reste entière, la diode n\'est jamais rognée', () => {
  const img = { w: 1080, h: 2400, zoneTop: 200, zoneBottom: 1900 };
  const screens = [[360, 780], [393, 852], [412, 915], [1440, 900]];
  for (const [w, h] of screens) {
    const f = fitRemote(img, { w, h });
    const shownH = img.h * f.scale - f.cropTop - f.cropBottom;
    assert.ok(shownH <= h + 1e-6, `${w}x${h} tient en hauteur`);
    assert.ok(img.w * f.scale <= w + 1e-6, `${w}x${h} tient en largeur`);
    assert.ok(f.cropTop >= 0 && f.cropBottom >= 0, `${w}x${h} rognages positifs`);
    assert.ok(f.cropTop <= img.zoneTop * f.scale + 1e-6, `${w}x${h} diode intacte`);
    assert.ok(f.cropBottom <= (img.h - img.zoneBottom) * f.scale + 1e-6, `${w}x${h} bas de la zone utile intact`);
  }
  // Téléphone : la largeur de l'écran, l'aluminium part d'abord.
  const phone = fitRemote(img, { w: 360, h: 780 });
  assert.equal(phone.scale, 360 / 1080);
  assert.ok(phone.cropBottom > 0);
  assert.equal(phone.cropTop, 0);
  assert.equal(phone.letterbox, false);
  // Écran un peu plus court : l'aluminium entier, puis la marge du haut.
  const short = fitRemote(img, { w: 360, h: 600 });
  assert.equal(short.cropBottom, (img.h - img.zoneBottom) * short.scale);
  assert.ok(short.cropTop > 0);
  // PC en paysage : image réduite, centrée sur fond sombre.
  const pc = fitRemote(img, { w: 1440, h: 900 });
  assert.ok(pc.scale < 1440 / 1080);
  assert.equal(pc.letterbox, true);
  // Un écran assez haut ne rogne rien.
  const tall = fitRemote(img, { w: 360, h: 900 });
  assert.deepEqual([tall.cropTop, tall.cropBottom], [0, 0]);
});

// ===== Le branchement dans le lecteur (tâche 11) : changement de version, avis du Cast, clavier =====
// Import par espace de noms (RL) : une fonction absente fait échouer son test, pas le chargement du fichier.

const FULL_OFFER = { vf: true, vo: true, fr: true, en: true };
const VF_ST = parseVersionChoice('vf', 'fr');
const VF_EN = parseVersionChoice('vf', 'en');
const VO_EN = parseVersionChoice('vo', 'en');
const SIX = [VF, VOSTFR, VO, VF_ST, VF_EN, VO_EN];

test('TÉLÉCOMMANDE LECTEUR: elle s\'affiche quand la télé joue ce film, et reste pendant un changement de version (§ 6.5)', () => {
  assert.equal(RL.showsRemote('remote', false), true);
  assert.equal(RL.showsRemote('loading', true), true, 'la télé recharge l\'autre version : la télécommande reste');
  assert.equal(RL.showsRemote('loading', false), false, 'un premier lancement garde son panneau d\'attente');
  for (const view of ['local', 'choosing', 'connecting', 'lost', 'ended', 'other-on-tv']) {
    assert.equal(RL.showsRemote(view, false), false, view);
    assert.equal(RL.showsRemote(view, true), false, `${view} (changement de version)`);
  }
});

test('TÉLÉCOMMANDE LECTEUR: « CHARGEMENT DE LA VF… » ou « … VO… » pendant le changement, l\'ancienne pendant le repli', () => {
  assert.equal(RL.swapLcd(null), null);
  const fallback = { url: 'x' };
  // Les noms de version sont ceux de versionLcd, les six : la piste audio s'y lit sans faute.
  for (const asked of SIX) {
    const want = asked.audio === 'vf' ? 'CHARGEMENT DE LA VF…' : 'CHARGEMENT DE LA VO…';
    assert.equal(RL.swapLcd({ fallback, labels: { asked: versionLcd(asked), kept: 'VF' } }), want, versionLcd(asked));
  }
  // La demandée n'a pas pris : la télé recharge l'ancienne (repli pris, `fallback` null) — c'est elle qui charge.
  assert.equal(RL.swapLcd({ fallback: null, labels: { asked: 'VOSTFR', kept: 'VF' } }), 'CHARGEMENT DE LA VF…');
  assert.equal(RL.swapLcd({ fallback: null, labels: { asked: 'VF', kept: 'VO · ST EN' } }), 'CHARGEMENT DE LA VO…');
});

test('TÉLÉCOMMANDE LECTEUR: la ligne 3 — le message d\'une touche d\'abord, puis le chargement, sinon l\'état', () => {
  const swap = { fallback: { url: 'x' }, labels: { asked: 'VOSTFR', kept: 'VF' } };
  assert.equal(RL.lcdMessage({ message: null, swap: null }), null);
  assert.deepEqual(RL.lcdMessage({ message: null, swap }), { text: 'CHARGEMENT DE LA VO…', key: 'swap:CHARGEMENT DE LA VO…' });
  // Un message pendant le chargement se lit d'abord. (Une confirmation n'est plus un message : elle prend tout l'afficheur,
  // lcdView — tâche 13c.)
  assert.deepEqual(RL.lcdMessage({ message: { text: 'ST GRAND', seq: 7 }, swap }), { text: 'ST GRAND', key: 'm7' });
  assert.deepEqual(
    RL.lcdMessage({ message: { text: 'DÉJÀ SUR LA TV', seq: 8 }, swap: null }),
    { text: 'DÉJÀ SUR LA TV', key: 'm8' },
  );
});

test('TÉLÉCOMMANDE LECTEUR: l\'afficheur dit le repli de CE film, jamais l\'avis d\'un autre (enterRemote le garde)', () => {
  const failed = { code: 'version_failed', filmId: 42, deviceName: 'Salon', detail: { failed: 'VOSTFR', kept: 'VF' } };
  assert.equal(RL.remoteNoticeLcd(failed, 42), 'LA VOSTFR NE SE LANCE PAS SUR SALON. LE FILM CONTINUE EN VF.');
  assert.equal(RL.remoteNoticeLcd(null, 42), null);
  // L'avis d'un AUTRE film, que la machine garde en reprenant la télécommande d'un film retrouvé sur la télé.
  assert.equal(RL.remoteNoticeLcd({ ...failed, filmId: 7 }, 42), null);
  assert.equal(RL.remoteNoticeLcd({ code: 'stopped_elsewhere', filmId: 7, deviceName: 'Salon' }, 42), null);
  assert.equal(RL.remoteNoticeLcd({ ...failed, filmId: null }, 42), null);
  // Les autres avis de ce film font quitter la télécommande : le lecteur les montre lui-même.
  for (const code of ['stopped_elsewhere', 'link_lost', 'tv_error', 'rental_over', 'logged_out', 'load_failed', 'no_source']) {
    assert.equal(RL.remoteNoticeLcd({ code, filmId: 42, deviceName: 'Salon' }, 42), null, code);
  }
});

test('TÉLÉCOMMANDE LECTEUR: T — off → ST FR → ST EN → off, par les touches ST FR et ST EN (subtitleForKey)', () => {
  const ctx = (offer, current) => ({ busy: false, scan: null, swapping: false, muted: false, offer, current, subtitleSize: 'normal' });
  // La touche que T appuie, puis ce que cette touche demande : le cycle du lecteur local (nextSubtitle).
  const press = (offer, current) => RL.keyAction(RL.subtitleCycleKey(offer, current), ctx(offer, current));
  let v = VO;
  const seen = [];
  for (let i = 0; i < 3; i += 1) {
    const a = press(FULL_OFFER, v);
    assert.equal(a.kind, 'version', `appui ${i + 1}`);
    v = a.version;
    seen.push(v.subtitle);
  }
  assert.deepEqual(seen, ['fr', 'en', 'off']);
  assert.equal(RL.subtitleCycleKey(FULL_OFFER, VO), 'st-fr');
  assert.equal(RL.subtitleCycleKey(FULL_OFFER, VOSTFR), 'st-en');
  assert.equal(RL.subtitleCycleKey(FULL_OFFER, VO_EN), 'st-en', 'couper : rappuyer sur la langue affichée');
  // Une seule langue : elle s'allume, puis se coupe.
  const onlyFr = { ...FULL_OFFER, en: false };
  assert.equal(RL.subtitleCycleKey(onlyFr, VF), 'st-fr');
  assert.equal(RL.subtitleCycleKey(onlyFr, VF_ST), 'st-fr');
  assert.equal(RL.subtitleCycleKey({ ...FULL_OFFER, fr: false }, VO), 'st-en');
  // Aucun sous-titre : la touche le dit sur l'afficheur ; sans version lisible, la diode clignote.
  assert.deepEqual(press({ ...FULL_OFFER, fr: false, en: false }, VF), { kind: 'message', text: 'PAS DE ST FR POUR CE FILM' });
  assert.deepEqual(press(FULL_OFFER, null), { kind: 'blink' });
});

test('TÉLÉCOMMANDE LECTEUR: les raccourcis du PC appuient la touche de la télécommande (§ 5)', () => {
  const ctx = { offer: FULL_OFFER, current: VO };
  const key = (k, e = {}) => RL.remoteShortcut({ key: k, repeat: false, modified: false, inField: false, ...e }, ctx);
  assert.equal(key(' '), 'play');
  assert.equal(key('ArrowLeft'), 'back');
  assert.equal(key('ArrowRight'), 'ff');
  assert.equal(key('m'), 'mute');
  assert.equal(key('M'), 'mute');
  assert.equal(key('t'), 'st-fr');
  assert.equal(key('T'), 'st-fr');
  assert.equal(RL.remoteShortcut({ key: 't', repeat: false, modified: false, inField: false }, { offer: FULL_OFFER, current: VOSTFR }), 'st-en');
  // Échap et E restent au lecteur (il se referme, la télé continue) ; les autres touches ne font rien ici.
  for (const k of ['Escape', 'e', 'E', 'Enter', 'v', 'V', 'r', 's', 'f', 'Tab', 'ArrowUp']) assert.equal(key(k), null, k);
  // Une touche maintenue ne rejoue rien (un appui = une commande), ni un raccourci du navigateur, ni la saisie d'un champ.
  for (const k of [' ', 'ArrowLeft', 'ArrowRight', 'm', 't']) {
    assert.equal(key(k, { repeat: true }), null, `${k} répété`);
    assert.equal(key(k, { modified: true }), null, `${k} avec Ctrl, Cmd ou Alt`);
    assert.equal(key(k, { inField: true }), null, `${k} dans un champ`);
  }
});

test('TÉLÉCOMMANDE LECTEUR: une touche qui a le focus — une seule action par appui, jamais par répétition', () => {
  // Espace reste PLAY/PAUSE (le raccourci) : la touche focalisée ne s'appuie pas en plus.
  assert.equal(RL.focusedKeyBlocks({ key: ' ', repeat: false }), true);
  assert.equal(RL.focusedKeyBlocks({ key: ' ', repeat: true }), true);
  // Entrée appuie la touche focalisée, une fois ; maintenue, sa répétition ne confirme pas TÉLÉPHONE ou RETOUR.
  assert.equal(RL.focusedKeyBlocks({ key: 'Enter', repeat: false }), false);
  assert.equal(RL.focusedKeyBlocks({ key: 'Enter', repeat: true }), true);
  // Le reste passe : Tab déplace le focus, les raccourcis vont à la fenêtre.
  for (const k of ['Tab', 'ArrowLeft', 'm', 'Escape']) assert.equal(RL.focusedKeyBlocks({ key: k, repeat: false }), false, k);
});

test('TÉLÉCOMMANDE LECTEUR: un refus tardif des sous-titres par la télé se lit sur l\'afficheur', () => {
  // Texte choisi par le contrôleur (15/12), dans l'esprit de l'ancien « Sous-titres indisponibles sur la TV. ».
  assert.equal(RL.REMOTE_SUBTITLES_REFUSED_LCD, 'ST INDISPONIBLES SUR LA TV');
  assert.equal(lcdLines({ ...base, message: RL.REMOTE_SUBTITLES_REFUSED_LCD }).bottom[0], 'ST INDISPONIBLES SUR LA TV');
});
