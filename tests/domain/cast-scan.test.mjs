import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CAST_SCAN_END_MARGIN_S, CAST_SCAN_MIN_INTERVAL_MS, CAST_SCAN_MIN_STEP_S, nextScan, scanStepSeconds,
} from '../../src/cast/cast-scan.ts';

// Les calculs purs du défilement (src/cast/cast-scan.ts) : le cycle des touches et la longueur d'un saut.

test('CAST SCAN: les constantes de la spec', () => {
  assert.equal(CAST_SCAN_END_MARGIN_S, 10);
  assert.equal(CAST_SCAN_MIN_STEP_S, 0.1);
  assert.equal(CAST_SCAN_MIN_INTERVAL_MS, 100);
});

test('CAST SCAN: la touche d\'un sens fait ×2, ×4, puis arrête', () => {
  assert.deepEqual(nextScan(null, 1), { direction: 1, speed: 2 });
  assert.deepEqual(nextScan({ direction: 1, speed: 2 }, 1), { direction: 1, speed: 4 });
  assert.equal(nextScan({ direction: 1, speed: 4 }, 1), null);
  assert.deepEqual(nextScan(null, -1), { direction: -1, speed: 2 });
  assert.deepEqual(nextScan({ direction: -1, speed: 2 }, -1), { direction: -1, speed: 4 });
  assert.equal(nextScan({ direction: -1, speed: 4 }, -1), null);
});

test('CAST SCAN: la touche de l\'autre sens repart à ×2 dans ce sens, quelle que soit la vitesse', () => {
  assert.deepEqual(nextScan({ direction: 1, speed: 2 }, -1), { direction: -1, speed: 2 });
  assert.deepEqual(nextScan({ direction: 1, speed: 4 }, -1), { direction: -1, speed: 2 });
  assert.deepEqual(nextScan({ direction: -1, speed: 4 }, 1), { direction: 1, speed: 2 });
});

test('CAST SCAN: un saut vaut la vitesse × le temps écoulé', () => {
  assert.equal(scanStepSeconds(4, 500), 2);                              // 0,5 s à ×4
  assert.ok(Math.abs(scanStepSeconds(2, 110) - 0.22) < 1e-9);            // l'accusé mesuré : ~110 ms
  assert.ok(Math.abs(scanStepSeconds(4, 110) - 0.44) < 1e-9);
});

test('CAST SCAN: le temps écoulé a un plancher de 0,1 s', () => {
  assert.ok(Math.abs(scanStepSeconds(4, 0) - 0.4) < 1e-9);
  assert.ok(Math.abs(scanStepSeconds(2, 0) - 0.2) < 1e-9);
  assert.ok(Math.abs(scanStepSeconds(4, 40) - 0.4) < 1e-9);
  assert.ok(Math.abs(scanStepSeconds(4, -50) - 0.4) < 1e-9, 'une horloge qui recule ne fait pas un saut négatif');
  assert.ok(Math.abs(scanStepSeconds(2, NaN) - 0.2) < 1e-9);
});
