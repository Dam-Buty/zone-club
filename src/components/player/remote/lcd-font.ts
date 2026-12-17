// La police de l'afficheur, « Afficheur 21 » (§ 8.1), et la mise en page de ses textes : ce qu'elle dessine, la largeur
// de chaque caractère, le nom de la télé coupé aux mots entiers, le défilement d'un caractère entier à la fois, et la
// vitre telle que RetroRemote.module.css la met en page. Logique pure, sans import : Node la charge telle quelle
// (tests/domain/remote-logic.test.mjs, tests/domain/retro-remote.test.mjs). remote-logic.ts la ré-exporte : ses appelants
// n'ont pas bougé. Spec : docs/superpowers/specs/2026-12-15-telecommande-retro-design.md (§ 8.1, § 8.2).

/**
 * La vitre de l'afficheur telle que RetroRemote.module.css la met en page, en unités de son conteneur (cqh : centièmes
 * de sa hauteur, cqw : de sa largeur) : la taille du compteur, celle des lignes ordinaires, et les marges de `.lcdFace`.
 * Un test vérifie que la feuille dit la même chose.
 */
export const LCD_LAYOUT = { timeCqh: 42, lineCqh: 12, padTopCqh: 7, padBottomCqh: 6, padSideCqw: 3.6 } as const;

// ===== La police de l'afficheur : « Afficheur 21 », à 21 segments (§ 8.1, décision de Rusmir du 17/12) =====

/**
 * Les caractères que dessine « Afficheur 21 » : tools/afficheur-21/couverture.txt, que le générateur écrit avec la police
 * (un test vérifie qu'ils sont les mêmes). La police dessine en plus, sans accent et en capitale, les minuscules et les
 * lettres de U+00C0 à U+017F dont la lettre de base est ici, l'espace insécable et l'espace fine insécable.
 */
export const LCD_COVERAGE = " !'()*+,-./0123456789:<=>?ABCDEFGHIJKLMNOPQRSTUVWXYZ_«·»×";
/** Chasse d'un caractère, espace comprise, en em : la cellule (660) et ses deux approches (60), en 1/1000 em. */
export const LCD_CELL_EM = 0.78;
/** Chasse de « : », « . », « ' » et « , », étroits (une apostrophe dans une case entière se lisait comme une espace). */
export const LCD_NARROW_EM = 0.3;
const LCD_NARROW = new Set([':', '.', "'", ',']);
/**
 * Le dessin d'« Afficheur 21 » est haut de 1 em (les capitales de la police d'avant, environ 0,6 em) : les plafonds des
 * écrans en grand (§ 7, § 8 ter) sont multipliés par ce facteur.
 */
export const LCD_BIG_SCALE = 0.7;

const LCD_COVERED = new Set(LCD_COVERAGE);
const NBSP = '\u00a0';
const NNBSP = '\u202f';
/**
 * Ce que la police ne dessine pas mais qui a un équivalent qu'elle dessine (§ 8.1), dont les lettres sans décomposition
 * en lettre de base et accent (Ø, Ł, Đ, Ħ, Ŧ et leurs minuscules). ı n'y est pas : la police le dessine déjà, en I.
 */
const LCD_SUBSTITUTES: Readonly<Record<string, string>> = {
  Œ: 'OE', œ: 'oe', Æ: 'AE', æ: 'ae', ß: 'SS',
  Ø: 'O', ø: 'o', Ł: 'L', ł: 'l', Đ: 'D', đ: 'd', Ħ: 'H', ħ: 'h', Ŧ: 'T', ŧ: 't',
  '’': "'", '‘': "'", '‚': "'", 'ʼ': "'", '“': "'", '”': "'", '„': "'", '"': "'",
  '&': '+', '…': '...', '–': '-', '—': '-',
};

/** La police dessine `c` : la table de caractères que tools/afficheur-21/fabrique.py écrit, règle pour règle. */
function lcdDraws(c: string): boolean {
  if (LCD_COVERED.has(c) || c === NBSP || c === NNBSP) return true;
  const cp = c.codePointAt(0) ?? 0;
  if (!((cp >= 0x61 && cp <= 0x7a) || (cp >= 0xc0 && cp <= 0x17f))) return false;
  return LCD_COVERED.has(c.normalize('NFD')[0].toUpperCase());
}

/** Une lettre que la police ne dessine pas, ramenée à sa lettre de base quand la police dessine celle-ci (Ș → S, Ǎ → A). */
function lcdBaseLetter(c: string): string | null {
  if (!/\p{L}/u.test(c)) return null;
  const base = c.normalize('NFD')[0];
  return base !== c && /\p{L}/u.test(base) && lcdDraws(base) ? base : null;
}

/**
 * Ce que l'afficheur écrit d'un texte : seulement ce que la police dessine (§ 8.1), pour qu'aucun caractère ne s'affiche
 * jamais dans une autre police. Rien de ce qu'elle dessine n'est remplacé : les lettres accentuées restent telles quelles
 * (elle les dessine sans accent). Œ → OE, Æ → AE, ß → SS, Ø → O, Ł → L, Đ → D, Ħ → H, Ŧ → T, apostrophes et guillemets
 * typographiques → ', & → +, … → ..., – et — → - ; une autre lettre que la police ne dessine pas → sa lettre de base
 * (Ș → S, Ǎ → A) ; tout autre caractère → une espace. Un accent resté séparé de sa lettre se recompose avec elle, ou
 * disparaît (comme le sélecteur de variante d'un émoji) : il n'occupe jamais de case. Le texte lu par les lecteurs
 * d'écran ne passe pas par ici.
 */
export function lcdGlyphs(s: string): string {
  let out = '';
  for (const c of s.normalize('NFC')) {
    if (lcdDraws(c)) out += c;
    else if (!/\p{M}/u.test(c)) out += LCD_SUBSTITUTES[c] ?? lcdBaseLetter(c) ?? ' ';
  }
  return out;
}

/** Les pictogrammes fixes de l'afficheur : ▶, ❚❚, ■ et ◀◀, dessinés par la page, jamais par une police (§ 8.1). */
export type LcdPictogram = 'play' | 'pause' | 'stop' | 'rewind';
const LCD_PICTOGRAM_MARKS: readonly (readonly [string, LcdPictogram])[] = [['▶', 'play'], ['❚❚', 'pause'], ['■', 'stop'], ['◀◀', 'rewind']];
/** Hauteur d'un pictogramme, en em, et sa marge à droite : la place de l'espace qui le suivait dans le texte. */
export const LCD_ICON_EM = 0.72;
export const LCD_ICON_GAP_EM = 0.45;
/**
 * Le dessin des pictogrammes, en SVG, dans une boîte haute de 10 (`w` : sa largeur) : ▶, ❚❚ et ■ repris de la maquette
 * validée, ◀◀ dans le même esprit (deux triangles pointés à gauche, bout à bout).
 */
export const LCD_PICTOGRAMS: Readonly<Record<LcdPictogram, { w: number; d: string }>> = {
  play: { w: 10, d: 'M1 0L9.5 5L1 10Z' },
  pause: { w: 10, d: 'M1 0H4V10H1ZM6 0H9V10H6Z' },
  stop: { w: 10, d: 'M0.5 0.5H9.5V9.5H0.5Z' },
  rewind: { w: 18, d: 'M9 0L0.5 5L9 10ZM17.5 0L9 5L17.5 10Z' },
};

/** La largeur d'un pictogramme dessiné, en em, sans sa marge (au millième : 0,72 ; ◀◀ 1,296). */
export function lcdIconWidthEm(icon: LcdPictogram): number {
  return Math.round(((LCD_ICON_EM * LCD_PICTOGRAMS[icon].w) / 10) * 1000) / 1000;
}

/** Ce que l'afficheur dessine d'une ligne : son pictogramme de tête, puis ce que la police écrit. */
export type LcdInk = { icon: LcdPictogram | null; text: string };

/**
 * Une ligne de l'afficheur telle que la page la dessine : son pictogramme de tête (▶, ❚❚, ■ ou ◀◀ suivi d'une espace,
 * qui devient la marge du pictogramme), puis le reste passé par `lcdGlyphs`. Ailleurs dans la ligne, ces signes sont des
 * caractères comme les autres : une espace.
 */
export function lcdDrawn(s: string): LcdInk {
  for (const [mark, icon] of LCD_PICTOGRAM_MARKS) {
    if (s === mark || s.startsWith(`${mark} `)) return { icon, text: lcdGlyphs(s.slice(mark.length + 1)) };
  }
  return { icon: null, text: lcdGlyphs(s) };
}

/**
 * La largeur de ce que l'afficheur dessine d'un texte (`lcdDrawn`), en em : le pictogramme de tête et sa marge, puis
 * LCD_CELL_EM par caractère, LCD_NARROW_EM pour « : », « . », « ' » et « , ».
 */
export function lcdWidthEm(s: string): number {
  const drawn = lcdDrawn(s);
  let cells = 0;
  let narrow = 0;
  for (const c of drawn.text) {
    if (LCD_NARROW.has(c)) narrow += 1;
    else cells += 1;
  }
  const head = drawn.icon === null ? 0 : lcdIconWidthEm(drawn.icon) + LCD_ICON_GAP_EM;
  return cells * LCD_CELL_EM + narrow * LCD_NARROW_EM + head;
}

// ===== Jamais un caractère coupé (§ 8.1, précisé après les captures de la tâche 13e0) =====

/** Écart toléré dans les sommes de largeurs (em). */
const LCD_EPS = 1e-9;
/** Part de la largeur utile qu'une ligne de la question remplit au plus : une marge pour l'arrondi du rendu. */
export const LCD_FILL = 0.97;
/**
 * La place du nom de la télé sur la ligne 1 : `.lcdDevice` (max-width) en prend cette part (décision du 17/12 : 55 %
 * laissait « TÉLÉVISEUR PIÈCE À » se lire d'une traite avec le titre). Un test vérifie la feuille.
 */
export const LCD_DEVICE_SHARE = 0.4;
/** Entre le nom de la télé et le titre, au moins ce nombre de cases (l'écart de `.lcdTop`, posé par RetroRemote.tsx). */
export const LCD_DEVICE_GAP_CELLS = 2;
/**
 * Marge d'arrondi du nom de la télé, en em : 1,4 pixel de l'image à la taille des petites lignes (27,72 px). Une marge
 * fixe et non une part : l'arrondi du rendu ne grandit pas avec la place (avec 3 %, « TÉLÉVISEUR PIÈCE » ne tenait plus).
 */
const LCD_DEVICE_EDGE_EM = 0.05;

/** La largeur utile de la vitre `glass` (pixels de l'image, `suivi.afficheur`) en cqh : sans les marges de côté de `.lcdFace`. */
export function lcdUsableCqh(glass: { l: number; h: number }): number {
  return ((100 - 2 * LCD_LAYOUT.padSideCqw) / 100) * (glass.l / glass.h) * 100;
}

/** La place du nom de la télé, en em de ses caractères (les petites lignes, 12 cqh), marge d'arrondi déduite. */
export function lcdDeviceEm(glass: { l: number; h: number }): number {
  return (LCD_DEVICE_SHARE * lcdUsableCqh(glass)) / LCD_LAYOUT.lineCqh - LCD_DEVICE_EDGE_EM;
}

/** Un mot d'une seule lettre (« À », « A ») : un nom coupé ne finit jamais sur lui. Un chiffre n'est pas une lettre. */
function singleLetter(word: string): boolean {
  const chars = [...word];
  return chars.length === 1 && /\p{L}/u.test(chars[0]);
}

/**
 * Un texte qui doit tenir dans `maxEm` sans défiler (le nom de la télé, § 8.1) : entier s'il tient ; sinon les mots
 * entiers qui tiennent, sans jamais finir par un mot d'une seule lettre (« TÉLÉVISEUR PIÈCE », pas « TÉLÉVISEUR PIÈCE
 * À ») ; si le premier mot seul ne tient pas, ses premières cases entières. Mesuré sur ce que la police écrit
 * (`lcdWidthEm`) ; le texte rendu reste à passer par `lcdDrawn`, et les lecteurs d'écran lisent le texte entier.
 */
export function lcdFitWords(s: string, maxEm: number): string {
  if (lcdWidthEm(s) <= maxEm + LCD_EPS) return s;
  const words = s.split(' ');
  let kept = words[0];
  if (lcdWidthEm(kept) > maxEm + LCD_EPS) {
    let cut = '';
    for (const c of kept) {
      if (lcdWidthEm(cut + c) > maxEm + LCD_EPS) break;
      cut += c;
    }
    return cut;
  }
  let count = 1;
  for (const word of words.slice(1)) {
    if (lcdWidthEm(`${kept} ${word}`) > maxEm + LCD_EPS) break;
    kept = `${kept} ${word}`;
    count += 1;
  }
  while (count > 1 && singleLetter(words[count - 1])) count -= 1;
  return words.slice(0, count).join(' ');
}

/** Les largeurs, en em, des éléments d'une ligne dessinée : le pictogramme avec sa marge, puis chaque caractère. */
function lcdUnits(line: LcdInk): number[] {
  const units = line.icon === null ? [] : [lcdIconWidthEm(line.icon) + LCD_ICON_GAP_EM];
  for (const c of line.text) units.push(LCD_NARROW.has(c) ? LCD_NARROW_EM : LCD_CELL_EM);
  return units;
}

/**
 * Le nombre de pas d'une ligne qui défile dans une fenêtre de `windowEm` : 0 si elle y tient ; sinon le premier élément
 * à partir duquel tout le reste tient (le pictogramme compte pour un) — la fin est montrée au dernier pas.
 */
export function lcdScrollStepCount(line: LcdInk, windowEm: number): number {
  const units = lcdUnits(line);
  const rest: number[] = new Array(units.length + 1).fill(0);
  for (let k = units.length - 1; k >= 0; k -= 1) rest[k] = rest[k + 1] + units[k];
  for (let k = 0; k < units.length; k += 1) if (rest[k] <= windowEm + LCD_EPS) return k;
  return units.length;
}

/**
 * Le morceau d'une ligne qui défile montré au pas `start` (§ 8.1) : à partir de son `start`-ième élément (le pictogramme
 * compte pour un), tous les caractères entiers qui tiennent dans `windowEm`, et pas un de plus. Une grille de cases fixe
 * ne suffirait pas : « : », « . », « ' » et « , » sont étroits, et le texte en sortirait.
 */
export function lcdSlice(line: LcdInk, start: number, windowEm: number): LcdInk {
  const units = lcdUnits(line);
  const head = line.icon === null ? 0 : 1;
  let width = 0;
  let end = start;
  while (end < units.length && width + units[end] <= windowEm + LCD_EPS) {
    width += units[end];
    end += 1;
  }
  const chars = [...line.text];
  return {
    icon: start === 0 && head === 1 && end > 0 ? line.icon : null,
    text: chars.slice(Math.max(0, start - head), Math.max(0, end - head)).join(''),
  };
}

/** Comment défile une ligne trop longue : en va-et-vient (le titre), une fois (un message), ou pas (« moins de mouvement »). */
export type LcdScrollMode = 'loop' | 'once' | 'still';

/**
 * Le pas montré `elapsed` ms après le début d'une ligne qui défile en `steps` pas (`lcdScrollStepCount`), au rythme de
 * `lcdScroll` (celui du glissement d'avant), et dans combien de ms il change (`nextMs`, Infinity s'il ne change plus) :
 * - `once` (un message) : 0 pendant `leadMs`, puis un pas toutes les `travelMs / steps` ms ; la fin, atteinte à
 *   `leadMs + travelMs`, reste ;
 * - `loop` (le titre) : un aller en `totalMs` — 15 % d'attente, le trajet en 70 %, 15 % d'attente —, puis le retour, et
 *   ainsi de suite ;
 * - `still` (le titre avec « moins de mouvement ») : le début, immobile.
 * Calculé sur le temps écoulé : un minuteur en retard ne décale pas la suite.
 */
export function lcdScrollAt(
  plan: { leadMs: number; travelMs: number; totalMs: number },
  steps: number,
  elapsed: number,
  mode: LcdScrollMode,
): { step: number; nextMs: number } {
  if (steps <= 0 || mode === 'still') return { step: 0, nextMs: Infinity };
  const t = Math.max(0, elapsed);
  if (mode === 'once') {
    const pace = plan.travelMs / steps;
    const step = Math.min(steps, Math.max(0, Math.floor((t - plan.leadMs) / pace)));
    return step >= steps ? { step, nextMs: Infinity } : { step, nextMs: Math.max(1, plan.leadMs + (step + 1) * pace - t) };
  }
  const T = plan.totalMs;
  const hold = 0.15 * T;
  const pace = (0.7 * T) / steps;
  const pass = Math.floor(t / T);
  const p = t - pass * T;
  const moved = Math.min(steps, Math.max(0, Math.floor((p - hold) / pace)));
  // Le prochain changement : le pas suivant de ce passage, sinon le premier pas du passage suivant.
  const next = moved < steps ? hold + (moved + 1) * pace : T + hold + pace;
  return { step: pass % 2 === 0 ? moved : steps - moved, nextMs: Math.max(1, next - p) };
}
