import { db } from './db';
import { parisDay } from '../src/utils/server-date';
import { STARTER_GIFT, giftRoomToday, grantGift, grantStarterGift, hasStarterGift } from './credit-gifts';
import { QUIZ_KINDS, composeQuestion, normalizeChoice, randomCrop } from './quiz-compose';
import type { ComposedQuestion, QuizFilm, QuizKind, QuizPools, RelCrop } from './quiz-compose';
import { getMovieBackdrops } from './tmdb';
import { getTmdbImageBytes } from './tmdb-image';
import { cropDetail } from './quiz-image';

// Le Hess Quizz et le coup de pouce du débutant (spec 2026-12-11-borne-quiz-credits, §§ 5.1, 7, 8), sur la base.
//
// Le quiz ne s'ouvre qu'à zéro crédit ; une bonne réponse rapporte 1 crédit, dans la limite du plafond commun de
// `lib/credit-gifts.ts` ; 3 questions par jour civil de Paris, comptées dès qu'elles sont posées ; 20 s pour répondre,
// plus 5 s de marge réseau. Une seule question ouverte par visiteur (index unique partiel de `quiz_questions`) : en
// redemander une rend la même. La bonne réponse et l'image ne quittent jamais le serveur avant la réponse :
// `QuizQuestionView` n'en porte ni l'indice ni le chemin.

export const QUIZ_DAILY_QUESTIONS = 3;
export const QUIZ_ANSWER_MS = 20_000;
export const QUIZ_GRACE_MS = 5_000;

/**
 * Délai laissé à TMDB pour l'image, à chacun des deux appels (la liste des images du film, puis les octets) : au-delà,
 * la sorte « image » est sautée plutôt que de faire attendre la borne.
 */
const BACKDROP_TIMEOUT_MS = 3_000;

export type QuizQuestionView = {
  id: number;
  kind: QuizKind;
  intro: string | null;
  prompt: string;
  choices: string[];
  secondsLeft: number;
  hasImage: boolean;
};

export type QuizExpired = { prompt: string; answer: string };

export type QuizStatus = (
  | { kind: 'quiz'; questionsLeft: number; open: QuizQuestionView | null }
  | { kind: 'coup-de-pouce'; amount: number }
  | { kind: 'ferme'; reason: 'credits' | 'plafond' | 'questions' | 'aucun-film' }
) & { expired: QuizExpired | null };

export type QuizOutcome = 'juste' | 'faux' | 'temps';

export type QuizAnswerResult = {
  outcome: QuizOutcome;
  answerIndex: number;
  answer: string;
  chosenIndex: number | null;
  credited: number;
  newBalance: number;
  next: QuizStatus;
};

export type QuizErrorCode = 'not-found' | 'closed' | 'invalid';

export class QuizError extends Error {
  code: QuizErrorCode;

  constructor(code: QuizErrorCode, message: string) {
    super(message);
    this.name = 'QuizError';
    this.code = code;
  }
}

export type AskDeps = {
  rand?: () => number;
  kinds?: readonly QuizKind[];
  textlessBackdrop?: (tmdbId: number) => Promise<string | null>;
  /** Prépare le détail recadré d'une image (octets TMDB w1280, puis sharp) ; lève si l'image ne peut pas être servie. */
  imageDetail?: (imagePath: string, crop: RelCrop) => Promise<unknown>;
  /** L'horloge qui mesure l'attente de TMDB pendant la préparation (défaut `Date.now`). */
  clock?: () => number;
};

type QuestionRow = {
  id: number;
  user_id: number;
  film_id: number;
  kind: QuizKind;
  prompt: string;
  intro: string | null;
  choices: string;
  answer_index: number;
  image_path: string | null;
  crop: string | null;
  day: string;
  asked_at_ms: number;
  deadline_ms: number;
  answered_at_ms: number | null;
  chosen_index: number | null;
  outcome: QuizOutcome | null;
  credited: number;
};

type FilmRow = {
  id: number;
  tmdb_id: number;
  title: string;
  aisle: string | null;
  release_year: number | null;
  actors: string | null;
  directors: string | null;
};

// --- Lectures --------------------------------------------------------------------------------------------------------

const balanceOf = (userId: number): number =>
  (db.prepare('SELECT credits FROM users WHERE id = ?').get(userId) as { credits: number } | undefined)?.credits ?? 0;

// Les films interrogeables (spec § 7.1) : vus à 80 % ou plus (location en cours ou finie) ou critiqués. Un film retiré
// du catalogue (`is_available = 0`) le reste : ses données sont toujours en base.
const QUIZ_FILMS_WHERE = `f.id IN (SELECT film_id FROM rentals WHERE user_id = @userId AND watch_progress >= 80)
  OR f.id IN (SELECT film_id FROM reviews WHERE user_id = @userId)`;

export function quizFilmIds(userId: number): number[] {
  return (db.prepare(`SELECT f.id FROM films f WHERE ${QUIZ_FILMS_WHERE} ORDER BY f.id`).all({ userId }) as { id: number }[])
    .map((r) => r.id);
}

function quizFilms(userId: number): FilmRow[] {
  return db.prepare(
    `SELECT f.id, f.tmdb_id, f.title, f.aisle, f.release_year, f.actors, f.directors
     FROM films f WHERE ${QUIZ_FILMS_WHERE} ORDER BY f.id`,
  ).all({ userId }) as FilmRow[];
}

const openRow = (userId: number): QuestionRow | undefined =>
  db.prepare('SELECT * FROM quiz_questions WHERE user_id = ? AND outcome IS NULL').get(userId) as QuestionRow | undefined;

const questionsAskedToday = (userId: number, nowMs: number): number =>
  (db.prepare('SELECT COUNT(*) AS c FROM quiz_questions WHERE user_id = ? AND day = ?')
    .get(userId, parisDay(nowMs)) as { c: number }).c;

const choicesOf = (row: QuestionRow): string[] => JSON.parse(row.choices) as string[];

/** Ce que reçoit le téléphone : ni l'indice de la bonne réponse, ni le chemin de l'image. */
function viewOf(row: QuestionRow, nowMs: number): QuizQuestionView {
  const secondsLeft = Math.min(QUIZ_ANSWER_MS / 1000, Math.max(0, Math.ceil((row.deadline_ms - nowMs) / 1000)));
  return {
    id: row.id,
    kind: row.kind,
    intro: row.intro,
    prompt: row.prompt,
    choices: choicesOf(row),
    secondsLeft,
    hasImage: row.image_path !== null,
  };
}

// --- État ------------------------------------------------------------------------------------------------------------

/** Clôt en « temps écoulé » la question ouverte dont le délai et la marge sont passés (écran fermé, réseau perdu). */
function closeExpired(userId: number, nowMs: number): QuizExpired | null {
  const open = openRow(userId);
  if (!open || nowMs <= open.deadline_ms + QUIZ_GRACE_MS) return null;
  db.prepare("UPDATE quiz_questions SET outcome = 'temps' WHERE id = ? AND outcome IS NULL").run(open.id);
  return { prompt: open.prompt, answer: choicesOf(open)[open.answer_index] };
}

const statusTx = db.transaction((userId: number, nowMs: number): QuizStatus => {
  const expired = closeExpired(userId, nowMs);
  const open = openRow(userId);
  const questionsLeft = () => Math.max(0, QUIZ_DAILY_QUESTIONS - questionsAskedToday(userId, nowMs));
  // Une question posée légitimement reste à jouer, quel que soit le solde depuis (spec § 7.6).
  if (open) return { kind: 'quiz', questionsLeft: questionsLeft(), open: viewOf(open, nowMs), expired };
  if (balanceOf(userId) > 0) return { kind: 'ferme', reason: 'credits', expired };
  if (quizFilmIds(userId).length === 0) {
    return hasStarterGift(userId)
      ? { kind: 'ferme', reason: 'aucun-film', expired }
      : { kind: 'coup-de-pouce', amount: STARTER_GIFT, expired };
  }
  if (giftRoomToday(userId, nowMs) === 0) return { kind: 'ferme', reason: 'plafond', expired };
  if (questionsLeft() === 0) return { kind: 'ferme', reason: 'questions', expired };
  return { kind: 'quiz', questionsLeft: questionsLeft(), open: null, expired };
});

/** L'état du quiz pour ce visiteur, après avoir clos sa question périmée (rendue dans `expired`). */
export function quizStatus(userId: number, nowMs: number): QuizStatus {
  return statusTx(userId, nowMs);
}

// --- Poser une question ----------------------------------------------------------------------------------------------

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

function jsonArray(text: string | null): unknown[] {
  try {
    const value: unknown = JSON.parse(text ?? '[]');
    return Array.isArray(value) ? value : [];
  } catch {
    return [];
  }
}

const directorNames = (text: string | null): string[] =>
  jsonArray(text)
    .map((d) => (typeof d === 'string' ? d : (d as { name?: unknown } | null)?.name))
    .filter((name): name is string => typeof name === 'string' && name.trim() !== '');

function toQuizFilm(row: FilmRow): QuizFilm {
  const actors = jsonArray(row.actors)
    .map((a) => a as { name?: unknown; character?: unknown } | null)
    .filter((a) => typeof a?.name === 'string' && typeof a?.character === 'string')
    .map((a) => ({ name: a!.name as string, character: a!.character as string }));
  return {
    id: row.id,
    title: row.title,
    releaseYear: row.release_year,
    backdropPath: null,
    actors,
    directors: directorNames(row.directors),
  };
}

// Les mauvaises réponses (spec § 7.3). Titres : les autres films du visiteur d'abord, complétés au besoin par des films
// disponibles du même rayon jusqu'à trois titres distincts. Réalisateurs : ceux des films disponibles du même rayon.
function poolsFor(film: FilmRow, own: FilmRow[], rand: () => number): QuizPools {
  const neighbours = film.aisle === null
    ? []
    : db.prepare('SELECT title, directors FROM films WHERE aisle = ? AND is_available = 1 AND id != ?')
      .all(film.aisle, film.id) as { title: string; directors: string | null }[];
  const seen = new Set<string>([normalizeChoice(film.title)]);
  const titles: string[] = [];
  const addTitle = (title: string) => {
    const key = normalizeChoice(title);
    if (key === '' || seen.has(key)) return;
    seen.add(key);
    titles.push(title);
  };
  for (const other of own) if (other.id !== film.id) addTitle(other.title);
  if (titles.length < 3) {
    for (const n of shuffled(neighbours, rand)) {
      if (titles.length >= 3) break;
      addTitle(n.title);
    }
  }
  return { titles, directors: neighbours.flatMap((n) => directorNames(n.directors)) };
}

/** Une image du film sans texte (TMDB ne rend que les images sans langue), ou null en cas d'échec ou de lenteur. */
async function tmdbTextlessBackdrop(tmdbId: number, rand: () => number): Promise<string | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const timeout = new Promise<null>((resolve) => {
      timer = setTimeout(() => resolve(null), BACKDROP_TIMEOUT_MS);
    });
    const list = await Promise.race([getMovieBackdrops(tmdbId), timeout]);
    const paths = (list ?? []).map((b) => b.file_path).filter((p) => typeof p === 'string' && p !== '');
    return paths.length === 0 ? null : paths[pickIndex(rand, paths.length)];
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Le détail recadré, préparé comme la route de l'image le servira (mêmes octets w1280, même `cropDetail`) : le cache
 * disque est chauffé, et une image que TMDB ou sharp ne peut pas rendre est écartée avant que la question ne compte.
 */
async function tmdbImageDetail(imagePath: string, crop: RelCrop): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const timeout = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => reject(new Error('TMDB trop lent')), BACKDROP_TIMEOUT_MS);
    });
    await Promise.race([getTmdbImageBytes('w1280', imagePath).then(({ bytes }) => cropDetail(bytes, crop)), timeout]);
  } finally {
    clearTimeout(timer);
  }
}

type Draft = { film: FilmRow; question: ComposedQuestion; crop: RelCrop | null };

// Le film est tiré parmi les films interrogeables, sauf celui de la question précédente, gardé en dernier recours (il
// passe s'il est le seul, ou si aucun autre ne donne de question). Pour chaque film, les sortes sont essayées dans un
// ordre tiré ; l'image n'est demandée à TMDB que si sa sorte est essayée, une fois par film, et son détail est préparé
// avant de garder la question : en cas d'échec, une autre sorte est essayée.
async function draftQuestion(
  userId: number,
  nowMs: number,
  rand: () => number,
  kinds: readonly QuizKind[],
  backdropOf: (tmdbId: number) => Promise<string | null>,
  imageDetail: (imagePath: string, crop: RelCrop) => Promise<unknown>,
): Promise<Draft | null> {
  const films = quizFilms(userId);
  const last = (db.prepare('SELECT film_id FROM quiz_questions WHERE user_id = ? ORDER BY id DESC LIMIT 1')
    .get(userId) as { film_id: number } | undefined)?.film_id;
  const order = [...shuffled(films.filter((f) => f.id !== last), rand), ...films.filter((f) => f.id === last)];
  const currentYear = Number(parisDay(nowMs).slice(0, 4));
  for (const row of order) {
    const film = toQuizFilm(row);
    const pools = poolsFor(row, films, rand);
    let backdrop: string | null | undefined;
    for (const kind of shuffled(kinds, rand)) {
      if (kind === 'image') {
        if (backdrop === undefined) {
          try {
            backdrop = await backdropOf(row.tmdb_id);
          } catch {
            backdrop = null;
          }
        }
        if (!backdrop) continue;
      }
      const question = composeQuestion(
        { ...film, backdropPath: kind === 'image' ? backdrop ?? null : null },
        kind,
        pools,
        rand,
        currentYear,
      );
      if (!question) continue;
      if (!question.imagePath) return { film: row, question, crop: null };
      const crop = randomCrop(rand);
      try {
        await imageDetail(question.imagePath, crop);
      } catch (e) {
        // Ni le visiteur ni le film : seulement la cause (TMDB, sharp), pour qu'une panne se voie au journal.
        console.warn(`[Hess Quizz] image écartée, question d'une autre sorte : ${e instanceof Error ? e.message : String(e)}`);
        backdrop = null;
        continue;
      }
      return { film: row, question, crop };
    }
  }
  return null;
}

const isOpenQuestionConflict = (e: unknown): boolean =>
  (e as { code?: unknown } | null)?.code === 'SQLITE_CONSTRAINT_UNIQUE';

// L'écriture, revérifiée dans sa transaction : pendant l'attente de TMDB, une autre demande du même visiteur a pu poser
// sa question, ou son solde a pu changer. L'index unique partiel garde le cas d'un autre processus.
const insertTx = db.transaction((userId: number, nowMs: number, draft: Draft): QuizQuestionView => {
  const status = quizStatus(userId, nowMs);
  if (status.kind === 'quiz' && status.open) return status.open;
  if (status.kind !== 'quiz') throw new QuizError('closed', "Le Hess Quizz n'est pas ouvert pour le moment.");
  const { film, question, crop } = draft;
  let id: number;
  try {
    id = Number(db.prepare(
      `INSERT INTO quiz_questions
         (user_id, film_id, kind, prompt, intro, choices, answer_index, image_path, crop, day, asked_at_ms, deadline_ms)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      userId,
      film.id,
      question.kind,
      question.prompt,
      question.kind === 'image' ? null : `Vous avez regardé « ${film.title} ».`,
      JSON.stringify(question.choices),
      question.answerIndex,
      question.imagePath,
      crop ? JSON.stringify(crop) : null,
      parisDay(nowMs),
      nowMs,
      nowMs + QUIZ_ANSWER_MS,
    ).lastInsertRowid);
  } catch (e) {
    const open = isOpenQuestionConflict(e) ? openRow(userId) : undefined;
    if (open) return viewOf(open, nowMs);
    throw e;
  }
  return viewOf(db.prepare('SELECT * FROM quiz_questions WHERE id = ?').get(id) as QuestionRow, nowMs);
});

/**
 * Pose une question, ou rend celle qui est ouverte. Refus `closed` si le quiz n'est pas ouvert (seuil, plafond,
 * questions du jour, aucun film) ou si aucun film du visiteur ne donne de question.
 */
export async function askQuestion(userId: number, nowMs: number, deps: AskDeps = {}): Promise<QuizQuestionView> {
  const rand = deps.rand ?? Math.random;
  const kinds = deps.kinds ?? QUIZ_KINDS;
  const backdropOf = deps.textlessBackdrop ?? ((tmdbId: number) => tmdbTextlessBackdrop(tmdbId, rand));
  const imageDetail = deps.imageDetail ?? tmdbImageDetail;
  const clock = deps.clock ?? Date.now;
  const startedAt = clock();
  const before = quizStatus(userId, nowMs);
  if (before.kind === 'quiz' && before.open) return before.open;
  if (before.kind !== 'quiz') throw new QuizError('closed', "Le Hess Quizz n'est pas ouvert pour le moment.");
  const draft = await draftQuestion(userId, nowMs, rand, kinds, backdropOf, imageDetail);
  if (!draft) throw new QuizError('closed', "Aucune question n'est possible pour le moment.");
  // Les 20 s partent de l'écriture, après l'attente de TMDB : c'est à peu près quand la borne reçoit la question et
  // lance son compte à rebours ; l'échéance et les secondes envoyées en tiennent compte.
  return insertTx(userId, nowMs + Math.max(0, clock() - startedAt), draft);
}

// --- Répondre --------------------------------------------------------------------------------------------------------

// La réponse, le crédit et le registre dans une même transaction (spec § 7.6). Une question déjà close rend son
// résultat enregistré, sans nouveau crédit : un double appui ou un nouvel essai après une panne réseau est sans effet.
const answerTx = db.transaction(
  (userId: number, questionId: number, chosenIndex: number | null, nowMs: number): QuizAnswerResult => {
    if (chosenIndex !== null && !(Number.isInteger(chosenIndex) && chosenIndex >= 0 && chosenIndex <= 3)) {
      throw new QuizError('invalid', 'Ce choix est invalide.');
    }
    const row = db.prepare('SELECT * FROM quiz_questions WHERE id = ? AND user_id = ?')
      .get(questionId, userId) as QuestionRow | undefined;
    if (!row) throw new QuizError('not-found', 'Question introuvable.');
    if (row.outcome === null) {
      const late = chosenIndex === null || nowMs > row.deadline_ms + QUIZ_GRACE_MS;
      const outcome: QuizOutcome = late ? 'temps' : chosenIndex === row.answer_index ? 'juste' : 'faux';
      // Le seuil n'est pas revérifié ; le plafond du jour l'est, par le registre (`credited` = 0 s'il est atteint).
      const credited = outcome === 'juste' ? grantGift(userId, 'quiz', 1, nowMs).given : 0;
      db.prepare(
        'UPDATE quiz_questions SET outcome = ?, chosen_index = ?, answered_at_ms = ?, credited = ? WHERE id = ?',
      ).run(outcome, chosenIndex, nowMs, credited, row.id);
      row.outcome = outcome;
      row.chosen_index = chosenIndex;
      row.credited = credited;
    }
    return {
      outcome: row.outcome as QuizOutcome,
      answerIndex: row.answer_index,
      answer: choicesOf(row)[row.answer_index],
      chosenIndex: row.chosen_index,
      credited: row.credited,
      newBalance: balanceOf(userId),
      next: quizStatus(userId, nowMs),
    };
  },
);

export function answerQuestion(
  userId: number,
  questionId: number,
  chosenIndex: number | null,
  nowMs: number,
): QuizAnswerResult {
  return answerTx(userId, questionId, chosenIndex, nowMs);
}

// --- Coup de pouce ---------------------------------------------------------------------------------------------------

// 2 crédits, une seule fois dans la vie du compte, hors plafond (spec § 8) : à zéro crédit, sans film interrogeable.
const claimTx = db.transaction((userId: number, nowMs: number): { given: number; newBalance: number } => {
  if (balanceOf(userId) > 0 || quizFilmIds(userId).length > 0 || hasStarterGift(userId)) {
    throw new QuizError('closed', "Le coup de pouce n'est pas disponible.");
  }
  const result = grantStarterGift(userId, nowMs);
  if (result.given === 0) throw new QuizError('closed', "Le coup de pouce n'est pas disponible.");
  return result;
});

export function claimStarterGift(userId: number, nowMs: number): { given: number; newBalance: number } {
  return claimTx(userId, nowMs);
}

// --- Image -----------------------------------------------------------------------------------------------------------

/**
 * La source de l'image d'une question, réservée à son visiteur : le chemin TMDB, le cadrage du détail et `revealed`
 * (question close : l'image entière peut être montrée). Null pour une question inconnue, d'un autre ou sans image.
 */
export function questionImageSource(
  userId: number,
  questionId: number,
): { imagePath: string; crop: RelCrop; revealed: boolean } | null {
  const row = db.prepare('SELECT image_path, crop, outcome FROM quiz_questions WHERE id = ? AND user_id = ?')
    .get(questionId, userId) as Pick<QuestionRow, 'image_path' | 'crop' | 'outcome'> | undefined;
  if (!row || row.image_path === null || row.crop === null) return null;
  return { imagePath: row.image_path, crop: JSON.parse(row.crop) as RelCrop, revealed: row.outcome !== null };
}
