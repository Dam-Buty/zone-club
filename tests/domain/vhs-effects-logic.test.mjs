import test from 'node:test';
import assert from 'node:assert/strict';
import { vhsEffectsMode, needsLoop, canvasShown } from '../../src/components/player/vhs-effects-logic.ts';

// Ce que fait VHSEffects selon l'état du lecteur : il ne dessine que les lignes de suivi de la pause et les barres de
// FF/RW ; en lecture (et au saut) il ne montre ni ne calcule rien.

test('VHS: lecture et saut ne dessinent rien et ne bouclent pas', () => {
  for (const state of ['playing', 'seeking']) {
    const m = vhsEffectsMode(state);
    assert.deepEqual(m, { trackingLines: false, distortion: false, loop: false }, state);
  }
});

test('VHS: la pause a les lignes de suivi, FF et RW les barres de distorsion', () => {
  assert.deepEqual(vhsEffectsMode('paused'), { trackingLines: true, distortion: false, loop: true });
  for (const state of ['rewinding', 'fastforwarding']) {
    assert.deepEqual(vhsEffectsMode(state), { trackingLines: false, distortion: true, loop: true }, state);
  }
});

test('VHS: la boucle tourne dans les états qui dessinent, et tant que la distorsion retombe', () => {
  const playing = vhsEffectsMode('playing');
  const paused = vhsEffectsMode('paused');
  assert.equal(needsLoop(playing, 0), false, 'lecture, rien à retomber');
  assert.equal(needsLoop(playing, 0.4), true, 'FF fini, la distorsion retombe encore');
  assert.equal(needsLoop(paused, 0), true);
  assert.equal(needsLoop(vhsEffectsMode('fastforwarding'), 0), true);
});

test('VHS: le canevas n\'est monté que lorsqu\'il sert (pause, FF/RW, ou distorsion qui retombe)', () => {
  assert.equal(canvasShown(vhsEffectsMode('playing'), false), false);
  assert.equal(canvasShown(vhsEffectsMode('seeking'), false), false);
  assert.equal(canvasShown(vhsEffectsMode('playing'), true), true, 'distorsion qui retombe');
  assert.equal(canvasShown(vhsEffectsMode('paused'), false), true);
  assert.equal(canvasShown(vhsEffectsMode('rewinding'), false), true);
});
