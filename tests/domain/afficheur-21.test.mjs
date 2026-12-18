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
const NB = '\u00a0';
const NNB = '\u202f';
const hex = (cp) => cp.toString(16).toUpperCase().padStart(4, '0');

/** Dans la couverture du générateur, ou une lettre dont la lettre de base y est (la police la dessine sans accent). */
const covered = (c) => COUVERTURE.includes(c) || c === NB || c === NNB
  || (/\p{L}/u.test(c) && COUVERTURE.includes(c.normalize('NFD')[0].toUpperCase()));

/**
 * La police servie : ses caractères (table cmap, point de code → glyphe) et la chasse de chaque glyphe (hhea, hmtx), en
 * em. WOFF2 : un en-tête de 48 octets, le répertoire des tables (drapeaux, étiquette, longueurs en UIntBase128), puis
 * les tables à la suite dans un seul flux Brotli ; seules glyf et loca y sont transformées. Sous-tables cmap au format
 * 4 : la police ne dépasse pas U+FFFF. `contours` : le nombre de contours d'un glyphe, lu dans la table glyf transformée
 * (un en-tête de 36 octets, puis un Int16 par glyphe).
 */
function readFont(file) {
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
  const tables = new Map();
  for (let i = 0; i < numTables; i += 1) {
    const flags = buf[p++];
    const tag = flags & 0x3f;
    if (tag === 63) p += 4;
    const version = flags >> 6;
    const length = base128();
    // glyf (10) et loca (11) sont transformées sauf en version 3 ; les autres tables seulement hors de la version 0.
    const transformed = tag === 10 || tag === 11 ? version !== 3 : version !== 0;
    const stored = transformed ? base128() : length;
    tables.set(tag, { offset, length, transformed });
    offset += stored;
  }
  const data = brotliDecompressSync(buf.subarray(p, p + compressedLength));
  const glyf = tables.get(10);
  assert.ok(glyf !== undefined && glyf.transformed, 'table glyf transformée (WOFF2)');
  const contours = (glyph) => data.readInt16BE(glyf.offset + 36 + 2 * glyph);
  // Étiquettes connues de WOFF2 : 0 cmap, 1 head, 2 hhea, 3 hmtx.
  const table = (tag) => {
    const found = tables.get(tag);
    assert.ok(found !== undefined && !found.transformed, `table ${tag} présente et non transformée`);
    return data.subarray(found.offset, found.offset + found.length);
  };
  const unitsPerEm = table(1).readUInt16BE(18);
  const metrics = table(2).readUInt16BE(34);
  const hmtx = table(3);
  const advanceEm = (glyph) => hmtx.readUInt16BE(4 * Math.min(glyph, metrics - 1)) / unitsPerEm;
  const t = table(0);
  const cmap = new Map();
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
        const glyph = (raw + delta) & 0xffff;
        if (glyph !== 0) cmap.set(c, glyph);
      }
    }
  }
  return { cmap, advanceEm, contours };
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
  assert.equal(RL.lcdGlyphs('SALON ❤\ufe0f'), 'SALON  ', 'son sélecteur de variante ne prend pas de case');
  // Les espaces insécables de lcdText restent : la police les dessine.
  assert.equal(RL.lcdGlyphs(`SORTIR${NB}?`), `SORTIR${NB}?`);
  assert.equal(RL.lcdGlyphs(`A${NNB}B`), `A${NNB}B`);
  // Un accent resté séparé de sa lettre (texte décomposé) : la lettre accentuée, jamais une case vide.
  assert.equal(RL.lcdGlyphs('E\u0301TE\u0301'), 'ÉTÉ');
  assert.equal(RL.lcdGlyphs(''), '');
});

test('AFFICHEUR 21: lcdGlyphs ne laisse passer que ce que la police servie dessine, et garde tout ce qu\'elle dessine', () => {
  const drawn = new Set(readFont(FONT).cmap.keys());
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

test('AFFICHEUR 21: lcdWidthEm — 0,78 em par caractère, 0,3 em pour « : », « . », « \' » et « , »', () => {
  assert.equal(RL.lcdWidthEm('0:42:10'), 5 * 0.78 + 2 * 0.3);
  assert.equal(RL.lcdWidthEm(`SORTIR${NB}?`), 8 * 0.78);
  assert.equal(RL.lcdWidthEm('CONNEXION…'), 9 * 0.78 + 3 * 0.3, 'la largeur de ce que la police écrit : « ... »');
  assert.equal(RL.lcdWidthEm('ŒIL'), 4 * 0.78, '« OEIL »');
  assert.equal(RL.lcdWidthEm('RÉAPPUYER SUR TÉLÉPHONE'), 23 * 0.78);
  assert.equal(RL.lcdWidthEm(''), 0);
  // L'apostrophe et la virgule sont étroites : dans une case entière, l'apostrophe se lisait comme une espace (« L 'ÉTÉ »).
  assert.equal(RL.lcdWidthEm("L'ÉTÉ"), 4 * 0.78 + 0.3);
  assert.equal(RL.lcdWidthEm('L’ÉTÉ'), 4 * 0.78 + 0.3, 'l\'apostrophe typographique devient l\'étroite');
  assert.equal(RL.lcdWidthEm('A,B'), 2 * 0.78 + 0.3);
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

// ===== Correction après les captures (spec § 8.1, précisée au commit 3220900) : jamais un caractère coupé =====

test('AFFICHEUR 21: chaque caractère de la police a la chasse que compte lcdWidthEm, « \' » et « , » étroits', () => {
  const { cmap, advanceEm } = readFont(FONT);
  const wrong = [];
  for (const [cp, glyph] of cmap) {
    const c = String.fromCodePoint(cp);
    if (Math.abs(advanceEm(glyph) - RL.lcdWidthEm(c)) > 1e-9) wrong.push(`U+${hex(cp)} « ${c} » : police ${advanceEm(glyph)} em, lcdWidthEm ${RL.lcdWidthEm(c)} em`);
  }
  assert.deepEqual(wrong, []);
  assert.equal(advanceEm(cmap.get(0x27)), 0.3, 'l\'apostrophe');
  assert.equal(advanceEm(cmap.get(0x2c)), 0.3, 'la virgule');
});

test('AFFICHEUR 21: une lettre que la police ne dessine pas devient sa lettre de base (§ 8.1)', () => {
  assert.equal(RL.lcdGlyphs('SØREN'), 'SOREN');
  assert.equal(RL.lcdGlyphs('ȘTEFAN'), 'STEFAN');
  assert.equal(RL.lcdGlyphs('Ștefan Țara'), 'Stefan Tara', 'les minuscules aussi : la police les dessine en capitales');
  assert.equal(RL.lcdGlyphs('ǍẠẼ'), 'AAE');
  assert.equal(RL.lcdGlyphs('ŁÓDŹ'), 'LÓDŹ', 'Ó et Ź, que la police dessine, restent');
  assert.equal(RL.lcdGlyphs('ĐORĐE ĦAMRUN ŦØŁĐĦ'), 'DORDE HAMRUN TOLDH');
  assert.equal(RL.lcdGlyphs('øłđħŧ'), 'oldht');
  assert.equal(RL.lcdGlyphs('ı'), 'ı', 'la police dessine déjà ı (en I) : rien à remplacer');
  // Hors des lettres, rien n'est ramené : « ≠ » n'est pas « = » ; une lettre grecque n'a pas de lettre de base latine.
  assert.equal(RL.lcdGlyphs('≠'), ' ');
  assert.equal(RL.lcdGlyphs('ΩΣ'), '  ');
});

test('AFFICHEUR 21: lcdWidthEm compte un pictogramme de tête à sa vraie largeur, dessin et marge', () => {
  assert.equal(RL.LCD_ICON_EM, 0.72);
  assert.equal(RL.LCD_ICON_GAP_EM, 0.45);
  assert.deepEqual(['play', 'pause', 'stop', 'rewind'].map(RL.lcdIconWidthEm), [0.72, 0.72, 0.72, 1.296]);
  // Le tracé de chaque pictogramme tient dans une boîte haute de 10 : la largeur de la boîte dit celle du dessin.
  for (const [icon, p] of Object.entries(RL.LCD_PICTOGRAMS)) {
    assert.equal(RL.lcdIconWidthEm(icon), Math.round(((0.72 * p.w) / 10) * 1000) / 1000, icon);
  }
  const near = (a, b) => Math.abs(a - b) < 1e-9;
  assert.ok(near(RL.lcdWidthEm('▶ PLAY'), 0.72 + 0.45 + 4 * 0.78), `${RL.lcdWidthEm('▶ PLAY')}`);
  assert.ok(near(RL.lcdWidthEm('◀◀ REMBOBINAGE'), 1.296 + 0.45 + 11 * 0.78), `${RL.lcdWidthEm('◀◀ REMBOBINAGE')}`);
  assert.ok(near(RL.lcdWidthEm('▶'), 0.72 + 0.45));
});

test('AFFICHEUR 21: le nom de la télé, s\'il dépasse sa place, est coupé aux mots entiers (§ 8.1)', () => {
  const glass = JSON.parse(readFileSync(path.join(ROOT, 'public/telecommande/suivi.json'), 'utf8')).afficheur;
  const L = RL.LCD_LAYOUT;
  // Sa place : 40 % de la largeur utile de la vitre (sans les marges de côté), en em des petites lignes (12 cqh), moins
  // 0,05 em pour l'arrondi du rendu (1,4 pixel de l'image à cette taille) ; un écart d'au moins deux cases avec le titre.
  assert.equal(RL.LCD_DEVICE_SHARE, 0.4);
  assert.equal(RL.LCD_DEVICE_GAP_CELLS, 2);
  const room = RL.lcdDeviceEm(glass);
  const usable = ((100 - 2 * L.padSideCqw) / 100) * (glass.l / glass.h) * 100;
  assert.ok(Math.abs(room - ((0.4 * usable) / L.lineCqh - 0.05)) < 1e-9, `${room} em`);
  // Le cas réel : le vidéoprojecteur de Rusmir, 24 cases (18,72 em) ; « TÉLÉVISEUR PIÈCE » (12,48 em) tient dans 12,51.
  const real = lcdText('Téléviseur Pièce à vivre');
  assert.ok(RL.lcdWidthEm(real) > room, 'il ne tient pas entier');
  assert.equal(RL.lcdFitWords(real, room), 'TÉLÉVISEUR PIÈCE');
  // Jamais terminé par un mot d'une seule lettre : « TÉLÉVISEUR PIÈCE À » tiendrait dans 15 em.
  assert.equal(RL.lcdFitWords(real, 15), 'TÉLÉVISEUR PIÈCE');
  assert.equal(RL.lcdFitWords('A B C D E', 3), 'A', 'le premier mot reste, même d\'une seule lettre');
  assert.equal(RL.lcdFitWords('SALON 2 DU HAUT', 6), 'SALON 2', 'un chiffre n\'est pas une lettre');
  assert.equal(RL.lcdFitWords('SALLE B', room), 'SALLE B', 'un nom qui tient reste entier, même fini par une lettre');
  assert.equal(RL.lcdFitWords('SALON', room), 'SALON');
  assert.equal(RL.lcdFitWords('SALON DU HAUT', 5), 'SALON');
  // Sur ce que la police écrit : « Œ » prend deux cases.
  assert.equal(RL.lcdFitWords('ŒIL DE BŒUF', 4), 'ŒIL');
  // Un premier mot trop long seul : coupé à une case entière, autant de cases qu'il en tient.
  const long = 'CHROMECASTDUSALONDELAMAISONDECAMPAGNE';
  assert.equal(RL.lcdFitWords(long, room), long.slice(0, Math.floor(room / 0.78)));
  assert.equal(RL.lcdFitWords('ŒŒŒ', 2), 'Œ');
});

// Captures de la tâche 13e (spec § 8.1, précisée au commit 6203b5e) : sans point, « MERCI ! » se lisait « MERCI ' ».
test('AFFICHEUR 21: le « ! » a son trait et le même point que le « ? »', () => {
  const src = readFileSync(path.join(ROOT, 'tools/afficheur-21/fabrique.py'), 'utf8');
  const dp = src.match(/^DP = \{([^}]*)\}/m)?.[1] ?? '';
  assert.ok(dp.includes("'!': 'i x'"), 'dans DP : le trait du haut jusqu\'au centre, puis le point');
  assert.ok(dp.includes("'?': 'a1 a2 b g2 x TR'"), 'le « ? » ne change pas');
  const glyphs = src.slice(src.indexOf('GLYPHS = {'), src.indexOf('\n}\n', src.indexOf('GLYPHS = {')));
  assert.ok(glyphs.length > 0 && !glyphs.includes("'!':"), 'sorti de GLYPHS');
  // La police servie : le trait, le centre et le point (trois contours) ; le « ? » garde les siens, crochet et point.
  const { cmap, contours, advanceEm } = readFont(FONT);
  assert.equal(contours(cmap.get(0x21)), 3, '« ! » : trait, centre, point');
  assert.equal(contours(cmap.get(0x3f)), 7, '« ? » : a1 a2 b g2 x TR et le point');
  assert.equal(advanceEm(cmap.get(0x21)), 0.78, 'une case entière, comme avant');
});

test('AFFICHEUR 21: le « X » allume ses quatre coins, pour prendre toute la hauteur (décision du 17/12)', () => {
  const src = readFileSync(path.join(ROOT, 'tools/afficheur-21/fabrique.py'), 'utf8');
  assert.ok(src.includes("'X': 'h j m k x TL TR BL BR',"), 'X : les quatre diagonales, le centre et les quatre coins');
});

/** La largeur de ce que montre une ligne (`lcdDrawn`, ou un morceau de `lcdSlice`), comptée ici indépendamment. */
const inkWidth = (line) => (line.icon === null ? 0 : RL.lcdIconWidthEm(line.icon) + 0.45)
  + [...line.text].reduce((w, c) => w + (":.',".includes(c) ? 0.3 : 0.78), 0);

test('AFFICHEUR 21: une ligne qui défile ne montre que des caractères entiers, en avançant d\'un à chaque pas (§ 8.1)', () => {
  const line = RL.lcdDrawn('ABCDEFGHIJ');
  assert.equal(RL.lcdScrollStepCount(line, 8), 0, '7,8 em dans 8 em : elle tient, pas de défilement');
  assert.deepEqual(RL.lcdSlice(line, 0, 8), line);
  assert.equal(RL.lcdScrollStepCount(line, 5), 4, 'six cases dans 5 em : quatre pas jusqu\'à la fin');
  assert.deepEqual(RL.lcdSlice(line, 0, 5), { icon: null, text: 'ABCDEF' });
  assert.deepEqual(RL.lcdSlice(line, 4, 5), { icon: null, text: 'EFGHIJ' });
  // Le pictogramme de tête est le premier pas, à sa largeur (1,17 em avec sa marge).
  const play = RL.lcdDrawn('▶ PLAY AVEC UN TITRE LONG');
  assert.deepEqual(RL.lcdSlice(play, 0, 5), { icon: 'play', text: 'PLAY' });
  assert.deepEqual(RL.lcdSlice(play, 1, 5), { icon: null, text: 'PLAY A' });
  // Avec des caractères étroits (« : », « . », « ' », « , ») aucune grille fixe ne tient : à chaque pas, la ligne montre
  // les caractères entiers qui tiennent à partir du suivant, autant qu'il en tient, et la fin au dernier pas.
  const texts = ["L'ÉTÉ... C'EST FINI, OU PAS.", 'LA VOSTFR NE SE LANCE PAS SUR SALON. LE FILM CONTINUE EN VF.', '◀◀ REMBOBINAGE : 0:00:00', '■ STOP'];
  for (const text of texts) {
    const drawn = RL.lcdDrawn(text);
    const chars = [...drawn.text];
    const head = drawn.icon === null ? 0 : 1;
    for (const room of [2, 3.5, 4.5, 7.2, 10]) {
      const steps = RL.lcdScrollStepCount(drawn, room);
      for (let k = 0; k <= steps; k += 1) {
        const slice = RL.lcdSlice(drawn, k, room);
        const where = `« ${text} », ${room} em, pas ${k}`;
        assert.ok(inkWidth(slice) <= room + 1e-9, `${where} : ${inkWidth(slice)} em, déborde`);
        // Elle commence au k-ième élément (le pictogramme compte pour un) et n'en laisse aucun qui tiendrait encore.
        assert.equal(slice.icon, k === 0 ? drawn.icon : null, where);
        const from = Math.max(0, k - head);
        assert.equal(slice.text, chars.slice(from, from + [...slice.text].length).join(''), where);
        const next = chars[from + [...slice.text].length];
        if (next !== undefined) assert.ok(inkWidth({ icon: slice.icon, text: slice.text + next }) > room, `${where} : « ${next} » tiendrait encore`);
        if (k === steps) assert.equal(next, undefined, `${where} : le dernier pas montre la fin`);
      }
      if (steps > 0) assert.notEqual(chars[Math.max(0, steps - 1 - head) + [...RL.lcdSlice(drawn, steps - 1, room).text].length], undefined, `« ${text} », ${room} em : pas un pas de trop`);
    }
  }
});

test('AFFICHEUR 21: le pas montré à chaque instant — l\'attente, des pas à intervalles égaux, le rythme d\'avant', () => {
  const plan = RL.lcdScroll(400);
  assert.deepEqual(plan, { leadMs: 600, travelMs: 4000, totalMs: 5500 });
  /** Les pas successifs en suivant `nextMs`, jusqu'à `until` ms (un même pas n'est compté qu'une fois). */
  const walk = (mode, steps, until) => {
    const seen = [];
    let t = 0;
    for (let n = 0; n < 200 && t < until; n += 1) {
      const r = RL.lcdScrollAt(plan, steps, t, mode);
      if (seen.at(-1) !== r.step) seen.push(r.step);
      if (!Number.isFinite(r.nextMs)) break;
      assert.ok(r.nextMs > 0, `${mode} à ${t} ms : nextMs ${r.nextMs}`);
      t += r.nextMs;
    }
    return seen;
  };
  // Une fois (un message) : 0 pendant l'attente ; un pas toutes les travelMs / steps ms ; la fin à leadMs + travelMs, et
  // elle reste (comme le glissement d'avant).
  const once = (t) => RL.lcdScrollAt(plan, 8, t, 'once');
  assert.equal(once(599).step, 0);
  assert.equal(once(600 + 499).step, 0);
  assert.equal(once(600 + 501).step, 1);
  assert.equal(once(600 + 3999).step, 7);
  assert.equal(once(600 + 4000).step, 8);
  assert.deepEqual(once(60000), { step: 8, nextMs: Infinity });
  assert.deepEqual(walk('once', 8, 60000), [0, 1, 2, 3, 4, 5, 6, 7, 8]);
  // En boucle (le titre) : un aller en totalMs — 15 % d'attente, le trajet en 70 %, 15 % d'attente —, puis le retour.
  const T = plan.totalMs;
  const hold = 0.15 * T;
  const pace = (0.7 * T) / 8;
  const loop = (t) => RL.lcdScrollAt(plan, 8, t, 'loop');
  assert.equal(loop(hold + pace - 1).step, 0);
  assert.equal(loop(hold + pace + 1).step, 1);
  assert.equal(loop(hold + 8 * pace + 1).step, 8, 'au bout à 85 %');
  assert.equal(loop(T + hold - 1).step, 8, 'le retour commence par attendre');
  assert.equal(loop(T + hold + pace + 1).step, 7);
  assert.equal(loop(2 * T + 1).step, 0, 'puis tout recommence');
  assert.deepEqual(walk('loop', 8, 2 * T), [0, 1, 2, 3, 4, 5, 6, 7, 8, 7, 6, 5, 4, 3, 2, 1, 0]);
  // « Moins de mouvement » (le titre) : il ne bouge pas ; une ligne qui tient non plus.
  assert.deepEqual(RL.lcdScrollAt(plan, 8, 3000, 'still'), { step: 0, nextMs: Infinity });
  assert.deepEqual(RL.lcdScrollAt(plan, 0, 3000, 'loop'), { step: 0, nextMs: Infinity });
});
