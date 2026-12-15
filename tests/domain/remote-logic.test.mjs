import test from 'node:test';
import assert from 'node:assert/strict';
import {
  REMOTE_TRAVEL_MS, REMOTE_CONFIRM_MS, REMOTE_MESSAGE_MS, REMOTE_VOLUME_STEP, REMOTE_REPEAT_DELAY_MS, REMOTE_REPEAT_EVERY_MS,
  lampsOn, pressReduce, confirmReduce, whileBusy, lcdText, lcdLines, confirmLcd, hereVariant, fitRemote, IDLE_PRESS,
} from '../../src/components/player/remote/remote-logic.ts';
import { VF, VO, VOSTFR, parseVersionChoice } from '../../src/utils/version-choice.ts';
import { watchHereLabel } from '../../src/components/kiosk/kiosk-logic.ts';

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

test('TÉLÉCOMMANDE: les confirmations de l\'afficheur', () => {
  const ctx = (here, from) => ({ here, from });
  assert.equal(confirmLcd('retour', ctx('telephone', 'kiosk')), 'RETOUR À LA BORNE ? RAPPUYER');
  assert.equal(confirmLcd('retour', ctx('telephone', 'store')), 'RETOUR AU VIDÉOCLUB ? RAPPUYER');
  assert.equal(confirmLcd('telephone', ctx('telephone', 'store')), 'TÉLÉPHONE ? RAPPUYER');
  assert.equal(confirmLcd('telephone', ctx('ordinateur', 'store')), 'ORDINATEUR ? RAPPUYER');
  assert.equal(confirmLcd('telephone', ctx('tablette', 'kiosk')), 'TABLETTE ? RAPPUYER');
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
