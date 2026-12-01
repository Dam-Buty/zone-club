import test from 'node:test';
import assert from 'node:assert/strict';
import * as C from '../../src/components/kiosk/kiosk-copies.ts';

const at = Date.UTC(2026, 10, 27, 20, 0); const tz = 'Europe/Paris';

test('FICHE: l\'état de chaque exemplaire, jamais deviné', () => {
  assert.deepEqual(C.copyLines({ stock: 2, returns: [] }, tz), [
    { n: 1, available: true, text: 'disponible' }, { n: 2, available: true, text: 'disponible' }]);
  assert.deepEqual(C.copyLines({ stock: 2, returns: [{ atMs: at, mine: false }] }, tz), [
    { n: 1, available: false, text: 'loué · retour prévu le 27\u00A0novembre à\u00A021:00' }, { n: 2, available: true, text: 'disponible' }]);
  assert.equal(C.copyLines({ stock: 1, returns: [{ atMs: at, mine: true }] }, tz)[0].text, 'loué par vous · jusqu\'au 27\u00A0novembre à\u00A021:00');
  assert.equal(C.copyLines({ stock: 1, returns: [{ atMs: at, mine: false }, { atMs: at + 1, mine: true }] }, tz).length, 2, 'aucune location cachée');
  assert.equal(C.copyLines({ stock: 1, returns: [{ atMs: NaN, mine: false }] }, tz)[0].text, 'loué');
  assert.equal(C.copyLines(null), null);
});

test('FICHE: les exemplaires tenus pour une réservation, après les locations et avant les disponibles', () => {
  const lines = C.copyLines({ stock: 4, returns: [{ atMs: at, mine: false }], holds: [{ atMs: at, mine: true }, { atMs: at + 3600_000, mine: false }] }, tz);
  assert.deepEqual(lines, [
    { n: 1, available: false, text: 'loué · retour prévu le 27\u00A0novembre à\u00A021:00' },
    { n: 2, available: false, text: 'réservé pour vous' },
    { n: 3, available: false, text: 'réservé · jusqu\'au 27\u00A0novembre à\u00A022:00' },
    { n: 4, available: true, text: 'disponible' },
  ]);
  // Stock baissé sous le nombre d'exemplaires sortis ou tenus : aucune ligne cachée.
  assert.equal(C.copyLines({ stock: 1, returns: [{ atMs: at, mine: false }], holds: [{ atMs: at, mine: false }] }, tz).length, 2);
  assert.equal(C.copyLines({ stock: 1, returns: [], holds: [{ atMs: NaN, mine: false }] }, tz)[0].text, 'réservé');
  assert.equal(C.copyLines({ stock: 1, returns: [], holds: [{ atMs: NaN, mine: true }] }, tz)[0].text, 'réservé pour vous');
});

test('FICHE R3: l\'exemplaire tenu pour moi ne répète pas l\'échéance de la ligne d\'état', async () => {
  const { reservationStatusLine } = await import('../../src/components/kiosk/kiosk-reservation-logic.ts');
  const status = reservationStatusLine({ state: 'tenue', untilMs: at }, tz);
  const lines = C.copyLines({ stock: 1, returns: [], holds: [{ atMs: at, mine: true }] }, tz);
  assert.equal(lines[0].text, 'réservé pour vous');
  const shown = [status, ...lines.map((l) => l.text)].join('\n');
  assert.equal(shown.split('27').length - 1, 1, `la date n'apparaît qu'une fois :\n${shown}`);
});
