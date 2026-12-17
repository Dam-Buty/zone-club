import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { readText } from '../helpers/repo.mjs';

// Mesuré sur le Pixel 9a (15/12) : sous la télécommande, la boucle de VHSEffects (grain relu pixel par pixel sur un
// canevas 1920x1080) prenait 68 % du CPU et tenait la page à 9-10 images/s. Gardes statiques sur le montage et la boucle ;
// la décision « le lecteur est couvert » est testée dans remote-logic.test.mjs, celle du grain dans vhs-effects-logic.test.mjs.

const read = (rel) => readText(path.join(process.cwd(), rel));

test('VHSEffects: monté seulement quand le panneau du Cast ne couvre pas le lecteur', () => {
  const src = read('src/components/player/VHSPlayer.tsx');
  // Tâche 13e : la télécommande reste à la fin du film (remoteScreenFor) ; le lecteur est couvert dès que la TV a ce film,
  // le prend ou vient de le finir. Tâche 13f : et sur un échec du Cast de ce film — la télécommande est là, exactement
  // (remoteScreenFor, testée : jamais un lecteur découvert quand la TV a le film).
  assert.match(src, /const tvOwnsFilm = !playsHere\(view\);\s*const remoteScreen = useStore\(state => remoteScreenFor\(/, 'la décision vient de la fonction pure');
  assert.match(src, /const remoteActive = remoteScreen !== null;/);
  assert.ok(!src.includes('castCoversPlayer'), 'remplacée');
  assert.match(src, /\{!remoteActive && <VHSEffects /, 'VHSEffects n\'est monté que sans panneau du Cast');
  assert.ok(!/^\s*<VHSEffects /m.test(src), 'aucun montage sans condition');
});

test('VHSEffects: la boucle s\'arrête page cachée et reprend au retour', () => {
  const src = read('src/components/player/VHSEffects.tsx');
  assert.ok(src.includes("addEventListener('visibilitychange'"), 'écoute visibilitychange');
  assert.ok(src.includes("removeEventListener('visibilitychange'"), 'et la retire au démontage');
  assert.ok(src.includes("document.visibilityState === 'hidden'"), 'cache : plus de requestAnimationFrame');
  assert.ok(src.includes('cancelAnimationFrame'), 'la boucle en cours est annulée');
});

test('VHSEffects: ni grain ni balayage, aucune lecture de pixels, canevas monté seulement quand il sert', () => {
  const src = read('src/components/player/VHSEffects.tsx');
  assert.ok(!src.includes('getImageData') && !src.includes('putImageData'), 'aucune lecture ni écriture de pixels');
  assert.ok(!src.includes('toDataURL') && !src.includes('createImageData'), 'aucune tuile de bruit');
  assert.ok(src.includes('needsLoop(') && src.includes('canvasShown('), 'les décisions viennent de la logique pure');
  assert.ok(!src.includes('mode.loop ||'), 'la décision de boucle n\'est pas recopiée dans le composant');
  const css = read('src/components/player/VHSEffects.module.css');
  assert.ok(!css.includes('will-change') && !css.includes('@keyframes'), 'aucune animation ni calque promu en continu');
  assert.ok(!css.includes('repeating-linear-gradient'), 'aucun dégradé de balayage');
});
