// Le film de retour rangé par teinte de la main (spec mains-teinte, § 6.4) : quelle variante joue pour quel visiteur.
import test from 'node:test';
import assert from 'node:assert/strict';
import { returnVariantFor, deviceHasReturnFilm, needsHandsChoice } from '../../src/components/kiosk/kiosk-hands-logic.ts';

const entree = (n, pc) => ({ src: `/kiosk-retour${pc ? '-pc' : ''}-t${n}.mp4`, largeur: pc ? 1920 : 720, hauteur: pc ? 1020 : 1290,
  dureeMs: 5958, octets: 1, av1: { src: `/kiosk-retour${pc ? '-pc' : ''}-t${n}.av1.mp4`, codecs: 'av01.0.05M.08', octets: 1 } });
const planches = (pc) => ({ suivi: `/s${pc ? '-pc' : ''}.json`, caches: `/c${pc ? '-pc' : ''}.webp`, ombres: `/o${pc ? '-pc' : ''}.webp` });
const data = {
  films: { 3: entree(3, false), 5: entree(5, false) }, ...planches(false),
  pc: { films: { 3: entree(3, true) }, ...planches(true) },
};
const dataSansTeinte2 = data;
const dataSansPc = { films: data.films, ...planches(false) };

test('FILM DE LA TEINTE: la teinte du visiteur donne son film, sur téléphone et sur PC', () => {
  const tel = returnVariantFor(data, 5, false);
  assert.deepEqual(tel, { film: data.films[5], ...planches(false) });
  const pc = returnVariantFor(data, 3, true);
  assert.deepEqual(pc, { film: data.pc.films[3], ...planches(true) });
});

test('FILM DE LA TEINTE: pas de teinte, ou une teinte sans film → pas de film (jamais une vidéo cassée)', () => {
  assert.equal(returnVariantFor(data, null, false), null);
  assert.equal(returnVariantFor(dataSansTeinte2, 2, false), null);
  assert.equal(returnVariantFor(dataSansPc, 3, true), null);
  assert.equal(returnVariantFor(data, 5, true), null, 'la teinte 5 n\'a pas de film sur PC');
});

test('FILM DE LA TEINTE: un appareil a un film dès qu\'une teinte est filmée', () => {
  assert.equal(deviceHasReturnFilm(data, false), true);
  assert.equal(deviceHasReturnFilm(data, true), true);
  assert.equal(deviceHasReturnFilm(dataSansPc, true), false);
  assert.equal(deviceHasReturnFilm({ films: {}, ...planches(false) }, false), false);
});

test('FILM DE LA TEINTE: le message des mains ne paraît que si une main va paraître', () => {
  assert.equal(needsHandsChoice({ tone: null, reducedMotion: false, deviceHasFilm: true }), true);
  assert.equal(needsHandsChoice({ tone: 4, reducedMotion: false, deviceHasFilm: true }), false);
  assert.equal(needsHandsChoice({ tone: null, reducedMotion: true, deviceHasFilm: true }), false);
  assert.equal(needsHandsChoice({ tone: null, reducedMotion: false, deviceHasFilm: false }), false);
});
