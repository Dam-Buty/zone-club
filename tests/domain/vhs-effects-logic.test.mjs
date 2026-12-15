import test from 'node:test';
import assert from 'node:assert/strict';
import { vhsEffectsMode, VHS_GRAIN_OPACITY } from '../../src/components/player/vhs-effects-logic.ts';

// Ce que fait VHSEffects selon l'état du lecteur : le grain est un calque CSS (fabriqué une fois, animé par le
// compositeur) ; la boucle JavaScript ne tourne que pour les lignes de suivi de la pause et les barres de FF/RW.

test('VHS: lecture et saut gardent le grain léger, sans aucune boucle JavaScript', () => {
  for (const state of ['playing', 'seeking']) {
    const m = vhsEffectsMode(state);
    assert.equal(m.grainOpacity, VHS_GRAIN_OPACITY.normal, state);
    assert.equal(m.loop, false, state);
    assert.equal(m.trackingLines, false, state);
    assert.equal(m.distortion, false, state);
  }
});

test('VHS: en pause, grain plus fort (0,08 contre 0,03) et lignes de suivi', () => {
  const m = vhsEffectsMode('paused');
  assert.ok(Math.abs(m.grainOpacity / VHS_GRAIN_OPACITY.normal - 0.08 / 0.03) < 0.05, 'même rapport qu\'avant');
  assert.equal(m.trackingLines, true);
  assert.equal(m.distortion, false);
  assert.equal(m.loop, true);
});

test('VHS: FF et RW ont les barres de distorsion et la boucle, au grain normal', () => {
  for (const state of ['rewinding', 'fastforwarding']) {
    const m = vhsEffectsMode(state);
    assert.equal(m.distortion, true, state);
    assert.equal(m.loop, true, state);
    assert.equal(m.trackingLines, false, state);
    assert.equal(m.grainOpacity, VHS_GRAIN_OPACITY.normal, state);
  }
});
