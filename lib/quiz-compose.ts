// Le Hess Quizz : composition d'une question « Souvenir » (logique pure, aucun import).
// Chaque tirage se fait SANS remise (mélange de Fisher-Yates piloté par `rand`) : la fonction
// termine toujours, même avec une source aléatoire constante.

export type QuizKind = 'personnage' | 'acteur' | 'image' | 'realisateur' | 'annee';

export const QUIZ_KINDS: readonly QuizKind[] = ['personnage', 'acteur', 'image', 'realisateur', 'annee'];

export type QuizFilm = {
  id: number;
  title: string;
  releaseYear: number | null;
  backdropPath: string | null;
  actors: { name: string; character: string }[];
  directors: string[];
};

// Réservoirs de mauvaises réponses (fournis par la lecture de la base).
export type QuizPools = { titles: string[]; directors: string[] };

export type ComposedQuestion = {
  kind: QuizKind;
  prompt: string;
  choices: string[];
  answerIndex: number;
  imagePath: string | null;
};

export type RelCrop = { x: number; y: number; w: number; h: number };

// Minuscules, sans accents, espaces resserrés et rognés : deux choix qui se confondent à l'œil sont égaux.
export function normalizeChoice(s: string): string {
  return s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
}

function pickIndex(rand: () => number, n: number): number {
  return Math.min(n - 1, Math.max(0, Math.floor(rand() * n)));
}

function shuffled<T>(items: readonly T[], rand: () => number): T[] {
  const a = items.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = pickIndex(rand, i + 1);
    const t = a[i];
    a[i] = a[j];
    a[j] = t;
  }
  return a;
}

// `count` valeurs distinctes entre elles et de la bonne réponse, ou null s'il n'y en a pas assez.
function pickWrong(pool: readonly string[], good: string, count: number, rand: () => number): string[] | null {
  const seen = new Set<string>([normalizeChoice(good)]);
  const out: string[] = [];
  for (const v of shuffled(pool, rand)) {
    const k = normalizeChoice(v);
    if (k === '' || seen.has(k)) continue;
    seen.add(k);
    out.push(v);
    if (out.length === count) return out;
  }
  return null;
}

// Quatre choix, la bonne réponse à une place tirée par `rand`.
function assemble(
  kind: QuizKind,
  prompt: string,
  good: string,
  wrong: string[] | null,
  rand: () => number,
  imagePath: string | null,
): ComposedQuestion | null {
  if (wrong === null || wrong.length !== 3) return null;
  const answerIndex = pickIndex(rand, 4);
  const choices = wrong.slice();
  choices.splice(answerIndex, 0, good);
  return { kind, prompt, choices, answerIndex, imagePath };
}

function composeCast(
  film: QuizFilm,
  kind: 'personnage' | 'acteur',
  rand: () => number,
  avoid: readonly string[],
): ComposedQuestion | null {
  const cast = film.actors.filter((a) => a.name.trim() !== '' && a.character.trim() !== '').slice(0, 8);
  // Ce qu'on demande (la clé) et ce qu'on répond : personnage -> on donne le rôle, on répond l'acteur.
  const keyOf = (a: { name: string; character: string }) => (kind === 'personnage' ? a.character : a.name);
  const answerOf = (a: { name: string; character: string }) => (kind === 'personnage' ? a.name : a.character);
  const counts = new Map<string, number>();
  for (const a of cast) counts.set(normalizeChoice(keyOf(a)), (counts.get(normalizeChoice(keyOf(a))) ?? 0) + 1);
  // Un membre dont le nom ou le rôle figure déjà dans `avoid` ne sert pas de sujet (il reste une mauvaise réponse possible).
  const avoided = new Set(avoid.map(normalizeChoice));
  const candidates = cast
    .slice(0, 4)
    .filter((a) => counts.get(normalizeChoice(keyOf(a))) === 1)
    .filter((a) => !avoided.has(normalizeChoice(a.name)) && !avoided.has(normalizeChoice(a.character)));
  if (candidates.length === 0) return null;
  const chosen = candidates[pickIndex(rand, candidates.length)];
  const good = answerOf(chosen);
  const pool = cast.filter((a) => a !== chosen).map(answerOf);
  const prompt =
    kind === 'personnage'
      ? `Qui joue ${chosen.character} ?`
      : `Quel personnage joue ${chosen.name} ?`;
  return assemble(kind, prompt, good, pickWrong(pool, good, 3, rand), rand, null);
}

export function composeQuestion(
  film: QuizFilm,
  kind: QuizKind,
  pools: QuizPools,
  rand: () => number,
  currentYear: number,
  avoid: readonly string[] = [],
): ComposedQuestion | null {
  switch (kind) {
    case 'personnage':
    case 'acteur':
      return composeCast(film, kind, rand, avoid);
    case 'image': {
      if (!film.backdropPath) return null;
      const wrong = pickWrong(pools.titles, film.title, 3, rand);
      return assemble('image', 'De quel film est cette image\u00a0?', film.title, wrong, rand, film.backdropPath);
    }
    case 'realisateur': {
      const good = film.directors[0];
      if (!good || good.trim() === '') return null;
      // Aucun réalisateur du film ne doit figurer parmi les mauvaises réponses.
      const own = new Set(film.directors.map(normalizeChoice));
      const pool = pools.directors.filter((d) => !own.has(normalizeChoice(d)));
      const wrong = pickWrong(pool, good, 3, rand);
      return assemble('realisateur', 'Qui l\'a réalisé\u00a0?', good, wrong, rand, null);
    }
    case 'annee': {
      const year = film.releaseYear;
      if (year === null || !Number.isFinite(year)) return null;
      const near: string[] = [];
      for (let d = 1; d <= 6; d++) {
        for (const y of [year - d, year + d]) if (y <= currentYear) near.push(String(y));
      }
      const wrong = pickWrong(near, String(year), 3, rand);
      return assemble('annee', 'En quelle année est-il sorti\u00a0?', String(year), wrong, rand, null);
    }
  }
}

// Cadrage relatif d'un détail de l'image : 45 % × 45 % (un cinquième de l'image), à 10 % au moins de chaque bord.
// Réglé à l'œil le 13/12/2026 sur vingt images réelles de cinq films : collé aux bords, le détail tombait souvent sur
// du vide (ciel, fond blanc, porte dans l'ombre) ; à cette taille, il reste reconnaissable sans montrer la composition.
// Largeur et hauteur égales en fractions : le détail d'une image 16:9 est lui-même 16:9 et remplit le cadre de la
// borne (`.kQuizImage`), au lieu d'y laisser deux bandes vides comme en 40 % × 50 %.
const CROP_MARGIN = 0.1;
export function randomCrop(rand: () => number): RelCrop {
  const w = 0.45;
  const h = 0.45;
  return {
    x: CROP_MARGIN + rand() * (1 - w - 2 * CROP_MARGIN),
    y: CROP_MARGIN + rand() * (1 - h - 2 * CROP_MARGIN),
    w,
    h,
  };
}
