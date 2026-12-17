import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { existsSync, readFileSync } from 'node:fs';
import { brotliDecompressSync } from 'node:zlib';
import { lcdText, lcdLines, confirmLcd } from '../../src/components/player/remote/remote-logic.ts';
// Import par espace de noms (RL) : une fonction absente fait échouer son test, pas le chargement du fichier.
import * as RL from '../../src/components/player/remote/remote-logic.ts';
import { castScanLabel, castSubtitleSizeLcd } from '../../src/cast/cast-labels.ts';
import { versionLcd } from '../../src/cast/remote-keys.ts';
import { VF, VO, VOSTFR, parseVersionChoice } from '../../src/utils/version-choice.ts';

// « Afficheur 21 », la police à 21 segments de l'afficheur de la télécommande (décision de Rusmir du 17/12, spec
// 2026-12-15-telecommande-retro-design.md, § 8.1) : ce que la page laisse passer jusqu'à elle (lcdGlyphs), la largeur
// d'un texte (lcdWidthEm), les pictogrammes de tête (lcdDrawn), et la police servie elle-même.

const ROOT = process.cwd();
const COUVERTURE = readFileSync(path.join(ROOT, 'tools/afficheur-21/couverture.txt'), 'utf8').replace(/\n$/, '');
const FONT = path.join(ROOT, 'public/fonts/afficheur-21.woff2');
const NB = ' ';
const NNB = ' ';
const hex = (cp) => cp.toString(16).toUpperCase().padStart(4, '0');

/** Dans la couverture du générateur, ou une lettre dont la lettre de base y est (la police la dessine sans accent). */
const covered = (c) => COUVERTURE.includes(c) || c === NB || c === NNB
  || (/\p{L}/u.test(c) && COUVERTURE.includes(c.normalize('NFD')[0].toUpperCase()));

/**
 * Les points de code que la police servie dessine, lus dans sa table cmap. WOFF2 : un en-tête de 48 octets, le
 * répertoire des tables (drapeaux, étiquette, longueurs en UIntBase128), puis les tables à la suite dans un seul flux
 * Brotli ; cmap n'est jamais transformée. Sous-tables au format 4 : la police ne dépasse pas U+FFFF.
 */
function fontCodePoints(file) {
  const buf = readFileSync(file);
  assert.equal(buf.subarray(0, 4).toString('latin1'), 'wOF2', 'un vrai WOFF2');
  const numTables = buf.readUInt16BE(12);
  const compressedLength = buf.readUInt32BE(20);
  let p = 48;
  const base128 = () => {
    let v = 0;
    for (let i = 0; i < 5; i += 1) {
      const b = buf[p++];
      v = v * 128 + (b & 0x7f);
      if ((b & 0x80) === 0) return v;
    }
    throw new Error('UIntBase128 trop long');
  };
  let offset = 0;
  let cmap = null;
  for (let i = 0; i < numTables; i += 1) {
    const flags = buf[p++];
    const tag = flags & 0x3f;
    if (tag === 63) p += 4;
    const version = flags >> 6;
    const length = base128();
    // glyf (10) et loca (11) sont transformées sauf en version 3 ; les autres tables seulement hors de la version 0.
    const transformed = tag === 10 || tag === 11 ? version !== 3 : version !== 0;
    const stored = transformed ? base128() : length;
    if (tag === 0) cmap = { offset, length };
    offset += stored;
  }
  assert.ok(cmap !== null, 'une table cmap');
  const t = brotliDecompressSync(buf.subarray(p, p + compressedLength)).subarray(cmap.offset, cmap.offset + cmap.length);
  const points = new Set();
  for (let i = 0; i < t.readUInt16BE(2); i += 1) {
    const sub = t.readUInt32BE(4 + i * 8 + 4);
    assert.equal(t.readUInt16BE(sub), 4, 'sous-table cmap au format 4');
    const segX2 = t.readUInt16BE(sub + 6);
    const ends = sub + 14;
    const starts = ends + segX2 + 2;
    const deltas = starts + segX2;
    const ranges = deltas + segX2;
    for (let s = 0; s < segX2; s += 2) {
      const start = t.readUInt16BE(starts + s);
      const end = t.readUInt16BE(ends + s);
      const delta = t.readInt16BE(deltas + s);
      const range = t.readUInt16BE(ranges + s);
      for (let c = start; c <= end && c !== 0xffff; c += 1) {
        const raw = range === 0 ? c : t.readUInt16BE(ranges + s + range + 2 * (c - start));
        if (range !== 0 && raw === 0) continue;
        if (((raw + delta) & 0xffff) !== 0) points.add(c);
      }
    }
  }
  return points;
}

test('AFFICHEUR 21: le fichier de police est servi par le site, et la page connaît sa couverture', () => {
  assert.ok(existsSync(FONT), 'public/fonts/afficheur-21.woff2 (python3 tools/afficheur-21/fabrique.py public/fonts/afficheur-21.woff2)');
  assert.equal(readFileSync(FONT).subarray(0, 4).toString('latin1'), 'wOF2', 'un vrai WOFF2');
  // La table de la page est celle que le générateur écrit avec la police.
  assert.equal(RL.LCD_COVERAGE, COUVERTURE);
});

test('AFFICHEUR 21: les mesures de la police (§ 8.1)', () => {
  assert.equal(RL.LCD_CELL_EM, 0.78);
  assert.equal(RL.LCD_NARROW_EM, 0.3);
  assert.equal(RL.LCD_BIG_SCALE, 0.7);
  assert.equal('LCD_ADVANCE_EM' in RL, false, 'la chasse de Courier Prime a disparu');
});

test('AFFICHEUR 21: lcdGlyphs garde ce que la police dessine, remplace le reste (§ 8.1)', () => {
  // La police dessine les lettres accentuées elle-même, sans accent : rien à retirer.
  assert.equal(RL.lcdGlyphs('AMÉLIE'), 'AMÉLIE');
  assert.equal(RL.lcdGlyphs('ÇA · À BOUT DE SOUFFLE'), 'ÇA · À BOUT DE SOUFFLE');
  assert.equal(RL.lcdGlyphs('ŒUVRE'), 'OEUVRE');
  assert.equal(RL.lcdGlyphs('ÆON FLUX'), 'AEON FLUX');
  assert.equal(RL.lcdGlyphs('STRAßE'), 'STRASSE');
  assert.equal(RL.lcdGlyphs('TOM & JERRY'), 'TOM + JERRY');
  assert.equal(RL.lcdGlyphs('L’ÉTÉ…'), "L'ÉTÉ...");
  // Les apostrophes et guillemets de la liste → ' ; « ‛ », qui n'y est pas, → une espace comme tout autre caractère.
  assert.equal(RL.lcdGlyphs('‘A’ ‚B‛ “C” „D" ʼE'), "'A' 'B  'C' 'D' 'E");
  assert.equal(RL.lcdGlyphs('A – B — C'), 'A - B - C');
  assert.equal(RL.lcdGlyphs('#1'), ' 1');
  assert.equal(RL.lcdGlyphs('🎬'), ' ', 'un émoji : une espace');
  assert.equal(RL.lcdGlyphs('SALON ❤️'), 'SALON  ', 'son sélecteur de variante ne prend pas de case');
  // Les espaces insécables de lcdText restent : la police les dessine.
  assert.equal(RL.lcdGlyphs(`SORTIR${NB}?`), `SORTIR${NB}?`);
  assert.equal(RL.lcdGlyphs(`A${NNB}B`), `A${NNB}B`);
  // Un accent resté séparé de sa lettre (texte décomposé) : la lettre accentuée, jamais une case vide.
  assert.equal(RL.lcdGlyphs('ÉTÉ'), 'ÉTÉ');
  assert.equal(RL.lcdGlyphs(''), '');
});

test('AFFICHEUR 21: lcdGlyphs ne laisse passer que ce que la police servie dessine, et garde tout ce qu\'elle dessine', () => {
  const drawn = fontCodePoints(FONT);
  assert.ok(drawn.size > 100, `${drawn.size} caractères dans la police`);
  const leaks = [];
  for (let cp = 0; cp <= 0xffff; cp += 1) {
    if (cp >= 0xd800 && cp <= 0xdfff) continue;
    for (const out of RL.lcdGlyphs(String.fromCodePoint(cp))) {
      if (!drawn.has(out.codePointAt(0))) leaks.push(`U+${hex(cp)} → U+${hex(out.codePointAt(0))}`);
    }
  }
  assert.deepEqual(leaks.slice(0, 20), [], `${leaks.length} caractères atteindraient une autre police`);
  const replaced = [...drawn].filter((cp) => RL.lcdGlyphs(String.fromCodePoint(cp)) !== String.fromCodePoint(cp));
  assert.deepEqual(replaced.map((cp) => `U+${hex(cp)}`), [], 'un caractère que la police dessine n\'est jamais remplacé');
});

// Tous les textes de l'afficheur écrits dans la spec et le plan (§ 7, § 8, § 8 ter), {TÉLÉ} remplacé par une vraie télé.
const LCD_TEXTS = [
  'DÉJÀ SUR LA TV', 'PAS DE VF POUR CE FILM', 'PAS DE VO POUR CE FILM', 'PAS DE ST FR POUR CE FILM',
  'PAS DE ST EN POUR CE FILM', 'MUTE', 'VOL 60', 'VOL 100', 'ST NORMAL', 'ST GRAND', 'ST TRÈS GRAND',
  'CHARGEMENT DE LA VF…', 'CHARGEMENT DE LA VO…', 'ST INDISPONIBLES SUR LA TV',
  'SORTIR ?', 'RÉAPPUYER SUR RETOUR', 'SUR LE TÉLÉPHONE ?', 'RÉAPPUYER SUR TÉLÉPHONE', "SUR L'ORDINATEUR ?",
  'RÉAPPUYER SUR ORDINATEUR', 'SUR LA TABLETTE ?', 'RÉAPPUYER SUR TABLETTE', 'SORTIR SANS LE CRÉDIT ?',
  'FIN DU FILM', 'REMBOBINER ? +1 CRÉDIT', 'APPUYER SUR REW', '+1 CRÉDIT À 0:00:00', 'MERCI ! +1 CRÉDIT',
  'SORTIR : APPUYER SUR RETOUR', 'REMBOBINAGE RATÉ', 'RÉESSAYER : APPUYER SUR REW', 'CHOIX DE LA TÉLÉ…',
  'DANS LA FENÊTRE GOOGLE CAST', 'CONNEXION…', 'CHARGEMENT…', 'ANNULER : APPUYER SUR STOP', 'LIAISON PERDUE',
  'RÉESSAYER : APPUYER SUR PLAY', 'TÉLÉPHONE : REGARDER ICI · RETOUR : SORTIR', 'APPEL DE SALON…',
  'APPEL DE TÉLÉVISEUR PIÈCE À VIVRE…', 'CONNEXION IMPOSSIBLE', 'LE FILM NE DÉMARRE PAS', 'LECTURE IMPOSSIBLE',
  'DIFFUSION ARRÊTÉE', 'REPRENDRE : APPUYER SUR PLAY', 'LA VOSTFR NE SE LANCE PAS SUR SALON. LE FILM CONTINUE EN VF.',
  'SALON', 'TV', 'ZONE CLUB', 'VF', 'VO', 'VOSTFR', 'VF · ST FR', 'VF · ST EN', 'VO · ST EN', 'FF x2', 'REW x4',
  '0:42:10', '/1:54:00', '10:01:01',
];
// Les pictogrammes de tête : dessinés par la page (lcdDrawn), la suite par la police.
const PICTOGRAM_TEXTS = [['▶ PLAY', 'play'], ['❚❚ PAUSE', 'pause'], ['■ STOP', 'stop'], ['◀◀ REMBOBINAGE', 'rewind']];
// Des titres et des noms de télé comme en donnent TMDB et les Chromecast (minuscules : lcdText les met en capitales).
const NAMES = [
  'Le Fabuleux Destin d’Amélie Poulain', 'Œdipe roi', 'Léon', 'À bout de souffle', 'Ça', 'Les Quatre Cents Coups',
  'Nausicaä de la vallée du vent', 'La Cité des enfants perdus', 'WALL·E', 'Se7en', 'M*A*S*H', "L'Âge de glace", 'Été 85',
  'Æon Flux', 'Die Hard : Piège de cristal', 'Tom & Jerry', 'Le Seigneur des anneaux – La Communauté de l’anneau',
  'Mamma Mia ! Here We Go Again', 'Kill Bill : Volume 1', '8½', 'Blade Runner 2049', '¿Quién es?', 'Søren', 'Ștefan',
  'Straße', 'Le Garçon et le Héron', 'Téléviseur Pièce à vivre', 'Chromecast-Ultra-4f2a', 'Salon 📺', 'Cuisine (#2)',
];

test('AFFICHEUR 21: tous les textes de l\'afficheur, passés par lcdGlyphs, sont dans la couverture', () => {
  const generated = [
    ...['telephone', 'ordinateur', 'tablette'].flatMap((here) => ['retour', 'telephone'].map((key) => confirmLcd(key, here)))
      .flatMap((a) => [a.question, a.press]),
    ...[VF, VO, VOSTFR, parseVersionChoice('vf', 'fr'), parseVersionChoice('vf', 'en'), parseVersionChoice('vo', 'en')].map(versionLcd),
    ...[2, 4, 8, 16].flatMap((speed) => [1, -1].map((direction) => castScanLabel({ direction, speed }))),
    ...['normal', 'grand', 'tres-grand'].map(castSubtitleSizeLcd),
    RL.REMOTE_SUBTITLES_REFUSED_LCD,
    RL.swapLcd({ fallback: null, labels: { asked: 'VOSTFR', kept: 'VF' } }),
    RL.remoteNoticeLcd({ code: 'version_failed', filmId: 7, deviceName: 'Téléviseur Pièce à vivre', detail: { failed: 'VOSTFR', kept: 'VF' } }, 7),
  ];
  const base = {
    deviceName: 'Téléviseur Pièce à vivre', title: 'Le Garçon et le Héron', position: 2530, duration: 6840,
    paused: false, halted: false, scan: null, version: VOSTFR, volume: 0.4, muted: false, message: null,
  };
  const lines = [base, { ...base, paused: true }, { ...base, halted: true }, { ...base, message: 'Pas de VF pour ce film' }]
    .flatMap((i) => { const l = lcdLines(i); return [...l.top, l.time, l.total, ...l.bottom]; });
  const all = [...LCD_TEXTS, ...PICTOGRAM_TEXTS.map(([t]) => t), ...NAMES, ...generated, ...lines];
  for (const text of [...all, ...all.map(lcdText)]) {
    for (const c of RL.lcdDrawn(text).text) assert.ok(covered(c), `« ${text} » : U+${hex(c.codePointAt(0))} « ${c} » hors de la couverture`);
  }
  // Nos propres textes passent entiers : seuls les points de suspension s'écrivent en trois points.
  for (const text of [...LCD_TEXTS, ...generated, ...lines.filter((l) => RL.lcdDrawn(l).icon === null)]) {
    assert.equal(RL.lcdGlyphs(text), text.replaceAll('…', '...'), `« ${text} » perdrait un caractère`);
  }
});

test('AFFICHEUR 21: lcdWidthEm — 0,78 em par caractère, 0,3 em pour « : » et « . »', () => {
  assert.equal(RL.lcdWidthEm('0:42:10'), 5 * 0.78 + 2 * 0.3);
  assert.equal(RL.lcdWidthEm(`SORTIR${NB}?`), 8 * 0.78);
  assert.equal(RL.lcdWidthEm('CONNEXION…'), 9 * 0.78 + 3 * 0.3, 'la largeur de ce que la police écrit : « ... »');
  assert.equal(RL.lcdWidthEm('ŒIL'), 4 * 0.78, '« OEIL »');
  assert.equal(RL.lcdWidthEm('RÉAPPUYER SUR TÉLÉPHONE'), 23 * 0.78);
  assert.equal(RL.lcdWidthEm(''), 0);
});

test('AFFICHEUR 21: ▶, ❚❚, ■ et ◀◀ en tête de ligne sont des pictogrammes, jamais confiés à une police', () => {
  for (const [text, icon] of PICTOGRAM_TEXTS) {
    assert.deepEqual(RL.lcdDrawn(text), { icon, text: text.slice(text.indexOf(' ') + 1) }, text);
  }
  assert.deepEqual(RL.lcdDrawn('▶'), { icon: 'play', text: '' });
  // Sans pictogramme de tête : la ligne passe entière par lcdGlyphs, et un signe ailleurs n'est qu'une espace.
  assert.deepEqual(RL.lcdDrawn('FF x2'), { icon: null, text: 'FF x2' });
  assert.deepEqual(RL.lcdDrawn('PLAY ▶'), { icon: null, text: 'PLAY  ' });
  assert.deepEqual(RL.lcdDrawn('▶PLAY'), { icon: null, text: ' PLAY' });
  assert.deepEqual(RL.lcdDrawn('■ L’ÉTÉ…'), { icon: 'stop', text: "L'ÉTÉ..." });
});
