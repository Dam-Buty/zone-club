import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { readText } from '../helpers/repo.mjs';
import {
  KEY_DOWN_MS, KEY_UP_MS, LAYER_SETS, LIGHT_LAYERS, LIGHT_WEIGHT_EPSILON, REST_POSE, TILT_DEADBAND_DEG, TILT_SETTLED_DEG,
  TILT_SMOOTH_MS, easeInOut, fadeLevel, fadesMoving, firstLayerRefusal, lightSurface, lightWeights, poseMoved, poseSettled,
  pressFades, readablePose, resumeTarget, revealCanvas, setFadeMoving, setFadeToward, setMix, setsNeeded, smoothPose,
  steadySet, tiltMode, tiltPermissionAnswer, tiltReading, weightsMoved,
} from '../../src/components/player/remote/remote-light.ts';
import { NIGHT_FADE_MS, nightLayers } from '../../src/components/player/remote/night-mode.ts';
import { REMOTE_TRAVEL_MS } from '../../src/components/player/remote/remote-logic.ts';

// Le relief de la télécommande rétro (tâches 12 et 13d, spec 2026-12-15-telecommande-retro-design.md, § 8 bis) : les
// poids des couches rendues dans Blender selon l'inclinaison du téléphone — le modèle de poids() dans
// tools/telecommande/sorties.py, qui a composé les images « fixe » et « nuit » —, le lissage, la zone morte, quand
// écouter, le passage entre les couches du jour et celles de la nuit, et le fondu de la touche enfoncée dans le canevas ;
// puis les gardes statiques de ce que seul le texte des composants peut montrer.

const ROOT = process.cwd();
const read = (rel) => readText(path.join(ROOT, rel));
const DIR = 'src/components/player/remote';
const CANVAS = `${DIR}/RemoteCanvas.tsx`;
const TILT = `${DIR}/useTiltLight.ts`;
const COMPONENT = `${DIR}/RetroRemote.tsx`;
const CSS = `${DIR}/RetroRemote.module.css`;
const SUIVI = JSON.parse(read('public/telecommande/suivi.json'));

const close = (actual, expected, eps, what) => assert.ok(Math.abs(actual - expected) <= eps, `${what} : ${actual} au lieu de ${expected} (± ${eps})`);
const closeWeights = (actual, expected, eps, what) => {
  for (const layer of LIGHT_LAYERS) close(actual[layer], expected[layer], eps, `${what} ${layer}`);
};

/** poids() de tools/telecommande/sorties.py, réécrit ici sans arrondi : la page doit en être la copie exacte. */
function poidsDeSorties(beta, gamma) {
  const b = (Math.min(90, Math.max(0, beta)) * Math.PI) / 180;
  const rasante = Math.cos(b) ** 2;
  const cote = Math.min(1, Math.max(-1, gamma / 45));
  const borne = (x) => Math.min(1, Math.max(0, x));
  return { ambiance: 1, 'haut-gauche': rasante * borne(1 - cote), 'haut-droite': rasante * borne(1 + cote), face: Math.sin(b) ** 2 };
}

// ===== Les poids des couches =====

test('LUMIÈRE: les couches sont celles du fichier de suivi, dans son ordre, le jour comme la nuit', () => {
  assert.deepEqual([...LIGHT_LAYERS], SUIVI.couches);
  for (const layer of LIGHT_LAYERS) {
    assert.ok(SUIVI.images.jour[layer]?.releve && SUIVI.images.jour[layer]?.enfonce, `couche ${layer} relevée et enfoncée`);
    assert.ok(SUIVI.images.nuitCouches[layer]?.releve && SUIVI.images.nuitCouches[layer]?.enfonce, `couche de nuit ${layer} relevée et enfoncée`);
    for (const here of ['telephone', 'ordinateur', 'tablette']) {
      const phone = SUIVI.images.telephone[here];
      assert.ok(phone[layer]?.releve && phone[layer]?.enfonce, `variante ${here}, couche ${layer}`);
      assert.ok(phone.nuitCouches[layer]?.releve && phone.nuitCouches[layer]?.enfonce, `variante ${here}, couche de nuit ${layer}`);
    }
  }
});

test('LUMIÈRE: à la pose de repos, la page retrouve les poids de l\'image fixe (poseFixe du suivi)', () => {
  assert.equal(REST_POSE.beta, SUIVI.poseFixe.beta);
  assert.equal(REST_POSE.gamma, SUIVI.poseFixe.gamma);
  closeWeights(lightWeights(REST_POSE), SUIVI.poseFixe.poids, 1e-3, 'repos');
});

test('LUMIÈRE: téléphone à plat, la télé rase depuis le haut ; redressé, elle éclaire de face', () => {
  closeWeights(lightWeights({ beta: 0, gamma: 0 }), { ambiance: 1, 'haut-gauche': 1, 'haut-droite': 1, face: 0 }, 1e-12, 'à plat');
  const nearlyFlat = lightWeights({ beta: 5, gamma: 0 });
  assert.ok(nearlyFlat['haut-gauche'] > 0.99 && nearlyFlat['haut-droite'] > 0.99 && nearlyFlat.face < 0.01, 'presque à plat : rasantes fortes, face faible');
  closeWeights(lightWeights({ beta: 90, gamma: 0 }), { ambiance: 1, 'haut-gauche': 0, 'haut-droite': 0, face: 1 }, 1e-12, 'redressé');
  const nearlyUp = lightWeights({ beta: 85, gamma: 0 });
  assert.ok(nearlyUp.face > 0.99 && nearlyUp['haut-gauche'] < 0.01, 'presque redressé : face forte');
  // Au-delà de la verticale, la face reste entière ; tête en bas, à plat (l'ombre ne remonte jamais).
  closeWeights(lightWeights({ beta: 120, gamma: 0 }), lightWeights({ beta: 90, gamma: 0 }), 1e-12, 'au-delà de 90°');
  closeWeights(lightWeights({ beta: -30, gamma: 0 }), lightWeights({ beta: 0, gamma: 0 }), 1e-12, 'sous l\'horizontale');
});

test('LUMIÈRE: penché à gauche, la rasante de droite s\'éteint ; à droite, celle de gauche', () => {
  const left = lightWeights({ beta: 0, gamma: -22.5 });
  close(left['haut-gauche'], 1, 1e-12, 'gauche, rasante gauche');
  close(left['haut-droite'], 0.5, 1e-12, 'gauche, rasante droite');
  const right = lightWeights({ beta: 0, gamma: 22.5 });
  close(right['haut-gauche'], 0.5, 1e-12, 'droite, rasante gauche');
  close(right['haut-droite'], 1, 1e-12, 'droite, rasante droite');
  // À ± 45° et au-delà, un seul côté.
  for (const gamma of [-45, -80]) assert.equal(lightWeights({ beta: 0, gamma })['haut-droite'], 0);
  for (const gamma of [45, 80]) assert.equal(lightWeights({ beta: 0, gamma })['haut-gauche'], 0);
  // Penché sans être à plat : le décalage garde la part rasante de beta.
  closeWeights(lightWeights({ beta: 40, gamma: -20 }), poidsDeSorties(40, -20), 1e-12, 'beta 40, gamma -20');
});

test('LUMIÈRE: le modèle est celui de sorties.py sur toute la grille, chaque poids dans [0, 1], l\'ambiance jamais nulle', () => {
  for (let beta = -180; beta <= 180; beta += 7.5) {
    for (let gamma = -90; gamma <= 90; gamma += 7.5) {
      const w = lightWeights({ beta, gamma });
      closeWeights(w, poidsDeSorties(beta, gamma), 1e-12, `(${beta}, ${gamma})`);
      assert.equal(w.ambiance, 1, 'ambiance pleine');
      for (const layer of LIGHT_LAYERS) assert.ok(w[layer] >= 0 && w[layer] <= 1, `${layer} = ${w[layer]} hors de [0, 1]`);
    }
  }
});

test('LUMIÈRE: des angles illisibles prennent ceux de la pose de repos, avant tout calcul, sans aucun NaN', () => {
  const rest = lightWeights(REST_POSE);
  const unreadable = [null, undefined, NaN, Infinity, -Infinity, 'quarante', {}];
  for (const beta of unreadable) {
    for (const gamma of unreadable) {
      const w = lightWeights({ beta, gamma });
      closeWeights(w, rest, 0, `(${String(beta)}, ${String(gamma)})`);
    }
  }
  // Hors des bornes de deviceorientation (beta dans [-180, 180], gamma dans [-90, 90]) : une lecture fausse.
  for (const [beta, gamma] of [[181, 0], [-500, 0], [40, 91], [40, -1000], [1e9, -1e9]]) {
    closeWeights(lightWeights({ beta, gamma }), rest, 0, `hors bornes (${beta}, ${gamma})`);
  }
  closeWeights(lightWeights(null), rest, 0, 'pose absente');
  closeWeights(lightWeights(undefined), rest, 0, 'pose indéfinie');
  // Angle par angle : un beta illisible n'efface pas un gamma lisible.
  closeWeights(lightWeights({ beta: NaN, gamma: 30 }), lightWeights({ beta: REST_POSE.beta, gamma: 30 }), 0, 'beta seul illisible');
  closeWeights(lightWeights({ beta: 70, gamma: null }), lightWeights({ beta: 70, gamma: REST_POSE.gamma }), 0, 'gamma seul illisible');
  assert.deepEqual(readablePose({ beta: null, gamma: Infinity }), { beta: REST_POSE.beta, gamma: REST_POSE.gamma });
  assert.deepEqual(readablePose({ beta: -180, gamma: 90 }), { beta: -180, gamma: 90 }, 'les bornes elles-mêmes se lisent');
});

// ===== Le lissage, la zone morte =====

test('LUMIÈRE: le lissage fait environ 63 % du chemin en 300 ms, quel que soit le découpage en images', () => {
  assert.equal(TILT_SMOOTH_MS, 300);
  const from = { beta: 40, gamma: 0 };
  const to = { beta: 90, gamma: -20 };
  const p = smoothPose(from, to, 300);
  close((p.beta - 40) / 50, 1 - Math.exp(-1), 1e-12, 'beta à 300 ms');
  close(p.gamma / -20, 1 - Math.exp(-1), 1e-12, 'gamma à 300 ms');
  assert.ok((p.beta - 40) / 50 > 0.62 && (p.beta - 40) / 50 < 0.64, 'environ 63 %');
  // Deux images de 150 ms = une de 300 ms : la vitesse ne dépend pas de la cadence de l'écran.
  const twice = smoothPose(smoothPose(from, to, 150), to, 150);
  close(twice.beta, p.beta, 1e-9, 'beta en deux fois');
  close(twice.gamma, p.gamma, 1e-9, 'gamma en deux fois');
  // Rien d'écoulé, ou un temps illisible : la pose ne bouge pas ; un temps infini : elle arrive.
  for (const dt of [0, -16, NaN]) assert.deepEqual(smoothPose(from, to, dt), from, `dt = ${dt}`);
  assert.deepEqual(smoothPose(from, to, Infinity), to);
  // Une lecture illisible tire vers la pose de repos, jamais vers NaN.
  const q = smoothPose({ beta: 80, gamma: 10 }, { beta: NaN, gamma: null }, 300);
  assert.ok(Number.isFinite(q.beta) && Number.isFinite(q.gamma));
  assert.ok(q.beta < 80 && q.beta > REST_POSE.beta && q.gamma < 10 && q.gamma > REST_POSE.gamma);
});

test('LUMIÈRE: une lecture qui bouge de moins d\'un demi-degré est ignorée ; la pose est posée à 0,05° près', () => {
  assert.equal(TILT_DEADBAND_DEG, 0.5);
  assert.equal(TILT_SETTLED_DEG, 0.05);
  const at = { beta: 40, gamma: 0 };
  assert.equal(poseMoved(at, { beta: 40.4, gamma: -0.4 }), false, 'le tremblement de la main');
  assert.equal(poseMoved(at, { beta: 40.5, gamma: 0 }), true);
  assert.equal(poseMoved(at, { beta: 40, gamma: -0.6 }), true);
  assert.equal(poseSettled(at, { beta: 40.04, gamma: 0.04 }), true);
  assert.equal(poseSettled(at, { beta: 40.06, gamma: 0 }), false);
});

test('LUMIÈRE: au retour du suivi, la lumière rejoint la dernière lecture sans attendre que le téléphone bouge', () => {
  // Chrome n'envoie un événement que quand l'angle change : après une perte du contexte (lumière ramenée au repos),
  // un téléphone immobile n'en enverrait plus. Trouvé à l'essai dans Chrome (contexte rendu, β 5 : restée à 40°).
  assert.equal(resumeTarget(REST_POSE, null), null, 'aucune lecture encore');
  assert.deepEqual(resumeTarget(REST_POSE, { beta: 5, gamma: 0 }), { beta: 5, gamma: 0 });
  assert.equal(resumeTarget(REST_POSE, { beta: 40.2, gamma: -0.3 }), null, 'déjà là, à la zone morte près');
});

test('LUMIÈRE: le canevas ne redessine qu\'un changement de poids visible', () => {
  const w = lightWeights(REST_POSE);
  assert.equal(weightsMoved(null, w), true, 'rien encore dessiné');
  assert.equal(weightsMoved(w, { ...w }), false);
  assert.equal(weightsMoved(w, { ...w, face: w.face + LIGHT_WEIGHT_EPSILON / 2 }), false);
  assert.equal(weightsMoved(w, { ...w, 'haut-droite': w['haut-droite'] - LIGHT_WEIGHT_EPSILON }), true);
  // Un millième de poids : moins d'un quart de niveau sur 255 en sortie.
  assert.ok(LIGHT_WEIGHT_EPSILON <= 1e-3);
});

// ===== Quand suivre l'inclinaison =====

test('LUMIÈRE: suivre, veiller, se tenir à la pose de repos, ou rester figée', () => {
  // Plus d'interrupteur : la nuit ne coupe plus l'écoute (tâche 13d) ; seuls « moins de mouvement » et un refus la fixent.
  const base = { reducedMotion: false, permission: 'unasked', hidden: false, drawing: true };
  // L'écoute commence au montage : sur le Chrome du Pixel, les événements arrivent sans rien demander.
  assert.equal(tiltMode(base), 'follow');
  assert.equal(tiltMode({ ...base, permission: 'asking' }), 'follow');
  assert.equal(tiltMode({ ...base, permission: 'granted' }), 'follow');
  // Le canevas ne dessine pas (pas encore monté, en chargement, contexte perdu) : on écoute et on retient les mesures,
  // la lumière reste à la pose de repos — celle de l'image fixe à l'écran.
  assert.equal(tiltMode({ ...base, drawing: false }), 'watch');
  // Lumière fixe à la pose de repos, sans écoute : moins de mouvement demandé, autorisation refusée.
  assert.equal(tiltMode({ ...base, reducedMotion: true }), 'rest');
  assert.equal(tiltMode({ ...base, reducedMotion: true, drawing: false }), 'rest');
  assert.equal(tiltMode({ ...base, permission: 'denied' }), 'rest');
  assert.equal(tiltMode({ ...base, permission: 'denied', hidden: true }), 'rest');
  // Page cachée : plus d'écoute, la lumière reste où elle est (rien ne se voit, rien ne glisse au retour).
  assert.equal(tiltMode({ ...base, hidden: true }), 'frozen');
  assert.equal(tiltMode({ ...base, hidden: true, drawing: false }), 'frozen');
  assert.equal(tiltPermissionAnswer('granted'), 'granted');
  for (const answer of ['denied', 'default', undefined, null, 'GRANTED']) assert.equal(tiltPermissionAnswer(answer), 'denied');
});

// ===== Canevas ou image fixe (arbitrage du contrôleur, 15/12) =====

test('LUMIÈRE: une mesure valable a beta et gamma finis, dans les bornes de deviceorientation', () => {
  assert.deepEqual(tiltReading({ beta: 5, gamma: -12.5 }), { beta: 5, gamma: -12.5 });
  assert.deepEqual(tiltReading({ beta: -180, gamma: 90 }), { beta: -180, gamma: 90 });
  // Le PC sans capteur envoie un événement aux angles nuls ; un seul angle illisible suffit à écarter la mesure.
  for (const [beta, gamma] of [[null, null], [NaN, 0], [0, NaN], [Infinity, 0], [0, -Infinity], [null, 10], [40, undefined], ['5', 0], [181, 0], [0, -91]]) {
    assert.equal(tiltReading({ beta, gamma }), null, `(${String(beta)}, ${String(gamma)})`);
  }
  assert.equal(tiltReading(null), null);
  assert.equal(tiltReading(undefined), null);
});

test('LUMIÈRE: le canevas et ses couches ne viennent qu\'avec une vraie inclinaison ; sinon, l\'image fixe seule', () => {
  const base = { reducedMotion: false, permission: 'unasked', measured: false, drawing: false };
  // `fixe` : l'image fixe du rendu DOM — « fixe » le jour, « nuit » la nuit (nightLayers en décide, pas la lumière).
  const fixe = { mount: false, shows: 'fixe' };
  // Aucune mesure (PC sans gyroscope) : l'image fixe, qui EST la pose de repos ; ni canevas ni couches.
  assert.deepEqual(lightSurface(base), fixe);
  // Une mesure NaN ou nulle ne compte pas : toujours l'image fixe.
  for (const reading of [{ beta: NaN, gamma: 0 }, { beta: null, gamma: null }]) {
    assert.deepEqual(lightSurface({ ...base, measured: tiltReading(reading) !== null }), fixe);
  }
  // « Moins de mouvement », refus de l'autorisation : l'image fixe, même avec des mesures.
  assert.deepEqual(lightSurface({ ...base, measured: true, reducedMotion: true }), fixe);
  assert.deepEqual(lightSurface({ ...base, measured: true, drawing: true, reducedMotion: true }), fixe);
  assert.deepEqual(lightSurface({ ...base, measured: true, permission: 'denied' }), fixe);
  // Première mesure valable : le canevas se monte ; l'image fixe reste à l'écran jusqu'à son premier dessin.
  assert.deepEqual(lightSurface({ ...base, measured: tiltReading({ beta: 5, gamma: 0 }) !== null }), { mount: true, shows: 'fixe' });
  assert.deepEqual(lightSurface({ ...base, measured: true, drawing: true }), { mount: true, shows: 'canvas' });
  // Contexte perdu : il ne dessine plus, l'image fixe reprend ; le canevas reste monté, caché, pour un contexte rendu
  // (une perte définitive reste donc sur l'image fixe).
  assert.deepEqual(lightSurface({ ...base, measured: true, drawing: false }), { mount: true, shows: 'fixe' });
});

// ===== La nuit aussi (tâche 13d : décision de Rusmir du 15/12 au soir, après l'essai sur le Pixel) =====

test('LUMIÈRE 13d: la nuit, le relief suit l\'inclinaison comme le jour ; « moins de mouvement » → l\'image fixe de nuit', () => {
  // « Même la nuit tu as la lumière du téléviseur qui arrive de face » : aucune phase ne coupe plus le relief.
  const phases = ['day', 'to-night', 'night', 'to-day'];
  for (const phase of phases) {
    const layers = nightLayers(phase);
    assert.ok(!('dayLight' in layers), `${phase} : plus de « lumière du jour » qu'on éteint la nuit`);
    // Les entrées de la décision ne viennent pas de la phase : la nuit posée suit comme le jour.
    assert.equal(tiltMode({ reducedMotion: false, permission: 'unasked', hidden: false, drawing: true }), 'follow', `${phase} : suivi`);
    assert.equal(tiltMode({ reducedMotion: false, permission: 'unasked', hidden: false, drawing: false }), 'watch', `${phase} : veille`);
    assert.deepEqual(lightSurface({ reducedMotion: false, permission: 'unasked', measured: true, drawing: true }), { mount: true, shows: 'canvas' }, `${phase} : le canevas dès une mesure`);
    assert.deepEqual(lightSurface({ reducedMotion: true, permission: 'unasked', measured: true, drawing: false }), { mount: false, shows: 'fixe' }, `${phase} : moins de mouvement`);
  }
  // Le jeu de couches suit le mode voulu ; l'image fixe du rendu DOM aussi (la paire de nuit dès le fondu vers la nuit).
  assert.deepEqual(phases.map((p) => nightLayers(p).reliefSet), ['jour', 'nuit', 'nuit', 'jour']);
  assert.deepEqual(phases.map((p) => nightLayers(p).nightShown), [false, true, true, false]);
  // Le rendu DOM est posé hors de son fondu : c'est là seulement qu'un canevas qui n'était pas montré peut apparaître.
  assert.deepEqual(phases.map((p) => nightLayers(p).settled), [true, false, true, false]);
  // Les mêmes poids la nuit : l'atténuation de la télé est déjà dans les images (10 % de la force du jour).
  assert.deepEqual([...LAYER_SETS], ['jour', 'nuit']);
});

test('LUMIÈRE 13d: le fondu suit la courbe ease-in-out des feuilles de style, celle du rendu DOM', () => {
  assert.equal(easeInOut(0), 0);
  assert.equal(easeInOut(1), 1);
  close(easeInOut(0.5), 0.5, 1e-9, 'milieu');
  // cubic-bezier(0.42, 0, 0.58, 1), évaluée ici dans l'autre sens : pour chaque paramètre s, le point (x(s), y(s)).
  const bez = (s, p1, p2) => 3 * (1 - s) ** 2 * s * p1 + 3 * (1 - s) * s ** 2 * p2 + s ** 3;
  for (let s = 0; s <= 1.0001; s += 0.01) close(easeInOut(bez(s, 0.42, 0.58)), bez(s, 0, 1), 1e-6, `s = ${s.toFixed(2)}`);
  let prev = 0;
  for (let t = 0; t <= 1.0001; t += 0.005) {
    const e = easeInOut(t);
    assert.ok(e >= prev - 1e-12, `croissante à ${t}`);
    close(easeInOut(1 - t), 1 - e, 1e-9, `symétrique à ${t}`);
    prev = e;
  }
  // Hors de [0, 1] ou illisible : bornée, jamais NaN.
  assert.equal(easeInOut(-1), 0);
  assert.equal(easeInOut(2), 1);
  assert.equal(easeInOut(NaN), 0);
});

test('LUMIÈRE 13d: jour → nuit dans le canevas — l\'ancien jeu reste tant que le nouveau charge, puis 900 ms sans saut', () => {
  let fade = steadySet('jour');
  assert.equal(setMix(fade, 0), 0, '0 = le jour seul');
  assert.equal(setFadeMoving(fade, 0), false);
  assert.deepEqual(setsNeeded(fade, 'jour', 0), ['jour'], 'hors fondu, un seul jeu en mémoire');
  // LIGHT : la nuit voulue, pas encore chargée → rien ne bouge, le jour reste à l'écran, la nuit se charge.
  fade = setFadeToward(fade, 'nuit', false, 1000, false);
  assert.equal(setMix(fade, 1200), 0, 'le jour reste affiché');
  assert.equal(setFadeMoving(fade, 1200), false);
  assert.deepEqual(setsNeeded(fade, 'nuit', 1200), ['jour', 'nuit'], 'le jour affiché et la nuit qui se charge');
  // Chargée à 1 300 ms : le fondu part de là, en NIGHT_FADE_MS.
  fade = setFadeToward(fade, 'nuit', true, 1300, false);
  assert.equal(setMix(fade, 1300), 0, 'aucun saut au départ');
  close(setMix(fade, 1300 + NIGHT_FADE_MS / 2), 0.5, 1e-9, 'mi-fondu');
  assert.equal(setFadeMoving(fade, 1300 + NIGHT_FADE_MS - 1), true);
  assert.deepEqual(setsNeeded(fade, 'nuit', 1750), ['jour', 'nuit'], 'pendant le fondu, les deux');
  assert.equal(setMix(fade, 1300 + NIGHT_FADE_MS), 1, '1 = la nuit seule');
  assert.equal(setFadeMoving(fade, 1300 + NIGHT_FADE_MS), false);
  assert.deepEqual(setsNeeded(fade, 'nuit', 1300 + NIGHT_FADE_MS), ['nuit'], 'la nuit posée : le jour est rendu');
  // Redemandé alors qu'il y va ou y est : inchangé.
  assert.equal(setFadeToward(fade, 'nuit', true, 1500, false), fade);
  // Et le retour au jour, une fois chargé.
  const back = setFadeToward(fade, 'jour', true, 5000, false);
  assert.equal(setMix(back, 5000), 1);
  assert.equal(setMix(back, 5000 + NIGHT_FADE_MS), 0);
  assert.deepEqual(setsNeeded(back, 'jour', 5000 + NIGHT_FADE_MS), ['jour']);
});

test('LUMIÈRE 13d: LIGHT rappuyé pendant le fondu — il repart d\'où il en est, sans saut, en proportion du chemin', () => {
  let fade = setFadeToward(steadySet('jour'), 'nuit', true, 0, false);
  const m = setMix(fade, 300);
  assert.ok(m > 0 && m < 1);
  fade = setFadeToward(fade, 'jour', true, 300, false);
  close(setMix(fade, 300), m, 1e-12, 'aucun saut au demi-tour');
  close(fade.ms, NIGHT_FADE_MS * m, 1e-9, 'le chemin restant, à la même allure');
  assert.equal(setMix(fade, 300 + fade.ms), 0);
  // Une suite d'allers et retours, image par image (16 ms) : jamais de saut, quelle que soit l'heure du changement, et
  // jamais plus de deux jeux ; hors fondu, posé sur le jeu voulu, un seul.
  const want = (t) => (t < 200 ? 'jour' : t < 520 ? 'nuit' : t < 610 ? 'jour' : t < 2000 ? 'nuit' : 'jour');
  const loaded = (set, t) => set === 'jour' || t >= 350; // la nuit n'arrive qu'à 350 ms : le fondu l'attend
  fade = steadySet('jour');
  let prev = 0;
  let maxStep = 0;
  for (let t = 0; t <= 4000; t += 16) {
    fade = setFadeToward(fade, want(t), loaded(want(t), t), t, false);
    const mix = setMix(fade, t);
    maxStep = Math.max(maxStep, Math.abs(mix - prev));
    prev = mix;
    const needed = setsNeeded(fade, want(t), t);
    assert.ok(needed.length >= 1 && needed.length <= 2);
    if (!setFadeMoving(fade, t) && mix === (want(t) === 'nuit' ? 1 : 0)) assert.deepEqual(needed, [want(t)], `posé à ${t} ms : un seul jeu`);
    if (t < 350) assert.equal(mix, 0, `${t} ms : la nuit pas encore chargée, le jour reste`);
  }
  // La plus forte pente de ease-in-out est 1,72 : en 16 ms d'un fondu de 900 ms, 0,031 au plus.
  assert.ok(maxStep < 0.035, `plus grand pas d'une image à la suivante : ${maxStep}`);
  assert.equal(prev, 0, 'revenu au jour');
});

test('LUMIÈRE 13d: canevas pas encore montré — le jeu change d\'un coup, une fois chargé', () => {
  let fade = setFadeToward(steadySet('jour'), 'nuit', false, 0, true);
  assert.equal(setMix(fade, 0), 0, 'pas encore chargé : on attend');
  assert.deepEqual(setsNeeded(fade, 'nuit', 0), ['jour', 'nuit']);
  fade = setFadeToward(fade, 'nuit', true, 50, true);
  assert.equal(setMix(fade, 50), 1, 'personne ne le voit : sans fondu');
  assert.equal(setFadeMoving(fade, 50), false);
  assert.deepEqual(setsNeeded(fade, 'nuit', 50), ['nuit']);
  assert.deepEqual(steadySet('nuit'), { from: 1, to: 1, at: 0, ms: 0 });
});

test('LUMIÈRE 13d: un canevas pas encore montré n\'apparaît que sur le rendu DOM posé, au même jeu ; montré, il mène son fondu', () => {
  const day = steadySet('jour');
  const night = steadySet('nuit');
  assert.equal(revealCanvas({ shown: false, settled: true, fade: day, want: 'jour', now: 0 }), true, 'le jour posé');
  assert.equal(revealCanvas({ shown: false, settled: true, fade: night, want: 'nuit', now: 0 }), true, 'la nuit posée');
  // Le rendu DOM en plein fondu (une première mesure arrivée juste après LIGHT) : sa première image sauterait.
  assert.equal(revealCanvas({ shown: false, settled: false, fade: night, want: 'nuit', now: 0 }), false);
  // Le canevas a encore l'ancien jeu (le nouveau charge) alors que le rendu DOM dessous a fini son fondu : attendre.
  assert.equal(revealCanvas({ shown: false, settled: true, fade: day, want: 'nuit', now: 0 }), false);
  const going = setFadeToward(day, 'nuit', true, 0, false);
  assert.equal(revealCanvas({ shown: false, settled: true, fade: going, want: 'nuit', now: 100 }), false, 'en route');
  // Déjà montré : il reste, pendant le fondu du rendu DOM dessous et pendant le sien.
  assert.equal(revealCanvas({ shown: true, settled: false, fade: going, want: 'nuit', now: 100 }), true);
});

// ===== La touche enfoncée dans le canevas =====

test('LUMIÈRE: la touche enfoncée apparaît en 40 ms et remonte en 60 ms', () => {
  assert.equal(KEY_DOWN_MS, REMOTE_TRAVEL_MS);
  assert.equal(KEY_UP_MS, 60);
  let fades = pressFades({}, 'play', 1000);
  assert.equal(fadeLevel(fades.play, 1000), 0);
  close(fadeLevel(fades.play, 1020), 0.5, 1e-12, 'mi-course');
  assert.equal(fadeLevel(fades.play, 1040), 1);
  assert.equal(fadeLevel(fades.play, 5000), 1);
  assert.equal(fadesMoving(fades, 1030), true);
  assert.equal(fadesMoving(fades, 1040), false);
  // Rappelé avec la même touche : rien ne recommence.
  assert.equal(pressFades(fades, 'play', 1100).play, fades.play);
  // Le doigt se lève : la touche remonte, vite d'abord puis plus doucement (comme le ease-out de la feuille).
  fades = pressFades(fades, null, 2000);
  close(fadeLevel(fades.play, 2030), 0.25, 1e-12, 'mi-remontée');
  assert.equal(fadeLevel(fades.play, 2060), 0);
  assert.equal(fadesMoving(fades, 2059), true);
  assert.equal(fadesMoving(fades, 2060), false);
  // Une fois remontée, elle sort de la liste.
  assert.deepEqual(pressFades(fades, null, 2100), {});
});

test('LUMIÈRE: une autre touche pendant la remontée, ou la même rappuyée en route', () => {
  let fades = pressFades({}, 'play', 0);
  fades = pressFades(fades, 'stop', 20);
  // PLAY remonte depuis là où elle en était (à mi-course), STOP descend.
  close(fadeLevel(fades.play, 20), 0.5, 1e-12, 'PLAY part de mi-course');
  assert.equal(fadeLevel(fades.play, 80), 0);
  assert.equal(fadeLevel(fades.stop, 60), 1);
  // STOP relâchée à mi-remontée puis rappuyée : elle redescend depuis ce niveau, sans saut.
  fades = pressFades(fades, null, 100);
  const level = fadeLevel(fades.stop, 130);
  fades = pressFades(fades, 'stop', 130);
  close(fadeLevel(fades.stop, 130), level, 1e-12, 'pas de saut');
  assert.equal(fadeLevel(fades.stop, 130 + KEY_DOWN_MS), 1);
});

// ===== Une panne de la lumière du jour laisse une trace (relecture de la tâche 12) =====

test('LUMIÈRE: la raison du premier refus d\'une couche est gardée, adresse et motif', () => {
  const urls = ['/telecommande/jour-ambiance-releve.webp', '/telecommande/jour-haut-gauche-releve.webp', '/telecommande/jour-haut-droite-releve.webp'];
  const ok = { status: 'fulfilled', value: {} };
  assert.equal(firstLayerRefusal(urls, [ok, ok, ok]), null, 'tout est arrivé');
  // Une couche absente au déploiement : son adresse et le statut HTTP.
  assert.equal(
    firstLayerRefusal(urls, [ok, { status: 'rejected', reason: new Error('HTTP 404') }, { status: 'rejected', reason: new Error('HTTP 500') }]),
    '/telecommande/jour-haut-gauche-releve.webp : HTTP 404',
    'la PREMIÈRE refusée',
  );
  // Une image qui ne se décode pas (DOMException du navigateur) : son nom reste.
  const decode = Object.assign(new Error('The source image could not be decoded.'), { name: 'InvalidStateError' });
  assert.equal(firstLayerRefusal(urls, [{ status: 'rejected', reason: decode }, ok, ok]), '/telecommande/jour-ambiance-releve.webp : InvalidStateError : The source image could not be decoded.');
  // Une raison qui n'est pas une erreur.
  assert.equal(firstLayerRefusal(urls, [ok, ok, { status: 'rejected', reason: 'réseau coupé' }]), '/telecommande/jour-haut-droite-releve.webp : réseau coupé');
});

test('LUMIÈRE: aucune panne de la lumière du jour n\'est avalée sans trace dans le canevas', () => {
  const src = read(CANVAS);
  // Aucun catch vide (ni corps vide, ni corps fait de seuls commentaires), et chacun laisse une trace en console.
  let at = src.indexOf('catch');
  let seen = 0;
  while (at >= 0) {
    const open = src.indexOf('{', at);
    let depth = 0;
    let end = open;
    for (; end < src.length; end++) {
      if (src[end] === '{') depth += 1;
      else if (src[end] === '}' && --depth === 0) break;
    }
    const body = src.slice(open + 1, end).replace(/\/\/[^\n]*/g, '').replace(/\/\*[\s\S]*?\*\//g, '').trim();
    assert.ok(body.length > 0, `catch vide à la position ${at} : ${src.slice(at, end + 1).slice(0, 120)}`);
    assert.ok(/console\.warn\('\[télécommande\]/.test(body), `le catch à la position ${at} laisse une trace en console`);
    seen += 1;
    at = src.indexOf('catch', end);
  }
  assert.ok(seen >= 1, 'le chargement des couches a son catch');
  // La raison du premier refus (adresse + statut) part dans l'erreur ; le statut HTTP est dans le motif.
  assert.ok(src.includes('firstLayerRefusal('), 'loadAll garde la première raison');
  assert.ok(/throw new Error\(`HTTP \$\{response\.status\}`\)/.test(src), 'le statut HTTP d\'une couche refusée');
  // WebGL absent : le repli reste silencieux pour le visiteur, mais la console le dit.
  assert.ok(/if \(gl === null\) \{[^}]*console\.warn\('\[télécommande\]/.test(src), 'getContext à null laisse une trace');
  // Shader refusé (un pilote Mali, par exemple) : le journal du compilateur et de l'édition des liens part avec l'erreur.
  assert.ok(/throw new Error\(`[^`]*\$\{[^}]*getShaderInfoLog/.test(src), 'le journal du compilateur dans le message');
  assert.ok(/throw new Error\(`[^`]*\$\{[^}]*getProgramInfoLog/.test(src), 'le journal de l\'édition des liens dans le message');
});

// ===== Gardes statiques =====

test('LUMIÈRE: le canevas est du WebGL nu, mélangé en lumière linéaire, et rend la main au rendu DOM', () => {
  const src = read(CANVAS);
  assert.ok(src.includes("getContext('webgl'"), 'WebGL nu, sans R3F ni three');
  assert.ok(!/from '(three|@react-three)/.test(src), 'aucun import de three ni de R3F');
  // sRGB → linéaire à la lecture, somme pondérée, linéaire → sRGB écrêté à 1 en sortie (vue « Standard » de Blender).
  for (const piece of ['0.04045', '12.92', '0.055', '1.055', 'vec3(2.4)', '1.0 / 2.4', '0.0031308', 'clamp(c, 0.0, 1.0)']) {
    assert.ok(src.includes(piece), `le shader contient ${piece}`);
  }
  assert.ok(src.includes('u_weights'), 'les poids passent au shader');
  assert.ok(src.includes('lightWeights('), 'les poids viennent de la logique pure');
  // Les octets de l'image tels quels : aucune conversion de couleur au décodage ni au chargement.
  assert.ok(src.includes("colorSpaceConversion: 'none'"), 'createImageBitmap sans conversion');
  assert.ok(src.includes('UNPACK_COLORSPACE_CONVERSION_WEBGL'), 'texImage2D sans conversion');
  // Les couches, la touche enfoncée dans les images « enfoncée », la variante de l'appareil.
  assert.ok(src.includes('images.jour') && src.includes('images.telephone'), 'couches du jour et variante de TÉLÉPHONE');
  assert.ok(src.includes('repeint') && src.includes('varianteTelephone'), 'rectangles du suivi');
  // Perte du contexte : la page reprend le rendu DOM, puis le canevas revient avec le contexte.
  assert.ok(/addEventListener\('webglcontextlost'/.test(src) && src.includes('preventDefault()'), 'perte du contexte annoncée et rattrapable');
  assert.ok(/addEventListener\('webglcontextrestored'/.test(src), 'contexte rendu');
  assert.ok(src.includes('useTiltLight({'), 'la pose vient du crochet');
  assert.ok(!/\d(\.\d+)?px\b/.test(src) && !/\b(left|top|width|height|right|bottom)\s*:\s*-?\d/.test(src), 'aucune position écrite en dur');
});

test('LUMIÈRE 13d: le canevas mélange aussi les couches de nuit, un seul jeu en mémoire hors fondu', () => {
  const src = read(CANVAS);
  // Les couches de nuit : l'image entière et la variante de TÉLÉPHONE de l'appareil, relevées et enfoncées.
  assert.ok(src.includes('images.nuitCouches'), 'couches de nuit de l\'image entière');
  assert.ok(/\]\.nuitCouches\b|\bphone\.nuitCouches\b/.test(src), 'couches de nuit de la variante de TÉLÉPHONE');
  // Le passage et la mémoire sont décidés par la logique pure.
  for (const fn of ['steadySet(', 'setFadeToward(', 'setMix(', 'setFadeMoving(', 'setsNeeded(', 'revealCanvas(']) assert.ok(src.includes(fn), `${fn} de la logique pure`);
  // Pendant le fondu seulement, un programme qui lit les deux jeux et les mélange ; hors fondu, un jeu, quatre lectures.
  assert.ok(src.includes('#define CROSSFADE') && src.includes('#ifdef CROSSFADE') && src.includes('u_mix'), 'le programme du fondu');
  for (let i = 0; i < 8; i++) assert.ok(src.includes(`u_layer${i}`), `échantillonneur u_layer${i}`);
  // Le jeu qui ne sert plus est rendu au GPU ; les mêmes poids, jour et nuit.
  assert.ok(src.includes('deleteTexture('), 'textures rendues');
  assert.ok(src.includes('lightWeights('), 'les poids de l\'inclinaison');
  // La nuit n'éteint plus rien : ni `enabled` ni phase passée au crochet.
  assert.ok(/useTiltLight\(\{ drawing \}\)/.test(src), 'le crochet ne reçoit que `drawing`');
});

test('LUMIÈRE: le crochet écoute l\'inclinaison et la relâche, demande l\'autorisation si elle existe, respecte « moins de mouvement »', () => {
  const src = read(TILT);
  assert.ok(/addEventListener\('deviceorientation', \w+\)/.test(src) && /removeEventListener\('deviceorientation', \w+\)/.test(src), 'écoute posée et retirée');
  assert.ok(src.includes('requestPermission'), 'DeviceOrientationEvent.requestPermission quand elle existe');
  assert.ok(src.includes("'(prefers-reduced-motion: reduce)'"), 'moins de mouvement');
  assert.ok(src.includes("'visibilitychange'"), 'page cachée');
  for (const fn of ['tiltMode(', 'tiltReading(', 'lightSurface(', 'smoothPose(', 'poseMoved(', 'poseSettled(', 'resumeTarget(']) assert.ok(src.includes(fn), `${fn} de la logique pure`);
  assert.ok(src.includes('cancelAnimationFrame('), 'le lissage s\'arrête avec l\'écoute');
});

test('LUMIÈRE: le canevas n\'est monté que si la décision le dit, et rien ne précharge les couches', () => {
  const src = read(CANVAS);
  const at = src.indexOf('export const RemoteRelief');
  assert.ok(at > 0, 'RemoteRelief porte le crochet et décide');
  const light = src.slice(at);
  assert.ok(/surface\.mount\s*\?\s*<RemoteCanvas\b/.test(light) || /if \(!surface\.mount\) return null;/.test(light), 'canevas monté selon lightSurface');
  // Le canevas ne suit pas l'inclinaison lui-même : il reçoit la pose, et dit quand il dessine.
  const canvas = src.slice(src.indexOf('export const RemoteCanvas'), at);
  assert.ok(!canvas.includes('useTiltLight('), 'RemoteCanvas reçoit la pose');
  // Aucune couche demandée d'avance, ni du jour ni de la nuit : ~74 Mo de GPU ne se justifient que si la lumière bouge.
  const remote = read(COMPONENT);
  const preload = remote.slice(remote.indexOf('export function preloadRetroRemote('), remote.indexOf('export function useRetroRemotePreload('));
  assert.ok(!/layerUrls|images\.jour|jour-|nuitCouches/.test(preload), 'le préchargement ne demande aucune couche');
  assert.ok(!/layerUrls|nuitCouches/.test(remote), 'RetroRemote ne connaît pas les couches');
});

test('LUMIÈRE: la télécommande pose le canevas sur son rendu DOM et demande l\'inclinaison au premier appui', () => {
  const src = read(COMPONENT);
  assert.ok(/<RemoteRelief\b[^>]*pressed=\{keys\.pressed\}/.test(src), 'le canevas peint la touche enfoncée');
  // Le rendu DOM reste : sans mesure, sans WebGL, à la perte du contexte, avec « moins de mouvement ».
  assert.ok(src.includes('images.fixe.releve') && src.includes('images.fixe.enfonce'), 'l\'image fixe reste dessous');
  assert.ok(src.indexOf('styles.press') < src.indexOf('<RemoteRelief'), 'le canevas couvre la photo et les touches DOM');
  // Le jour comme la nuit : le canevas couvre aussi la paire de nuit du rendu DOM (tâche 13d).
  assert.ok(src.indexOf('styles.night') > 0 && src.indexOf('styles.night') < src.indexOf('<RemoteRelief'), 'le canevas couvre la paire de nuit');
  assert.ok(src.indexOf('<RemoteRelief') < src.indexOf('styles.lamp'), 'voyants, diode, afficheur et zones d\'appui restent au-dessus');
  assert.ok(src.includes('askTiltPermission()'), 'l\'appui est le geste qui demande l\'autorisation');
  const css = read(CSS);
  assert.ok(/\.canvas\s*\{[^}]*pointer-events:\s*none/.test(css), 'le canevas laisse passer le doigt');
  assert.ok(/\.canvas\s*\{[^}]*visibility:\s*hidden/.test(css), 'caché tant qu\'il n\'a rien dessiné');
});

test('LUMIÈRE: avec « moins de mouvement », le titre ne défile plus et la confirmation ne clignote plus (WCAG 2.2.2)', () => {
  const css = read(CSS);
  const block = css.match(/@media \(prefers-reduced-motion: reduce\)\s*\{([\s\S]*?)\n\}/)?.[1] ?? '';
  assert.ok(/\.lcdBlink/.test(block), 'clignotement');
  assert.ok(/animation:\s*none/.test(block), 'sans animation');
  // Le titre défile pas à pas, mené par la page (lcdScrollAt, tâche 13e0) : « moins de mouvement » le fige.
  assert.ok(/mode=\{night\.reducedMotion \? 'still' : 'loop'\}/.test(read(COMPONENT)), 'le titre ne défile plus');
});
