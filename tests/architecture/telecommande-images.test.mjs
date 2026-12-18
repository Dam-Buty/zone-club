// La télécommande rétro du Cast : ce que la fabrique Blender livre au site (tâche 8 du plan du 15/12/2026).
// Spec : docs/superpowers/specs/2026-12-15-telecommande-retro-design.md, § 8 bis et § 9.
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { existsSync, readFileSync } from 'node:fs';

const ROOT = process.cwd();
const SUIVI = path.join(ROOT, 'public/telecommande/suivi.json');
const lis = () => JSON.parse(readFileSync(SUIVI, 'utf8'));

const TOUCHES = ['tv', 'telephone', 'retour', 'vf', 'vo', 'mute', 'st-fr', 'st-en', 'taille-st', 'rew', 'back', 'ff',
  'stop', 'play', 'vol-plus', 'vol-moins', 'light'];
const VOYANTS = ['tv', 'telephone', 'vf', 'vo', 'mute', 'st-fr', 'st-en'];
const COUCHES = ['ambiance', 'haut-gauche', 'haut-droite', 'face'];
const VARIANTES = ['telephone', 'ordinateur', 'tablette'];
const ETATS = ['releve', 'enfonce'];

// Largeur et hauteur d'un WebP d'après son en-tête (formes étendue, sans perte, avec perte).
function tailleWebp(buf) {
  const forme = buf.toString('latin1', 12, 16);
  if (forme === 'VP8X') return [1 + buf.readUIntLE(24, 3), 1 + buf.readUIntLE(27, 3)];
  if (forme === 'VP8L') { const b = buf.readUInt32LE(21); return [1 + (b & 0x3fff), 1 + ((b >> 14) & 0x3fff)]; }
  return [buf.readUInt16LE(26) & 0x3fff, buf.readUInt16LE(28) & 0x3fff];
}

// Toutes les images nommées par le suivi, avec la taille attendue : l'image entière, ou le rectangle de TÉLÉPHONE.
function images(s) {
  const toutes = [], entiere = s.taille, tel = [s.varianteTelephone.l, s.varianteTelephone.h];
  for (const c of COUCHES) for (const e of ETATS) toutes.push([`jour.${c}.${e}`, s.images.jour[c][e], entiere]);
  for (const m of ['fixe', 'nuit']) for (const e of ETATS) toutes.push([`${m}.${e}`, s.images[m][e], entiere]);
  // La nuit a ses quatre couches, éclairées faiblement par la télé (§ 8 bis, décision du 15/12 au soir).
  for (const c of COUCHES) for (const e of ETATS) toutes.push([`nuitCouches.${c}.${e}`, s.images.nuitCouches[c][e], entiere]);
  for (const v of VARIANTES) for (const c of [...COUCHES, 'nuit', 'fixe']) for (const e of ETATS) {
    toutes.push([`telephone.${v}.${c}.${e}`, s.images.telephone[v][c][e], tel]);
  }
  for (const v of VARIANTES) for (const c of COUCHES) for (const e of ETATS) {
    toutes.push([`telephone.${v}.nuitCouches.${c}.${e}`, s.images.telephone[v].nuitCouches[c][e], tel]);
  }
  return toutes;
}

const dans = (r, [L, H]) => r.x >= 0 && r.y >= 0 && r.l > 0 && r.h > 0 && r.x + r.l <= L && r.y + r.h <= H;

test('TÉLÉCOMMANDE: le fichier de suivi existe, en version 1, sur une image de 1 080 px de large', () => {
  assert.ok(existsSync(SUIVI), 'public/telecommande/suivi.json');
  const s = lis();
  assert.equal(s.version, 1);
  assert.equal(s.taille[0], 1080);
  assert.ok(s.taille[1] > 1080, 'une télécommande en hauteur');
  assert.deepEqual(s.couches, COUCHES);
});

test('TÉLÉCOMMANDE: les 17 touches et les 7 voyants sont placés, dans l\'image', () => {
  const s = lis();
  assert.deepEqual(Object.keys(s.touches).sort(), [...TOUCHES].sort());
  assert.deepEqual(Object.keys(s.voyants).sort(), [...VOYANTS].sort());
  for (const [nom, t] of Object.entries(s.touches)) {
    assert.ok(dans(t, s.taille), `touche ${nom} dans l'image`);
    assert.ok(dans(t.repeint, s.taille), `zone repeinte de ${nom} dans l'image`);
    assert.ok(t.repeint.x <= t.x && t.repeint.y <= t.y && t.repeint.x + t.repeint.l >= t.x + t.l
      && t.repeint.y + t.repeint.h >= t.y + t.h, `la zone repeinte de ${nom} couvre toute la touche`);
    assert.ok(t.dyEnfonce > 0, `${nom} descend à l'image quand elle s'enfonce`);
  }
  for (const [nom, v] of Object.entries(s.voyants)) {
    const t = s.touches[nom];
    assert.ok(v.r > 0 && v.x > t.x && v.x < t.x + t.l && v.y > t.y && v.y < t.y + t.h, `voyant ${nom} sur sa touche`);
  }
  assert.ok(dans(s.afficheur, s.taille), 'afficheur dans l\'image');
  assert.ok(dans(s.varianteTelephone, s.taille), 'rectangle des variantes de TÉLÉPHONE dans l\'image');
});

// L'image « enfoncée » a TOUTES les touches enfoncées : repeindre une touche ne doit jamais toucher une autre touche.
test('TÉLÉCOMMANDE: la zone repeinte d\'une touche n\'empiète sur aucune autre touche', () => {
  const { touches } = lis();
  const croise = (a, b) => a.x < b.x + b.l && b.x < a.x + a.l && a.y < b.y + b.h && b.y < a.y + a.h;
  for (const [nom, t] of Object.entries(touches)) {
    for (const [autre, u] of Object.entries(touches)) {
      if (autre !== nom) assert.ok(!croise(t.repeint, u), `la zone de ${nom} touche ${autre}`);
    }
  }
});

test('TÉLÉCOMMANDE: la zone utile va de la diode au bas du magnétoscope, la diode dedans (§ 9.1)', () => {
  const s = lis(), z = s.zoneUtile;
  assert.ok(z.haut >= 0 && z.haut < z.bas && z.bas <= s.taille[1]);
  assert.ok(s.diode.r > 0 && s.diode.y - s.diode.r >= z.haut && s.diode.y + s.diode.r <= z.bas, 'diode dans la zone utile');
  for (const nom of TOUCHES) assert.ok(s.touches[nom].y + s.touches[nom].h <= z.bas, `${nom} dans la zone utile`);
});

test('TÉLÉCOMMANDE: chaque image nommée existe, en WebP, à la bonne taille', () => {
  const s = lis();
  // Les clés mêmes du suivi : ni série manquante, ni image en trop que la page ignorerait.
  assert.deepEqual(Object.keys(s.images).sort(), ['fixe', 'jour', 'nuit', 'nuitCouches', 'telephone']);
  assert.deepEqual(Object.keys(s.images.jour).sort(), [...COUCHES].sort());
  assert.deepEqual(Object.keys(s.images.nuitCouches).sort(), [...COUCHES].sort());
  assert.deepEqual(Object.keys(s.images.telephone).sort(), [...VARIANTES].sort());
  for (const v of VARIANTES) {
    assert.deepEqual(Object.keys(s.images.telephone[v]).sort(), [...COUCHES, 'nuit', 'fixe', 'nuitCouches'].sort());
    assert.deepEqual(Object.keys(s.images.telephone[v].nuitCouches).sort(), [...COUCHES].sort());
  }
  const liste = images(s);
  for (const [nom, src, [L, H]] of liste) {
    assert.match(src, /^\/telecommande\/[a-z0-9-]+\.webp$/, nom);
    const fichier = path.join(ROOT, 'public', src);
    assert.ok(existsSync(fichier), `${nom} : ${src}`);
    const buf = readFileSync(fichier);
    assert.equal(buf.toString('latin1', 8, 12), 'WEBP', `${nom} est un WebP`);
    assert.deepEqual(tailleWebp(buf), [L, H], `${nom} : ${src}`);
  }
});

// L'image fixe (repli sans WebGL, tâche 10) est le mélange des couches à la pose de repos : la page (tâche 12,
// lightWeights(REST_POSE)) doit retrouver ces poids-là.
test('TÉLÉCOMMANDE: la pose fixe est à 40°, ses poids couvrent les quatre couches, ambiance pleine', () => {
  const { poseFixe } = lis();
  assert.deepEqual([poseFixe.beta, poseFixe.gamma], [40, 0]);
  assert.deepEqual(Object.keys(poseFixe.poids).sort(), [...COUCHES].sort());
  assert.equal(poseFixe.poids.ambiance, 1);
  // Le modèle de tools/telecommande/sorties.py (poids()) : rasantes cos² beta, face sin² beta, pas de penché à 0°.
  const b = (40 * Math.PI) / 180;
  assert.ok(Math.abs(poseFixe.poids['haut-gauche'] - Math.cos(b) ** 2) < 1e-3, 'haut-gauche = cos² 40°');
  assert.ok(Math.abs(poseFixe.poids['haut-droite'] - Math.cos(b) ** 2) < 1e-3, 'haut-droite = cos² 40°');
  assert.ok(Math.abs(poseFixe.poids.face - Math.sin(b) ** 2) < 1e-3, 'face = sin² 40°');
});
