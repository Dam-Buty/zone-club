import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { sceneAtLoad } from '../../src/utils/scene-at-load.ts';

const lire = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');

test('LIEN FILM: sceneAtLoad mène à la borne', () => {
  for (const persisted of ['exterior', 'interior', 'kiosk']) {
    assert.equal(sceneAtLoad({ persisted, castEnded: false, film: true, borne: false, wasDiscarded: false }), 'kiosk', persisted);
  }
  assert.equal(sceneAtLoad({ persisted: 'interior', castEnded: true, film: true, borne: false, wasDiscarded: true }), 'kiosk', 'le film prime');
  assert.equal(sceneAtLoad({ persisted: 'interior', castEnded: false, film: false, borne: false, wasDiscarded: false }), 'exterior');
  assert.equal(sceneAtLoad({ persisted: 'interior', castEnded: true, film: false, borne: false, wasDiscarded: false }), 'interior');
});

test("LIEN FILM: App nettoie l'adresse, un numéro invalide ne pose rien", () => {
  const app = lire('src/App.tsx');
  assert.match(app, /film: loadParams\.current\?\.has\('film'\)/);
  assert.match(app, /searchParams\.delete\('film'\)/);
  const i = app.indexOf("searchParams.delete('film')");
  const bloc = app.slice(i, i + 600);
  assert.match(bloc, /isNaN\(id\)\) return;[\s\S]*setScene\('kiosk'\);[\s\S]*setKioskOpenFilmId\(id\)/);
});

test('LIEN FILM: le store porte kioskOpenFilmId hors partialize', () => {
  const s = lire('src/store/index.ts');
  assert.match(s, /kioskOpenFilmId: number \| null;/);
  assert.match(s, /setKioskOpenFilmId: \(id: number \| null\) => void;/);
  assert.match(s, /kioskOpenFilmId: null,/);
  const p = s.slice(s.indexOf('partialize:'), s.indexOf('partialize:') + 2000);
  assert.doesNotMatch(p, /kioskOpenFilmId/);
});

test('LIEN FILM: KioskView ouvre la fiche puis remet kioskOpenFilmId à null', () => {
  const k = lire('src/components/kiosk/KioskView.tsx');
  assert.match(k, /useOpenFilmFromLink\(/);
  const h = lire('src/components/kiosk/useOpenFilmFromLink.ts');
  assert.match(h, /setKioskOpenFilmId\(null\)/);
  assert.match(h, /onOpen\(/);
  assert.match(h, /ready/);
});

test('LIEN FILM: sceneAtLoad et l\'effet film lisent la même adresse, capturée une fois (StrictMode)', () => {
  const app = lire('src/App.tsx');
  assert.match(app, /loadParams = useRef<URLSearchParams \| null>\(null\)/);
  assert.match(app, /castEnded: loadParams\.current\?\.has\('castEnded'\)/);
  assert.match(app, /raw = loadParams\.current\?\.get\('film'\)/);
  assert.doesNotMatch(app, /URLSearchParams\(window\.location\.search\)\.(has|get)\('film'\)/);
});

test('LIEN BORNE: /?borne mène à la borne, sans film, et App nettoie l\'adresse', () => {
  for (const persisted of ['exterior', 'interior', 'kiosk']) {
    assert.equal(sceneAtLoad({ persisted, castEnded: false, film: false, borne: true, wasDiscarded: false }), 'kiosk', persisted);
  }
  const app = lire('src/App.tsx');
  assert.match(app, /borne: loadParams\.current\?\.has\('borne'\)/);
  assert.match(app, /searchParams\.delete\('borne'\)/);
});
