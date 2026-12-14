import { db } from './db';
import { parisDay, parisWeek, parisWeekday } from '../src/utils/server-date';
import { STARTER_GIFT, giftRoomToday, grantGift, grantStarterGift, hasStarterGift } from './credit-gifts';
import { QUIZ_GAME_QUESTIONS, QUIZ_WEEKLY_GAMES, gameReward, playableGamesLeft } from './quiz-rules';
import { QUIZ_KINDS, composeQuestion, normalizeChoice, randomCrop } from './quiz-compose';
import type { ComposedQuestion, QuizFilm, QuizKind, QuizPools, RelCrop } from './quiz-compose';
import { getMovieBackdrops } from './tmdb';
import { getTmdbImageBytes } from './tmdb-image';

// Le Hess Quizz et le coup de pouce du débutant (spec 2026-12-11-borne-quiz-credits, §§ 7, 8 et 14), sur la base.
//
// Le quiz se joue en parties de 4 questions (`quiz_games`), payées à la fin selon le barème de `lib/quiz-rules.ts`
// (4 justes → 3 crédits, 3 → 2, 2 → 1, 1 → 1, 0 → 0), dans la limite du plafond commun de `lib/credit-gifts.ts` compté
// au jour de la partie, avec une ligne de registre par partie. Une partie ne commence qu'à zéro crédit (vérifié au
// début seulement), une par jour de Paris et trois par semaine de Paris, comptée dès sa première question. 20 s par
// question, plus 5 s de marge réseau. Une partie interrompue reprend le même jour ; à minuit, elle se termine avec ce
// qu'elle a, soldée à la première lecture qui suit (§ 14.3). Une seule partie et une seule question ouvertes par
// visiteur (index uniques partiels) : en redemander une rend la même. La bonne réponse et l'image ne quittent jamais le
// serveur avant la réponse : `QuizQuestionView` n'en porte ni l'indice ni le chemin.

export { QUIZ_GAME_QUESTIONS, QUIZ_WEEKLY_GAMES };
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
  /** Le rang de la question dans sa partie (1 à `of`). */
  position: number;
  of: number;
};

export type QuizExpired = { intro: string | null; prompt: string; answer: string };

export type QuizGameOutcome = { correct: number; of: number; reward: number; credited: number };

export type QuizGameProgress = { id: number; asked: number; correct: number; of: number };

/** `expired` et `finished` : la question close et la partie soldée par cette lecture de l'état, rendues une fois. */
export type QuizStatus = (
  | { kind: 'quiz'; game: QuizGameProgress | null; open: QuizQuestionView | null }
  | { kind: 'coup-de-pouce'; amount: number }
  | { kind: 'ferme'; reason: 'credits' | 'jour' | 'semaine' | 'plafond' | 'aucun-film' }
) & { gamesLeftThisWeek: number; expired: QuizExpired | null; finished: QuizGameOutcome | null };

export type QuizOutcome = 'juste' | 'faux' | 'temps';

export type QuizAnswerResult = {
  outcome: QuizOutcome;
  answerIndex: number;
  answer: string;
  chosenIndex: number | null;
  position: number;
  of: number;
  /** Les bonnes réponses de la partie jusqu'à cette question comprise. */
  correctSoFar: number;
  /** Le résultat de la partie, une fois soldée ; null tant qu'elle se joue. */
  done: QuizGameOutcome | null;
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
  // NULL seulement pour une question isolée de la première version, close par la migration (lib/db.ts).
  game_id: number | null;
  position: number | null;
};

type GameRow = {
  id: number;
  user_id: number;
  day: string;
  week: string;
  started_at_ms: number;
  ended_at_ms: number | null;
  correct: number | null;
  reward: number | null;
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

const openGame = (userId: number): GameRow | undefined =>
  db.prepare('SELECT * FROM quiz_games WHERE user_id = ? AND ended_at_ms IS NULL').get(userId) as GameRow | undefined;

const gameById = (gameId: number): GameRow =>
  db.prepare('SELECT * FROM quiz_games WHERE id = ?').get(gameId) as GameRow;

function progressOf(game: GameRow): QuizGameProgress {
  const row = db.prepare(
    "SELECT COUNT(*) AS asked, COALESCE(SUM(outcome = 'juste'), 0) AS correct FROM quiz_questions WHERE game_id = ?",
  ).get(game.id) as { asked: number; correct: number };
  return { id: game.id, asked: row.asked, correct: row.correct, of: QUIZ_GAME_QUESTIONS };
}

/** Le résultat d'une partie soldée (ses colonnes sont écrites ensemble par `settleGame`). */
const outcomeOf = (game: GameRow): QuizGameOutcome =>
  ({ correct: game.correct ?? 0, of: QUIZ_GAME_QUESTIONS, reward: game.reward ?? 0, credited: game.credited });

const choicesOf = (row: Pick<QuestionRow, 'choices'>): string[] => JSON.parse(row.choices) as string[];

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
    position: row.position ?? 0, // une question ouverte appartient toujours à une partie (voir `QuestionRow`)
    of: QUIZ_GAME_QUESTIONS,
  };
}

// --- État ------------------------------------------------------------------------------------------------------------

/** Clôt en « temps écoulé » la question ouverte dont le délai et la marge sont passés (écran fermé, réseau perdu). */
function closeExpired(userId: number, nowMs: number): QuizExpired | null {
  const open = openRow(userId);
  if (!open || nowMs <= open.deadline_ms + QUIZ_GRACE_MS) return null;
  db.prepare("UPDATE quiz_questions SET outcome = 'temps' WHERE id = ? AND outcome IS NULL").run(open.id);
  return { intro: open.intro, prompt: open.prompt, answer: choicesOf(open)[open.answer_index] };
}

/** Minuit, heure de Paris, est passé depuis le début de la partie : elle ne va pas plus loin (spec § 14.3). */
const pastDay = (game: GameRow, nowMs: number): boolean => game.day < parisDay(nowMs);

// Le gain d'une partie, une fois : bonnes réponses (une question close sans réponse ou jamais posée n'en est pas une),
// barème, puis le don au registre (une ligne par partie), compté dans le plafond du jour où la partie a commencé
// (`started_at_ms`), même soldée le lendemain. Rend le résultat enregistré, sans rien refaire si elle est déjà soldée.
function settleGame(gameId: number, nowMs: number): QuizGameOutcome {
  const game = gameById(gameId);
  if (game.ended_at_ms !== null) return outcomeOf(game);
  const correct = (db.prepare("SELECT COUNT(*) AS c FROM quiz_questions WHERE game_id = ? AND outcome = 'juste'")
    .get(gameId) as { c: number }).c;
  const reward = gameReward(correct);
  const credited = reward > 0 ? grantGift(game.user_id, 'quiz', reward, game.started_at_ms).given : 0;
  db.prepare('UPDATE quiz_games SET ended_at_ms = ?, correct = ?, reward = ?, credited = ? WHERE id = ? AND ended_at_ms IS NULL')
    .run(nowMs, correct, reward, credited, gameId);
  return outcomeOf(gameById(gameId));
}

// Solde la partie ouverte qui ne peut plus avancer, sans question ouverte : sa 4ᵉ question vient d'être close sans
// réponse, ou minuit est passé. Une question encore ouverte après minuit se joue jusqu'au bout : c'est sa réponse qui
// solde la partie (`answerTx`), ou sa clôture par `closeExpired` à une lecture suivante.
function settleStalled(userId: number, nowMs: number): QuizGameOutcome | null {
  const game = openGame(userId);
  if (!game || openRow(userId)) return null;
  if (progressOf(game).asked < QUIZ_GAME_QUESTIONS && !pastDay(game, nowMs)) return null;
  return settleGame(game.id, nowMs);
}

// L'ordre de la spec (§§ 14.3 et 14.4) : la question périmée close, puis la partie arrêtée soldée ; une partie
// commencée se joue jusqu'au bout quel que soit le solde ; une nouvelle ne commence qu'à zéro crédit, avec un film
// interrogeable, sans partie aujourd'hui ni trois cette semaine, et sous le plafond. `gamesLeftThisWeek` compte la
// partie en cours comme déjà jouée.
const statusTx = db.transaction((userId: number, nowMs: number): QuizStatus => {
  const expired = closeExpired(userId, nowMs);
  const finished = settleStalled(userId, nowMs);
  const startedThisWeek = (db.prepare('SELECT COUNT(*) AS c FROM quiz_games WHERE user_id = ? AND week = ?')
    .get(userId, parisWeek(nowMs)) as { c: number }).c;
  const playedToday = db.prepare('SELECT 1 FROM quiz_games WHERE user_id = ? AND day = ?')
    .get(userId, parisDay(nowMs)) !== undefined;
  const common = {
    gamesLeftThisWeek: playableGamesLeft({ startedThisWeek, playedToday, weekday: parisWeekday(nowMs) }),
    expired,
    finished,
  };
  const game = openGame(userId);
  if (game) {
    const open = openRow(userId);
    return { kind: 'quiz', game: progressOf(game), open: open ? viewOf(open, nowMs) : null, ...common };
  }
  if (balanceOf(userId) > 0) return { kind: 'ferme', reason: 'credits', ...common };
  if (quizFilmIds(userId).length === 0) {
    return hasStarterGift(userId)
      ? { kind: 'ferme', reason: 'aucun-film', ...common }
      : { kind: 'coup-de-pouce', amount: STARTER_GIFT, ...common };
  }
  if (playedToday) return { kind: 'ferme', reason: 'jour', ...common };
  if (startedThisWeek >= QUIZ_WEEKLY_GAMES) return { kind: 'ferme', reason: 'semaine', ...common };
  if (giftRoomToday(userId, nowMs) === 0) return { kind: 'ferme', reason: 'plafond', ...common };
  return { kind: 'quiz', game: null, open: null, ...common };
});

/**
 * L'état du quiz pour ce visiteur, après avoir clos sa question périmée (rendue dans `expired`) et soldé sa partie
 * arrêtée (rendue dans `finished`).
 */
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
 * sharp n'est chargé qu'ici, à la première question d'image (spec § 14.6) : s'il manque, l'import échoue et seule la
 * sorte « image » est sautée.
 */
async function tmdbImageDetail(imagePath: string, crop: RelCrop): Promise<void> {
  const { cropDetail } = await import('./quiz-image');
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

type PosedRow = Pick<QuestionRow, 'film_id' | 'kind' | 'choices' | 'answer_index'>;

// Le tirage dans une partie (spec § 14.4). Passe 1 : les films pas encore interrogés dans la partie d'abord, puis les
// autres, chacun avec les seules sortes pas encore posées sur lui ; films et sortes dans un ordre tiré. Passe 2, si la
// passe 1 ne donne rien (un seul film aux données pauvres) : tous les films, sortes déjà posées comprises. Dans ces
// deux passes, une question sur un rôle n'en prend pas un déjà interrogé dans la partie (`avoid`) : « Qui joue Jim ? »
// puis « Quel personnage joue Paul Reiser ? » donnerait la réponse. Passe 3, en dernier recours : la même sans `avoid`,
// qui repose une question plutôt que de bloquer la partie. L'image n'est demandée à TMDB qu'une fois par film, et
// seulement si sa sorte est essayée ; son détail est préparé avant de garder la question : en cas d'échec, une autre
// sorte est essayée.
async function draftQuestion(
  userId: number,
  gameId: number | null,
  nowMs: number,
  rand: () => number,
  kinds: readonly QuizKind[],
  backdropOf: (tmdbId: number) => Promise<string | null>,
  imageDetail: (imagePath: string, crop: RelCrop) => Promise<unknown>,
): Promise<Draft | null> {
  const films = quizFilms(userId);
  const posed = gameId === null
    ? []
    : db.prepare('SELECT film_id, kind, choices, answer_index FROM quiz_questions WHERE game_id = ?').all(gameId) as PosedRow[];
  const avoid = posed
    .filter((q) => q.kind === 'personnage' || q.kind === 'acteur')
    .map((q) => choicesOf(q)[q.answer_index]);
  const currentYear = Number(parisDay(nowMs).slice(0, 4));
  const backdrops = new Map<number, string | null>();

  const draftFor = async (
    row: FilmRow,
    filmKinds: readonly QuizKind[],
    avoidNow: readonly string[],
  ): Promise<Draft | null> => {
    const film = toQuizFilm(row);
    const pools = poolsFor(row, films, rand);
    for (const kind of filmKinds) {
      let backdrop: string | null = null;
      if (kind === 'image') {
        if (!backdrops.has(row.id)) {
          let path: string | null;
          try {
            path = await backdropOf(row.tmdb_id);
          } catch {
            path = null;
          }
          backdrops.set(row.id, path);
        }
        backdrop = backdrops.get(row.id) ?? null;
        if (!backdrop) continue;
      }
      const question = composeQuestion({ ...film, backdropPath: backdrop }, kind, pools, rand, currentYear, avoidNow);
      if (!question) continue;
      if (!question.imagePath) return { film: row, question, crop: null };
      const crop = randomCrop(rand);
      try {
        await imageDetail(question.imagePath, crop);
      } catch (e) {
        // Ni le visiteur ni le film : seulement la cause (TMDB, sharp), pour qu'une panne se voie au journal.
        console.warn(`[Hess Quizz] image écartée, question d'une autre sorte : ${e instanceof Error ? e.message : String(e)}`);
        backdrops.set(row.id, null);
        continue;
      }
      return { film: row, question, crop };
    }
    return null;
  };

  const askedFilms = new Set(posed.map((q) => q.film_id));
  const firstPass = [
    ...shuffled(films.filter((f) => !askedFilms.has(f.id)), rand),
    ...shuffled(films.filter((f) => askedFilms.has(f.id)), rand),
  ];
  for (const row of firstPass) {
    const done = new Set(posed.filter((q) => q.film_id === row.id).map((q) => q.kind));
    const draft = await draftFor(row, shuffled(kinds.filter((k) => !done.has(k)), rand), avoid);
    if (draft) return draft;
  }
  const anyFilm = async (avoidNow: readonly string[]): Promise<Draft | null> => {
    for (const row of shuffled(films, rand)) {
      const draft = await draftFor(row, shuffled(kinds, rand), avoidNow);
      if (draft) return draft;
    }
    return null;
  };
  // Sans question posée, la passe 1 a déjà tout essayé ; sans rôle à éviter, la passe 3 refait la passe 2.
  if (posed.length === 0) return null;
  return (await anyFilm(avoid)) ?? (avoid.length === 0 ? null : await anyFilm([]));
}

const isUniqueConflict = (e: unknown): boolean =>
  (e as { code?: unknown } | null)?.code === 'SQLITE_CONSTRAINT_UNIQUE';

const notOpen = () => new QuizError('closed', "Le Hess Quizz n'est pas ouvert pour le moment.");

type PlayableStatus = Extract<QuizStatus, { kind: 'quiz' }>;

/**
 * La garde commune à la demande et à l'écriture d'une question : refus si le quiz n'est pas ouvert, ou si la partie a
 * déjà ses 4 questions (défensif : la lecture de l'état solde une telle partie, elle n'arrive plus jusqu'ici). Une
 * question ouverte (`open`) est à rendre telle quelle.
 */
function playable(status: QuizStatus): PlayableStatus {
  if (status.kind !== 'quiz') throw notOpen();
  if (!status.open && status.game && status.game.asked >= QUIZ_GAME_QUESTIONS) throw notOpen();
  return status;
}

/** L'état de la partie pour lequel une question est tirée : la partie (null : pas encore commencée), ses questions. */
type DraftBasis = { gameId: number | null; asked: number };

const basisOf = (status: PlayableStatus): DraftBasis =>
  ({ gameId: status.game?.id ?? null, asked: status.game?.asked ?? 0 });

// L'écriture, revérifiée dans sa transaction : pendant l'attente de TMDB, une autre demande du même visiteur a pu poser
// sa question (rendue telle quelle), ou la poser et y répondre, ou l'état a pu changer. Un tirage fait pour un autre
// état de la partie (`basis`) n'est pas écrit : il pourrait reposer la question que l'autre demande vient de poser.
// Null : à tirer de nouveau. Sans partie ouverte, la partie naît ici avec sa première question : elle n'est jamais
// comptée sans question.
const insertTx = db.transaction((
  userId: number,
  nowMs: number,
  draft: Draft,
  basis: DraftBasis,
): QuizQuestionView | null => {
  const status = playable(quizStatus(userId, nowMs));
  if (status.open) return status.open;
  const now = basisOf(status);
  if (now.gameId !== basis.gameId || now.asked !== basis.asked) return null;
  const gameId = now.gameId ?? Number(db.prepare(
    'INSERT INTO quiz_games (user_id, day, week, started_at_ms) VALUES (?, ?, ?, ?)',
  ).run(userId, parisDay(nowMs), parisWeek(nowMs), nowMs).lastInsertRowid);
  const { film, question, crop } = draft;
  const id = Number(db.prepare(
    `INSERT INTO quiz_questions (user_id, film_id, kind, prompt, intro, choices, answer_index, image_path, crop, day,
       asked_at_ms, deadline_ms, game_id, position)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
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
    gameId,
    now.asked + 1,
  ).lastInsertRowid);
  return viewOf(db.prepare('SELECT * FROM quiz_questions WHERE id = ?').get(id) as QuestionRow, nowMs);
});

/**
 * Pose la question suivante de la partie (et ouvre la partie à la première), ou rend celle qui est ouverte. Refus
 * `closed` si le quiz n'est pas ouvert (seuil, partie du jour, parties de la semaine, plafond, aucun film) ou si aucun
 * film du visiteur ne donne de question.
 */
export async function askQuestion(userId: number, nowMs: number, deps: AskDeps = {}): Promise<QuizQuestionView> {
  const rand = deps.rand ?? Math.random;
  const kinds = deps.kinds ?? QUIZ_KINDS;
  const backdropOf = deps.textlessBackdrop ?? ((tmdbId: number) => tmdbTextlessBackdrop(tmdbId, rand));
  const imageDetail = deps.imageDetail ?? tmdbImageDetail;
  const clock = deps.clock ?? Date.now;
  const startedAt = clock();
  // Les 20 s partent de l'écriture, après l'attente de TMDB : c'est à peu près quand la borne reçoit la question et
  // lance son compte à rebours ; l'échéance et les secondes envoyées en tiennent compte.
  const elapsed = () => nowMs + Math.max(0, clock() - startedAt);
  // Deux tirages au plus : le premier a pu être dépassé pendant l'attente de TMDB (voir `insertTx`).
  for (let attempt = 0; attempt < 2; attempt++) {
    const before = playable(quizStatus(userId, elapsed()));
    if (before.open) return before.open;
    const draft = await draftQuestion(userId, before.game?.id ?? null, nowMs, rand, kinds, backdropOf, imageDetail);
    if (!draft) throw new QuizError('closed', "Aucune question n'est possible pour le moment.");
    const at = elapsed();
    try {
      const view = insertTx(userId, at, draft, basisOf(before));
      if (view) return view;
    } catch (e) {
      // Un autre processus a ouvert la partie ou posé la question entre-temps : les index uniques partiels ont refusé
      // l'écriture, annulée en entier par la transaction ; on rend la question ouverte.
      const open = isUniqueConflict(e) ? openRow(userId) : undefined;
      if (open) return viewOf(open, at);
      throw e;
    }
  }
  throw new QuizError('closed', 'La partie a changé pendant la préparation de la question.');
}

// --- Répondre --------------------------------------------------------------------------------------------------------

// La réponse, et le solde de la partie à la 4ᵉ ou après minuit, dans une même transaction (spec §§ 14.3 et 14.4).
// Aucune question n'est créditée seule. Une question déjà close rend son résultat enregistré, `done` compris, sans
// nouveau gain : un double appui ou un nouvel essai après une panne réseau est sans effet.
const answerTx = db.transaction(
  (userId: number, questionId: number, chosenIndex: number | null, nowMs: number): QuizAnswerResult => {
    if (chosenIndex !== null && !(Number.isInteger(chosenIndex) && chosenIndex >= 0 && chosenIndex <= 3)) {
      throw new QuizError('invalid', 'Ce choix est invalide.');
    }
    const row = db.prepare('SELECT * FROM quiz_questions WHERE id = ? AND user_id = ?')
      .get(questionId, userId) as QuestionRow | undefined;
    // Une question isolée de la première version n'a pas de partie : rien à en rendre.
    if (!row || row.game_id === null || row.position === null) throw new QuizError('not-found', 'Question introuvable.');
    const { game_id: gameId, position } = row;
    if (row.outcome === null) {
      const late = chosenIndex === null || nowMs > row.deadline_ms + QUIZ_GRACE_MS;
      const outcome: QuizOutcome = late ? 'temps' : chosenIndex === row.answer_index ? 'juste' : 'faux';
      db.prepare('UPDATE quiz_questions SET outcome = ?, chosen_index = ?, answered_at_ms = ? WHERE id = ?')
        .run(outcome, chosenIndex, nowMs, row.id);
      row.outcome = outcome;
      row.chosen_index = chosenIndex;
      // Après minuit, la réponse à la question restée ouverte compte, puis la partie s'arrête là (spec § 14.3).
      if (position >= QUIZ_GAME_QUESTIONS || pastDay(gameById(gameId), nowMs)) settleGame(gameId, nowMs);
    }
    const game = gameById(gameId);
    // Compté jusqu'à cette question : un double appui rend le même nombre, même si la suivante a été répondue depuis.
    const correctSoFar = (db.prepare(
      "SELECT COUNT(*) AS c FROM quiz_questions WHERE game_id = ? AND position <= ? AND outcome = 'juste'",
    ).get(gameId, position) as { c: number }).c;
    return {
      outcome: row.outcome as QuizOutcome,
      answerIndex: row.answer_index,
      answer: choicesOf(row)[row.answer_index],
      chosenIndex: row.chosen_index,
      position,
      of: QUIZ_GAME_QUESTIONS,
      correctSoFar,
      done: game.ended_at_ms === null ? null : outcomeOf(game),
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
