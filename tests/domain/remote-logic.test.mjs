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

// Tâche 13e0 : « Afficheur 21 » (§ 8.1). Son dessin est haut de 1 em (les capitales de Courier Prime, environ 0,6) : les
// plafonds d'avant sont multipliés par LCD_BIG_SCALE ; la largeur se compte caractère par caractère (lcdWidthEm).
test('AFFICHEUR 21: askSizes — largeur par lcdWidthEm, plafonds d\'avant × 0,7', () => {
  const glass = { l: 938, h: 231 };
  const usable = ((100 - 2 * RL.LCD_LAYOUT.padSideCqw) / 100) * (glass.l / glass.h) * 100;
  // « SORTIR ? » tiendrait bien plus grand : il prend le plafond de la question, 42 (le compteur) × 0,7.
  assert.equal(RL.askSizes(confirmLcd('retour', 'telephone'), glass).question, 29.4);
  // Une touche à rappuyer courte prend le plafond de la seconde ligne, 30 × 0,7.
  assert.equal(RL.askSizes({ question: 'OK ?', press: 'PLAY' }, glass).press, 21);
  // « RÉAPPUYER SUR TÉLÉPHONE » : 23 cases de 0,78 em, dans 97 % de la largeur utile (365,5 cqh) → 20,37 cqh.
  const phone = RL.askSizes(confirmLcd('telephone', 'telephone'), glass);
  assert.equal(phone.press, 20.37);
  assert.ok(RL.lcdWidthEm('RÉAPPUYER SUR TÉLÉPHONE') * phone.press <= usable, 'elle tient dans la largeur utile');
  // « SUR LE TÉLÉPHONE ? » : 18 cases, sous le plafond de la question.
  assert.equal(phone.question, 26.03);
  // La largeur est celle de ce que la police écrit : « … » vaut trois points étroits (19 × 0,78 + 3 × 0,3 = 15,72 em ;
  // compté comme une case, 23,43 ; comme trois cases, 21,30).
  assert.equal(RL.askSizes({ question: 'CHARGEMENT DE LA VO…', press: 'X' }, glass).question, 23.25);
});

// ===== Tâche 13c, tour 1 : UNE seule logique pure pour la question armée et le message de la ligne 3 (lcdReduce) =====
// Toutes les heures en ms (Date.now côté crochet). La question posée à 1 000 ms est armée jusqu'à 4 000 ms exclu.

const CONFIRM = REMOTE_CONFIRM_MS;
const MSG = REMOTE_MESSAGE_MS;
const NOTICE = 'LA VOSTFR NE SE LANCE PAS SUR SALON. LE FILM CONTINUE EN VF.';
/** Rejoue des événements depuis l'afficheur au repos ; rend l'état et les `act` des appuis. */
const play = (events, from = RL.IDLE_LCD) => {
  let state = from;
  const acts = [];
  for (const e of events) {
    const r = RL.lcdReduce(state, e);
    state = r.state;
    if (e.type === 'press') acts.push(r.act);
  }
  return { state, acts };
};
const press = (key, at) => ({ type: 'press', key, at });
const shown = (state, now) => RL.lcdShown(state, now);

test('AFFICHEUR 13c: premier appui → la question est armée, avec son échéance', () => {
  for (const key of ['retour', 'telephone']) {
    const { state, acts } = play([press(key, 1000)]);
    assert.deepEqual(acts, ['ask'], key);
    assert.deepEqual(shown(state, 1000), { ask: { key, seq: 1 }, message: null }, key);
    assert.equal(RL.lcdNextAt(state), 1000 + CONFIRM, `${key} : l'afficheur changera de lui-même à l'échéance`);
  }
});

test('AFFICHEUR 13c: second appui de la même touche avant l\'échéance → exécuter, la question tombe', () => {
  for (const key of ['retour', 'telephone']) {
    const { state, acts } = play([press(key, 1000), press(key, 1000 + CONFIRM - 1)]);
    assert.deepEqual(acts, ['ask', 'confirm'], key);
    assert.deepEqual(shown(state, 1000 + CONFIRM - 1), { ask: null, message: null }, key);
    assert.equal(RL.lcdNextAt(state), null);
  }
});

test('AFFICHEUR 13c: appui après l\'échéance → une nouvelle question, jamais une exécution', () => {
  for (const late of [CONFIRM, CONFIRM + 1, CONFIRM + 60_000]) {
    const { state, acts } = play([press('retour', 1000), press('retour', 1000 + late)]);
    assert.deepEqual(acts, ['ask', 'ask'], `${late} ms après`);
    assert.deepEqual(shown(state, 1000 + late), { ask: { key: 'retour', seq: 2 }, message: null }, 'un nouveau nœud : relue en entier');
    assert.equal(RL.lcdNextAt(state), 1000 + late + CONFIRM, 'une échéance neuve');
  }
});

test('AFFICHEUR 13c: minuteur en retard — à l\'échéance passée, plus de question à l\'écran, et un appui rouvre une question', () => {
  // Aucun « tick » : l'affichage se dérive de l'état et de l'heure, pas du minuteur.
  const { state } = play([press('telephone', 1000)]);
  assert.deepEqual(shown(state, 1000 + CONFIRM - 1).ask, { key: 'telephone', seq: 1 }, 'encore armée');
  assert.deepEqual(shown(state, 1000 + CONFIRM), { ask: null, message: null }, 'échue : l\'afficheur revient à son contenu');
  assert.deepEqual(shown(state, 1000 + 10 * CONFIRM), { ask: null, message: null });
  const again = RL.lcdReduce(state, press('telephone', 1000 + 10 * CONFIRM));
  assert.equal(again.act, 'ask');
});

test('AFFICHEUR 13c: le délai écoulé (tick) → l\'afficheur revient à son contenu', () => {
  const { state } = play([press('retour', 1000), { type: 'tick', at: 1000 + CONFIRM - 1 }]);
  assert.deepEqual(shown(state, 1000 + CONFIRM - 1).ask, { key: 'retour', seq: 1 }, 'un tick avant l\'échéance ne fait rien tomber');
  const after = play([{ type: 'tick', at: 1000 + CONFIRM }], state).state;
  assert.equal(after.ask, null, 'la demande tombe avec la question');
  assert.deepEqual(shown(after, 1000 + CONFIRM), { ask: null, message: null });
  assert.equal(RL.lcdNextAt(after), null);
  // La question tombée, le même appui redemande.
  assert.equal(RL.lcdReduce(after, press('retour', 1000 + CONFIRM + 1)).act, 'ask');
});

test('AFFICHEUR 13c: une autre touche annule la question et agit ; STOP aussi', () => {
  for (const other of ['stop', 'play', 'tv', 'light', 'vol-plus', 'st-fr']) {
    const { state, acts } = play([press('retour', 1000), press(other, 1500)]);
    assert.deepEqual(acts, ['ask', 'pass'], other);
    assert.deepEqual(shown(state, 1500), { ask: null, message: null }, other);
    // La demande est tombée : RETOUR redemande au lieu de confirmer.
    assert.equal(RL.lcdReduce(state, press('retour', 1600)).act, 'ask', `${other} puis RETOUR`);
  }
  // L'autre touche à confirmer pose sa propre question (jamais une exécution de la première).
  const swap = play([press('telephone', 1000), press('retour', 1500)]);
  assert.deepEqual(swap.acts, ['ask', 'ask']);
  assert.deepEqual(shown(swap.state, 1500).ask, { key: 'retour', seq: 2 });
  // Sans question, une touche ordinaire passe et ne touche à rien.
  const idle = RL.lcdReduce(RL.IDLE_LCD, press('play', 10));
  assert.equal(idle.act, 'pass');
  assert.equal(idle.state, RL.IDLE_LCD);
});

test('AFFICHEUR 13c: un message ordinaire se lit REMOTE_MESSAGE_MS, un plus récent le remplace, un long reste davantage', () => {
  let { state } = play([{ type: 'message', text: 'DÉJÀ SUR LA TV', at: 100 }]);
  assert.deepEqual(shown(state, 100), { ask: null, message: { text: 'DÉJÀ SUR LA TV', seq: 1 } });
  assert.equal(RL.lcdNextAt(state), 100 + MSG);
  assert.deepEqual(shown(state, 100 + MSG - 1).message, { text: 'DÉJÀ SUR LA TV', seq: 1 });
  assert.equal(shown(state, 100 + MSG).message, null, 'lu : il s\'efface, même sans tick');
  state = play([{ type: 'message', text: 'ST GRAND', at: 600 }], state).state;
  assert.deepEqual(shown(state, 600).message, { text: 'ST GRAND', seq: 2 });
  // Il défile : il reste le temps de son défilement (jamais moins que prévu).
  state = play([{ type: 'hold', ms: 5000, at: 650 }], state).state;
  assert.equal(RL.lcdNextAt(state), 650 + 5000);
  assert.equal(play([{ type: 'hold', ms: 10, at: 700 }], state).state.message.until, 650 + 5000, 'un hold plus court ne l\'abrège pas');
});

test('AFFICHEUR 13c: la question couvre le message affiché, qui s\'en va', () => {
  const { state } = play([{ type: 'message', text: 'DÉJÀ SUR LA TV', at: 100 }, press('retour', 500)]);
  assert.equal(state.message, null);
  assert.deepEqual(shown(state, 500), { ask: { key: 'retour', seq: 2 }, message: null });
  assert.deepEqual(shown(state, 500 + CONFIRM), { ask: null, message: null }, 'il ne revient pas après la question');
});

test('AFFICHEUR 13c: un avis arrivé pendant la question attend sous elle, puis se lit quand elle tombe d\'elle-même', () => {
  const { state } = play([press('retour', 1000), { type: 'message', text: NOTICE, at: 1600 }]);
  assert.deepEqual(shown(state, 1600), { ask: { key: 'retour', seq: 1 }, message: null }, 'la question reste à l\'écran');
  assert.equal(RL.lcdNextAt(state), 1000 + CONFIRM, 'son temps de lecture ne court pas');
  // Un « hold » (défilement) sous la question ne fait pas courir son temps.
  assert.deepEqual(play([{ type: 'hold', ms: 9000, at: 1700 }], state).state, state);
  // Délai écoulé : l'avis se lit depuis l'échéance, son temps entier — dérivé de l'heure, tick ou pas.
  assert.deepEqual(shown(state, 1000 + CONFIRM), { ask: null, message: { text: NOTICE, seq: 2 } });
  assert.deepEqual(shown(state, 1000 + CONFIRM + MSG - 1).message, { text: NOTICE, seq: 2 });
  assert.equal(shown(state, 1000 + CONFIRM + MSG).message, null);
  const ticked = play([{ type: 'tick', at: 1000 + CONFIRM }], state).state;
  assert.equal(RL.lcdNextAt(ticked), 1000 + CONFIRM + MSG);
  // L'autre touche à confirmer pose sa question : l'avis attend toujours.
  const swap = play([press('telephone', 2000)], state).state;
  assert.deepEqual(shown(swap, 2000), { ask: { key: 'telephone', seq: 3 }, message: null });
  assert.deepEqual(shown(swap, 2000 + CONFIRM).message, { text: NOTICE, seq: 2 });
});

test('AFFICHEUR 13c: l\'avis qui attend se lit dès qu\'une autre touche fait tomber la question', () => {
  const { state, acts } = play([press('retour', 1000), { type: 'message', text: NOTICE, at: 1600 }, press('play', 2000)]);
  assert.deepEqual(acts, ['ask', 'pass']);
  assert.deepEqual(shown(state, 2000), { ask: null, message: { text: NOTICE, seq: 2 } });
  assert.equal(RL.lcdNextAt(state), 2000 + MSG);
  // La touche peut écrire son propre message ensuite : le plus récent gagne.
  const own = play([{ type: 'message', text: 'DÉJÀ SUR LA TV', at: 2000 }], state).state;
  assert.deepEqual(shown(own, 2000).message, { text: 'DÉJÀ SUR LA TV', seq: 3 });
});

test('AFFICHEUR 13c: l\'avis qui attend est jeté à la confirmation (la télécommande s\'en va)', () => {
  for (const key of ['retour', 'telephone']) {
    const { state, acts } = play([press(key, 1000), { type: 'message', text: NOTICE, at: 1600 }, press(key, 2000)]);
    assert.deepEqual(acts, ['ask', 'confirm'], key);
    assert.equal(state.message, null, key);
    assert.deepEqual(shown(state, 2000 + CONFIRM), { ask: null, message: null }, key);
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

// Tâche 13e : une seule décision de ce que montre la télécommande (remoteScreenFor remplace showsRemote et
// castCoversPlayer) ; à la fin du film, elle reste à l'écran (§ 8 ter). Tâche 13f : l'attente, la liaison perdue et les
// échecs aussi (leurs cas, avis compris, dans remote-screens.test.mjs).
test('TÉLÉCOMMANDE LECTEUR: ce que montre la télécommande — le film, sa fin, l\'attente, la liaison perdue, ou rien (remoteScreenFor)', () => {
  const screen = (view, swapping) => RL.remoteScreenFor({ view, swapping, notice: null, filmId: 42 });
  assert.equal(screen('remote', false), 'film');
  assert.equal(screen('remote', true), 'film');
  assert.equal(screen('loading', true), 'film', 'la télé recharge l\'autre version : la télécommande reste (§ 6.5)');
  assert.equal(screen('loading', false), 'waiting', 'un premier lancement : l\'afficheur dit l\'attente (tâche 13f)');
  assert.equal(screen('ended', false), 'ended', 'la fin du film : la télécommande reste, son afficheur parle');
  assert.equal(screen('ended', true), 'ended');
  for (const view of ['choosing', 'connecting']) assert.equal(screen(view, false), 'waiting', view);
  assert.equal(screen('lost', false), 'lost');
  for (const view of ['local', 'other-on-tv']) {
    assert.equal(screen(view, false), null, view);
    assert.equal(screen(view, true), null, `${view} (changement de version)`);
  }
  assert.equal('showsRemote' in RL, false, 'remplacée');
  assert.equal('castCoversPlayer' in RL, false, 'remplacée');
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
  const ctx = { offer: FULL_OFFER, current: VO, screen: 'film' };
  const key = (k, e = {}) => RL.remoteShortcut({ key: k, repeat: false, modified: false, inField: false, ...e }, ctx);
  assert.equal(key(' '), 'play');
  assert.equal(key('ArrowLeft'), 'back');
  assert.equal(key('ArrowRight'), 'ff');
  assert.equal(key('m'), 'mute');
  assert.equal(key('M'), 'mute');
  assert.equal(key('t'), 'st-fr');
  assert.equal(key('T'), 'st-fr');
  assert.equal(RL.remoteShortcut({ key: 't', repeat: false, modified: false, inField: false }, { ...ctx, current: VOSTFR }), 'st-en');
  // Échap et E restent au lecteur (il se referme, la télé continue) ; les autres touches ne font rien ici.
  for (const k of ['Escape', 'e', 'E', 'Enter', 'v', 'V', 'r', 's', 'f', 'Tab', 'ArrowUp']) assert.equal(key(k), null, k);
  // Une touche maintenue ne rejoue rien (un appui = une commande), ni un raccourci du navigateur, ni la saisie d'un champ.
  for (const k of [' ', 'ArrowLeft', 'ArrowRight', 'm', 't']) {
    assert.equal(key(k, { repeat: true }), null, `${k} répété`);
    assert.equal(key(k, { modified: true }), null, `${k} avec Ctrl, Cmd ou Alt`);
    assert.equal(key(k, { inField: true }), null, `${k} dans un champ`);
  }
});

// Tour de correction 1 de la tâche 13e : à la fin du film, Échap et E sont RETOUR sur la télécommande (question pendant
// le rembobinage, sortie avec castDismiss sinon) ; pendant le film, ils restent au lecteur (il se referme, la télé continue).
// Tâche 13f : de même sur l'attente, la liaison perdue et l'échec, où RETOUR agit au premier appui.
test('TÉLÉCOMMANDE LECTEUR: à la fin du film, sur l\'attente, la liaison perdue et l\'échec, Échap et E appuient RETOUR', () => {
  for (const screen of ['ended', 'waiting', 'lost', 'failed']) {
    const ctx = { offer: FULL_OFFER, current: VO, screen };
    const key = (k, e = {}) => RL.remoteShortcut({ key: k, repeat: false, modified: false, inField: false, ...e }, ctx);
    for (const k of ['Escape', 'e', 'E']) {
      assert.equal(key(k), 'retour', `${screen} ${k}`);
      assert.equal(key(k, { repeat: true }), null, `${screen} ${k} répété`);
      assert.equal(key(k, { modified: true }), null, `${screen} ${k} avec Ctrl, Cmd ou Alt`);
      assert.equal(key(k, { inField: true }), null, `${screen} ${k} dans un champ`);
      // Pendant le film : au lecteur.
      assert.equal(RL.remoteShortcut({ key: k, repeat: false, modified: false, inField: false }, { ...ctx, screen: 'film' }), null, `${k} pendant le film`);
    }
    // Les autres raccourcis ne changent pas (l'écran décide : PLAY réessaie, ou clignote).
    assert.equal(key(' '), 'play', screen);
    assert.equal(key('ArrowLeft'), 'back', screen);
    assert.equal(key('m'), 'mute', screen);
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

// Tâche 13e : à la fin du film, pendant le rembobinage, toute autre touche que RETOUR fait tomber la question « SORTIR
// SANS LE CRÉDIT ? » sans en poser une autre (TÉLÉPHONE n'y demande rien) : l'événement `drop`.
test('AFFICHEUR 13e: `drop` fait tomber la question comme une autre touche, sans rien poser', () => {
  assert.deepEqual(RL.lcdReduce(RL.IDLE_LCD, { type: 'drop', at: 10 }), { state: RL.IDLE_LCD, act: null }, 'sans question : rien');
  const { state } = play([press('retour', 1000), { type: 'message', text: NOTICE, at: 1600 }]);
  const r = RL.lcdReduce(state, { type: 'drop', at: 2000 });
  assert.equal(r.act, null);
  assert.deepEqual(shown(r.state, 2000), { ask: null, message: { text: NOTICE, seq: 2 } }, 'le message qui attendait se lit');
  assert.equal(RL.lcdNextAt(r.state), 2000 + MSG);
  // Le même effet qu'une touche ordinaire.
  assert.deepEqual(r.state, RL.lcdReduce(state, press('stop', 2000)).state);
  // La question tombée, RETOUR redemande.
  assert.equal(RL.lcdReduce(r.state, press('retour', 2100)).act, 'ask');
});
