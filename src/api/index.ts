/**
 * API Service pour communiquer avec le backend Zone Club
 */

import type { Film } from '../types';
import type { PlaybackFailure } from '../../lib/playback-failure-parse';
import type { VersionChoice } from '../utils/version-choice';
import type { HandTone } from '../utils/hand-tones';
import { COPIES_AUTRE } from '../utils/rental-rules.ts';

const API_BASE = '';

// Types correspondant au backend
export interface ApiUser {
  id: number;
  username: string;
  credits: number;
  is_admin: boolean;
  created_at: string;
  /** La version préférée du compte (« Mon compte ») ; null = « Automatique ». Rendue par /api/me seulement. */
  version_pref?: VersionChoice | null;
  /** La teinte des mains du compte (1 à 6) ; null = pas encore choisie. Rendue par /api/me seulement. */
  hand_tone?: number | null;
}

// Les routes de liste (/api/films, /api/films/aisle, /api/films/genre,
// /api/films/desk-display) ne renvoient que les champs non optionnels ci-dessous.
// Les optionnels n'arrivent que par le détail (/api/films/[tmdbId]) ou la liste
// admin (/api/films?all=true) — voir FILM_LIST_COLUMNS dans lib/films.ts.
export interface ApiFilm {
  id: number;
  tmdb_id: number;
  title: string;
  synopsis: string | null;
  release_year: number | null;
  poster_url: string | null;
  backdrop_url: string | null;
  genres: { id: number; name: string }[];
  runtime: number | null;
  aisle: string | null;
  is_nouveaute: boolean;
  is_available: boolean;
  stock?: number;
  active_rentals?: number;
  title_original?: string | null;
  directors?: { tmdb_id: number; name: string }[];
  actors?: { tmdb_id: number; name: string; character: string }[];
  radarr_vo_id?: number | null;
  radarr_vf_id?: number | null;
  radarr_id?: number | null;
  created_at?: string;
  // Liste admin seulement (ligne complète) : l'état de préparation.
  transcode_status?: string | null;
  transcode_progress?: number | null;
  transcode_error?: string | null;
  file_path_vo_transcoded?: string | null;
  file_path_vf_transcoded?: string | null;
}

export interface ApiRental {
  id: number;
  user_id: number;
  film_id: number;
  symlink_uuid: string;
  rented_at: string;
  expires_at: string;
  is_active: boolean;
}

export interface ApiRentalWithFilm extends ApiRental {
  film: ApiFilm;
  streaming_urls: {
    vf: string | null;
    vo: string | null;
    subtitles: string | null;
    subtitles_en: string | null;
  };
  time_remaining: number; // minutes
  // Gamification fields
  watch_progress: number;
  watch_position: number;
  watch_completed_at: string | null;
  extension_used: boolean;
  rewind_claimed: boolean;
  viewing_mode: string | null;
}

export interface ApiReview {
  id: number;
  user_id: number;
  film_id: number;
  content: string;
  rating_direction: number;
  rating_screenplay: number;
  rating_acting: number;
  created_at: string;
}

export interface ApiGenre {
  id: number;
  name: string;
  slug: string;
  tmdb_id: number | null;
}

// Error handling
export class ApiError extends Error {
  status: number;
  /** Code lisible par la machine (`in-catalogue`, `limit`, `already-mine`, `not-pending`…), quand la route en donne un. */
  code?: string;
  /** Film concerné (`in-catalogue` : le film est déjà au catalogue). */
  filmId?: number;

  constructor(status: number, message: string, body?: { code?: unknown; filmId?: unknown } | null) {
    super(message);
    this.status = status;
    if (typeof body?.code === 'string') this.code = body.code;
    if (typeof body?.filmId === 'number') this.filmId = body.filmId;
    this.name = 'ApiError';
  }
}

/** Pas de réponse du tout (réseau coupé, serveur injoignable). */
export const NETWORK_DOWN = 'Connexion au serveur impossible. Vérifiez votre connexion, puis réessayez.';
/** Le serveur n'a pas répondu dans le délai. */
export const SERVER_SLOW = 'Le serveur met trop de temps à répondre. Réessayez dans un instant.';
/** Le serveur a répondu, mais pas ce qu'on attend de lui (erreur 5xx sans message, réponse coupée). */
export const SERVER_BROKEN = 'Le serveur ne répond pas correctement. Réessayez dans un instant.';
/** Délai maximal d'une requête : au-delà, le visiteur n'attend plus devant « Un instant… » sans fin. */
export const REQUEST_TIMEOUT_MS = 30_000;

async function request<T>(
  endpoint: string,
  options: RequestInit = {}
): Promise<T> {
  const url = `${API_BASE}${endpoint}`;

  let response: Response;
  try {
    response = await fetch(url, {
      ...options,
      credentials: 'include',
      signal: options.signal ?? AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'XMLHttpRequest',
        ...options.headers,
      },
    });
  } catch (error) {
    // Aucune réponse : ni statut HTTP ni ApiError (les appelants lisent `null` comme « panne », jamais comme un refus).
    // Le navigateur dit « Failed to fetch » en anglais : la borne le dit en français.
    const slow = error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError');
    throw new Error(slow ? SERVER_SLOW : NETWORK_DOWN);
  }

  if (!response.ok) {
    // Backend convention: errors are { error: string } (NextResponse.json
    // across all 79 sites + proxy.ts). Older code wrote `message` — kept
    // as fallback for compat with any drift.
    const errorData = await response.json().catch(() => null);
    const msg = errorData?.error || errorData?.message || (response.status >= 500 ? SERVER_BROKEN : `Erreur ${response.status}`);
    throw new ApiError(response.status, msg, errorData);
  }

  // Handle empty responses (204)
  if (response.status === 204) {
    return {} as T;
  }

  try {
    return await response.json();
  } catch {
    // Réponse coupée en route : l'erreur du décodeur JSON (en anglais) n'a rien à faire à l'écran.
    throw new ApiError(response.status, SERVER_BROKEN);
  }
}

// ============ AUTH ============

export interface RegisterResponse {
  user: ApiUser;
  recoveryPhrase: string;
}

export interface LoginResponse {
  user: ApiUser;
}

export const auth = {
  async register(username: string, password: string): Promise<RegisterResponse> {
    return request('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify({ username, password }),
    });
  },

  async login(username: string, password: string): Promise<LoginResponse> {
    return request('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username, password }),
    });
  },

  async logout(): Promise<void> {
    await request('/api/auth/logout', { method: 'POST' });
  },

  async recover(
    username: string,
    recoveryPhrase: string,
    newPassword: string
  ): Promise<{ user: ApiUser; newRecoveryPhrase: string }> {
    return request('/api/auth/recover', {
      method: 'POST',
      body: JSON.stringify({ username, recoveryPhrase, newPassword }),
    });
  },
};

// ============ RENTALS ============

export const rentals = {
  async rent(filmId: number): Promise<{ rental: ApiRentalWithFilm }> {
    // filmId ici est l'ID interne du film (pas tmdb_id)
    // Délai plus long que les autres requêtes : la borne a son propre délai d'attente (KIOSK_RENT_TIMEOUT_MS), et une
    // réponse tardive doit encore pouvoir arriver — la location est peut-être déjà enregistrée.
    return request(`/api/rentals/${filmId}`, { method: 'POST', signal: AbortSignal.timeout(90_000) });
  },

  async updateProgress(filmId: number, progress: number, position?: number): Promise<{ ok: boolean }> {
    return request(`/api/rentals/${filmId}/progress`, {
      method: 'PATCH',
      body: JSON.stringify({ progress, position }),
    });
  },

  async extend(filmId: number): Promise<{ rental: ApiRentalWithFilm }> {
    return request(`/api/rentals/${filmId}/extend`, { method: 'PATCH' });
  },

  async claimRewind(filmId: number): Promise<{ ok: boolean; credits: number }> {
    return request(`/api/rentals/${filmId}/rewind`, { method: 'POST' });
  },

  async setViewingMode(filmId: number, mode: 'sur_place'): Promise<{ rental: ApiRentalWithFilm }> {
    return request(`/api/rentals/${filmId}/viewing-mode`, {
      method: 'PATCH',
      body: JSON.stringify({ mode }),
    });
  },

  async returnFilm(filmId: number): Promise<{ earlyReturnCredit: boolean }> {
    return request(`/api/rentals/${filmId}/return`, { method: 'POST' });
  },

  async requestReturn(filmId: number): Promise<{ ok: boolean }> {
    return request(`/api/rentals/${filmId}/request-return`, { method: 'POST' });
  },
};

// ============ REVIEWS ============

export interface CreateReviewData {
  content: string;
  rating_direction: number;
  rating_screenplay: number;
  rating_acting: number;
}

export interface ReviewWithUser extends ApiReview {
  username: string;
  average_rating: number;
}

export interface FilmRatings {
  direction: number;
  screenplay: number;
  acting: number;
  overall: number;
  count: number;
}

export interface ReviewsResponse {
  reviews: ReviewWithUser[];
  ratings: FilmRatings | null;
  canReview: {
    allowed: boolean;
    reason?: string;
  };
}

export const reviews = {
  async getByFilm(filmId: number): Promise<ReviewsResponse> {
    return request(`/api/reviews/${filmId}`);
  },

  async create(filmId: number, data: CreateReviewData): Promise<{ review: ApiReview }> {
    return request(`/api/reviews/${filmId}`, {
      method: 'POST',
      body: JSON.stringify(data),
    });
  },

  async update(filmId: number, data: CreateReviewData): Promise<{ review: ApiReview }> {
    return request(`/api/reviews/${filmId}`, {
      method: 'PUT',
      body: JSON.stringify(data),
    });
  },
};

// ============ FILM REQUESTS ============

export interface FilmRequestData {
  tmdb_id: number;
  title: string;
  poster_url?: string | null;
}

export interface ApiFilmRequest {
  id: number;
  user_id: number;
  tmdb_id: number;
  title: string;
  poster_url: string | null;
  status: 'pending' | 'approved' | 'rejected' | 'added';
  admin_note: string | null;
  created_at: string;
}

/** État d'une commande tel que la borne le montre (déduit côté serveur, jamais rangé). */
export type ApiRequestState = 'en-attente' | 'en-preparation' | 'disponible' | 'refusee';

/** Une ligne de « Mes commandes » (`GET /api/requests`). */
export interface ApiMyRequest {
  id: number;
  tmdbId: number;
  title: string;
  posterUrl: string | null;
  state: ApiRequestState;
  filmId: number | null;
  reason: string | null;
  requestedAt: string;
}

/** Réponse de `GET /api/requests/lookup`, par identifiant TMDB. */
export interface ApiRequestLookup {
  filmId: number | null;
  available: boolean;
  requested: boolean;
  mine: boolean;
}

export const filmRequests = {
  /** « Mes commandes » : les plus récentes d'abord. */
  async mine(): Promise<ApiMyRequest[]> {
    return request('/api/requests');
  },

  /**
   * Commander, ou rejoindre la commande d'un autre. Erreurs (`ApiError.code`) : 409 `in-catalogue` (avec `filmId`) ou
   * `already-mine`, 429 `limit`.
   */
  async order(data: FilmRequestData): Promise<{ requestId: number; joined: boolean }> {
    return request('/api/requests', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  },

  /** 20 identifiants TMDB au plus. */
  async lookup(tmdbIds: number[]): Promise<Record<number, ApiRequestLookup>> {
    return request(`/api/requests/lookup?ids=${tmdbIds.join(',')}`);
  },
};

// ============ FILMS ============

export interface FilmWithRentalStatus extends ApiFilm {
  // Playable audio versions (transcoded file exists). Lets the fiche show VF/VO availability pre-rental.
  has_vf?: boolean;
  has_vo?: boolean;
  rental_status: {
    is_rented: boolean;
    rented_by_current_user: boolean;
    rental?: ApiRentalWithFilm;
    stock: number;
    active_rentals: number;
    /** Exemplaires que CE visiteur peut louer : la tenue d'un autre membre en retire un, la sienne non. */
    available_copies: number;
    earliest_return?: string;
    active_returns: { expires_at: string; mine: boolean }[];
    /** Exemplaires tenus pour une réservation, la plus proche échéance d'abord (UTC « AAAA-MM-JJ HH:MM:SS »). */
    holds: { held_until: string; mine: boolean }[];
    /** Sa réservation en cours : sa place dans la file, ou l'échéance de l'exemplaire qu'il tient. */
    my_reservation: { state: 'en-file'; rank: number } | { state: 'tenue'; held_until: string } | null;
  };
}

/** Données TMDB de la fiche détaillée de la borne (lib/tmdb-extras.ts). */
export interface FilmExtrasResponse {
  tagline: string | null;
  certification: string | null;
  releaseDate: string | null;
  countries: string[];
  crew: { screenplay: string[]; music: string[]; photography: string[]; editing: string[] };
  vote: { average: number; count: number } | null;
}

/** Bande-annonce d'un film, récupérée par le serveur (lib/trailers.ts) : vf, vost ou vo. */
export type TrailerStatusResponse = { state: 'ready'; lang: 'vf' | 'vost' | 'vo' } | { state: 'preparing' } | { state: 'none' } | { state: 'failed' };

/** « À voir aussi » : identifiants internes de films de nos rayons (lib/related-films.ts). */
export interface RelatedFilmsResponse {
  sameDirector: number[];
  sameCast: { id: number; names: string[] }[];
}

export interface ApiReturnRequest {
  id: number;
  film_id: number;
  requester_id: number;
  rental_id: number;
  message: string | null;
  status: string;
  created_at: string;
  film_title?: string;
  requester_name?: string;
}

// Convertit un ApiFilm (backend) en Film (frontend)
// Extrait les paths TMDB depuis les URLs complètes (le chemin que sert notre proxy /api/poster)
export function extractTmdbPath(url: string | null): string | null {
  if (!url) return null;
  const match = url.match(/\/t\/p\/\w+(\/.+)$/);
  return match ? match[1] : null;
}

export function apiFilmToFilm(apiFilm: ApiFilm): Film {
  return {
    id: apiFilm.id,
    tmdb_id: apiFilm.tmdb_id,
    title: apiFilm.title,
    overview: apiFilm.synopsis || '',
    poster_path: extractTmdbPath(apiFilm.poster_url),
    backdrop_path: extractTmdbPath(apiFilm.backdrop_url),
    release_date: apiFilm.release_year ? `${apiFilm.release_year}-01-01` : '',
    runtime: apiFilm.runtime,
    vote_average: 0,
    genres: apiFilm.genres,
    is_available: apiFilm.is_available,
    aisle: apiFilm.aisle as Film['aisle'],
    is_nouveaute: apiFilm.is_nouveaute,
    stock: apiFilm.stock ?? COPIES_AUTRE,
    active_rentals: apiFilm.active_rentals ?? 0,
  };
}

export const films = {
  async getByGenre(slug: string): Promise<{ genre: ApiGenre; films: ApiFilm[] }> {
    return request(`/api/films/genre/${slug}`);
  },

  async getByAisle(aisle: string): Promise<{ aisle: string; films: ApiFilm[] }> {
    return request(`/api/films/aisle/${aisle}`);
  },

  async getById(tmdbId: number): Promise<FilmWithRentalStatus> {
    return request(`/api/films/${tmdbId}`);
  },

  async getExtras(tmdbId: number): Promise<FilmExtrasResponse> {
    return request(`/api/films/${tmdbId}/extras`);
  },

  async getRelated(tmdbId: number): Promise<RelatedFilmsResponse> {
    return request(`/api/films/${tmdbId}/related`);
  },

  /** Où en est la bande-annonce ; lance sa récupération côté serveur si besoin. */
  async getTrailerStatus(tmdbId: number): Promise<TrailerStatusResponse> {
    return request(`/api/films/${tmdbId}/trailer/status`);
  },

  async getAll(): Promise<ApiFilm[]> {
    return request('/api/films');
  },

  async getDeskDisplay(): Promise<ApiFilm[]> {
    return request('/api/films/desk-display');
  },
};

// ============ GENRES ============

export interface ApiGenreWithCount extends ApiGenre {
  film_count: number;
}

export const genres = {
  async getAll(): Promise<ApiGenreWithCount[]> {
    return request('/api/genres');
  },
};

// ============ USER / ME ============

export interface WeeklyBonusStatus {
  canClaim: boolean;
  amount: number;
  reason?: string;
  /** Pourquoi : bonus à recevoir, déjà reçu cette semaine, ou solde déjà suffisant. Absent d'un serveur plus ancien. */
  code?: 'available' | 'claimed' | 'enough';
}

// History entry = a rental row + the joined film title/poster (server enriches via LEFT JOIN), so the
// client list stays useful even for films no longer in the loaded catalogue.
export interface ApiRentalHistoryEntry extends ApiRental {
  film_title: string | null;
  film_poster_url: string | null;
  watch_progress?: number | null;
  rewind_claimed?: number | boolean | null;
  returned_early?: number | boolean | null;
  /** Dates SQLite (UTC sans fuseau) ; nulles pour les locations antérieures à leur colonne. */
  returned_at?: string | null;
  expired_at?: string | null;
}

/** Ce qu'un film loué et pas encore critiqué permet (« Mon compte » de la borne). */
export interface ApiReviewEligibility {
  film_id: number;
  allowed: boolean;
  reason: string | null;
  available_at_ms: number | null;
}

export interface MeResponse {
  user: ApiUser;
  activeRentals: ApiRentalWithFilm[];
  rentalHistory: ApiRentalHistoryEntry[];
  reviews: ReviewWithUser[];
  weeklyBonus: WeeklyBonusStatus;
  reviewEligibility?: ApiReviewEligibility[];
}

export interface ApiNotice {
  id: number;
  kind: string;
  filmId: number | null;
  title: string;
  body: string;
  createdAt: string;
}

// Liste « À voir plus tard » (côté serveur). `posterUrl` est une URL TMDB complète : la borne la convertit vers
// notre proxy /api/poster (extractTmdbPath), jamais affichée telle quelle.
export interface WatchItem {
  filmId: number;
  tmdbId: number;
  title: string;
  posterUrl: string | null;
  releaseYear: number | null;
  available: boolean;
  addedAt: string;
}

export const watchlist = {
  async list(): Promise<WatchItem[]> {
    const r = await request<{ items: WatchItem[] }>('/api/me/watchlist');
    return r.items;
  },

  async add(filmId: number): Promise<{ ok: boolean }> {
    return request('/api/me/watchlist', { method: 'POST', body: JSON.stringify({ filmId }) });
  },

  async remove(filmId: number): Promise<{ ok: boolean }> {
    return request(`/api/me/watchlist/${filmId}`, { method: 'DELETE' });
  },
};

// Réservations d'un film loué (lib/reservations.ts). `filmId` = `films.id` interne. `posterUrl` : URL TMDB complète,
// comme WatchItem. `heldUntil` : UTC « AAAA-MM-JJ HH:MM:SS ».
export interface ReservationItem {
  filmId: number;
  tmdbId: number;
  title: string;
  posterUrl: string | null;
  state: 'en-file' | 'tenue';
  /** Place dans la file (1 = le prochain servi) ; nul pour une `tenue`. */
  rank: number | null;
  /** Échéance de l'exemplaire tenu ; nulle pour une `en-file`. */
  heldUntil: string | null;
}

export const reservations = {
  /**
   * Entre en fin de file. Refus (`ApiError`, `code` et `message` du serveur) : 404 `not-found`, 400 `unavailable`,
   * `own-rental`, `already`, `not-needed`, `limit`.
   */
  async reserve(filmId: number): Promise<{ rank: number }> {
    return request(`/api/reservations/${filmId}`, { method: 'POST' });
  },

  /** Quitte la file ou rend l'exemplaire tenu ; idempotent. */
  async cancel(filmId: number): Promise<{ ok: boolean }> {
    return request(`/api/reservations/${filmId}`, { method: 'DELETE' });
  },

  async list(): Promise<ReservationItem[]> {
    const r = await request<{ items: ReservationItem[] }>('/api/me/reservations');
    return r.items;
  },
};

// --- Le Hess Quizz (types recopiés de lib/quiz.ts : le frontend n'importe rien de lib/) ---------------------------------

export type QuizKind = 'personnage' | 'acteur' | 'image' | 'realisateur' | 'annee';

export interface QuizQuestion {
  id: number;
  kind: QuizKind;
  intro: string | null;
  prompt: string;
  choices: string[];
  /** Secondes restantes selon le serveur : le compte à rebours part de là, jamais d'une date absolue. */
  secondsLeft: number;
  hasImage: boolean;
  /** Le rang de la question dans sa partie (1 à `of`). */
  position: number;
  of: number;
}

export type QuizExpired = { intro: string | null; prompt: string; answer: string };

export type QuizGameOutcome = { correct: number; of: number; reward: number; credited: number };

export type QuizGameProgress = { id: number; asked: number; correct: number; of: number };

export type QuizStatusResponse = (
  | { kind: 'quiz'; game: QuizGameProgress | null; open: QuizQuestion | null }
  | { kind: 'coup-de-pouce'; amount: number }
  | { kind: 'ferme'; reason: 'credits' | 'jour' | 'semaine' | 'plafond' | 'aucun-film' }
) & { gamesLeftThisWeek: number; expired: QuizExpired | null; finished: QuizGameOutcome | null };

export interface QuizAnswer {
  outcome: 'juste' | 'faux' | 'temps';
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
  next: QuizStatusResponse;
}

export const quiz = {
  async status(): Promise<QuizStatusResponse> {
    return request('/api/me/quiz');
  },

  /** Ouvre une question (ou rend celle qui est déjà ouverte). Refus : 409 `closed`. */
  async ask(): Promise<QuizQuestion> {
    return request('/api/me/quiz', { method: 'POST' });
  },

  /** `null` = temps écoulé. Idempotent côté serveur : une seconde réponse rend le même résultat. */
  async answer(id: number, choice: number | null): Promise<QuizAnswer> {
    return request(`/api/me/quiz/${id}/answer`, { method: 'POST', body: JSON.stringify({ choice }) });
  },

  /** L'adresse change une fois la question close, pour que le navigateur recharge l'image entière. */
  imageUrl(id: number, revealed: boolean): string {
    return `${API_BASE}/api/me/quiz/${id}/image${revealed ? '?revele=1' : ''}`;
  },

  async claimStarter(): Promise<{ given: number; newBalance: number }> {
    return request('/api/me/quiz/coup-de-pouce', { method: 'POST' });
  },
};

export const me = {
  async get(): Promise<MeResponse> {
    return request('/api/me');
  },

  async getNotifications(): Promise<{ notifications: ApiReturnRequest[] }> {
    return request('/api/me/notifications');
  },

  // Les avis non vus du compte (commande disponible, réservation prête…) ; la borne les affiche puis les marque vus.
  async getNotices(): Promise<{ notices: ApiNotice[] }> {
    return request('/api/me/notices');
  },

  async markNoticeSeen(id: number): Promise<{ ok: boolean }> {
    return request(`/api/me/notices/${id}/seen`, { method: 'POST' });
  },

  async getWeeklyBonus(): Promise<WeeklyBonusStatus> {
    return request('/api/me/weekly-bonus');
  },

  async claimWeeklyBonus(): Promise<{ credits_awarded: number; new_balance: number }> {
    return request('/api/me/weekly-bonus', { method: 'POST' });
  },

  // Le réglage « Version préférée » de « Mon compte » ; null = « Automatique ». Les deux champs nommés partent, null
  // compris : le serveur refuse un seul des deux. La réponse dit ce qui est enregistré.
  async setVersionPref(pref: VersionChoice | null): Promise<{ version_pref: VersionChoice | null }> {
    return request('/api/me/version', {
      method: 'PATCH',
      body: JSON.stringify({ audio: pref?.audio ?? null, subtitle: pref?.subtitle ?? null }),
    });
  },

  // La teinte des mains du visiteur (1 à 6). La réponse dit ce qui est enregistré.
  async setHandTone(tone: HandTone): Promise<{ hand_tone: HandTone }> {
    return request('/api/me/hands', {
      method: 'PATCH',
      body: JSON.stringify({ tone }),
    });
  },
};

// ============ BOARD ============

export interface ApiBoardNote {
  id: number;
  user_id: number;
  content: string;
  color: 'yellow' | 'pink' | 'blue' | 'green';
  grid_row: number;
  grid_col: number;
  created_at: string;
  username: string;
}

export interface BoardCapacity {
  total: number;
  used: number;
}

export const board = {
  async getAll(): Promise<{ notes: ApiBoardNote[]; capacity: BoardCapacity }> {
    return request('/api/board');
  },

  async create(content: string, color: string, gridRow?: number, gridCol?: number): Promise<{ note: ApiBoardNote }> {
    return request('/api/board', {
      method: 'POST',
      body: JSON.stringify({ content, color, grid_row: gridRow, grid_col: gridCol }),
    });
  },

  async delete(noteId: number): Promise<void> {
    await request(`/api/board/${noteId}`, { method: 'DELETE' });
  },
};

// ============ CAST SESSIONS ============

export const castSessions = {
  // La durée est facultative : quand le téléphone ne la connaît pas (0, absente), le serveur prend celle
  // du film. `session` vaut null sans location active.
  async create(filmId: number, currentPosition: number, durationSeconds?: number): Promise<{ session: unknown }> {
    return request('/api/cast-sessions', {
      method: 'POST',
      body: JSON.stringify({ filmId, currentPosition, durationSeconds }),
    });
  },

  async updatePosition(filmId: number, currentPosition: number, durationSeconds?: number): Promise<{ ok: boolean }> {
    return request('/api/cast-sessions', {
      method: 'PATCH',
      body: JSON.stringify({ filmId, currentPosition, durationSeconds }),
    });
  },

  // `finished` : le téléphone a vu le film se terminer sur la TV (la location est notée vue) ; sans lui,
  // c'est un arrêt en cours de film, et `position` dit où.
  async end(filmId: number, opts?: { position?: number; finished?: boolean }): Promise<{ ok: boolean }> {
    return request('/api/cast-sessions', {
      method: 'DELETE',
      body: JSON.stringify({ filmId, currentPosition: opts?.position, finished: opts?.finished }),
    });
  },
};

// ============ PLAYBACK FAILURES ============

export const playbackFailures = {
  // Une lecture qui ne démarre pas laisse une trace côté serveur (quel film, quelle version, où). `keepalive` : l'envoi
  // survit à un onglet qui se ferme ou à un lecteur qui se démonte. Toute erreur est avalée — une trace perdue ne
  // dérange jamais le visiteur, qui a déjà assez de son film qui ne démarre pas.
  async report(failure: PlaybackFailure): Promise<void> {
    const { filmId, audio, subtitle, place, kind, position } = failure;
    try {
      await request('/api/playback-failures', {
        method: 'POST',
        keepalive: true,
        // Les six champs nommés, jamais l'objet reçu tel quel : rien d'autre (une adresse de diffusion, par exemple)
        // ne part, même si l'appelant en porte une.
        body: JSON.stringify({ filmId, audio, subtitle, place, kind, position }),
      });
    } catch {
      // volontairement muet
    }
  },
};

// ============ ADMIN ============

export interface AdminStats {
  totalUsers: number;
  totalFilms: number;
  availableFilms: number;
  activeRentals: number;
  totalRentals: number;
  totalReviews: number;
  pendingRequests: number;
  filmsPerAisle: { aisle: string; count: number }[];
  recentRentals: { day: string; count: number }[];
  topRentedFilms: { title: string; rental_count: number }[];
}

export interface TranscodeStatus {
  id: number;
  title: string;
  transcode_status: string | null;
  transcode_progress: number;
  transcode_error: string | null;
  radarr_vo_id: number | null;
  radarr_vf_id: number | null;
  radarr_id: number | null;
  file_path_vo_transcoded: string | null;
  file_path_vf_transcoded: string | null;
  is_available: boolean;
}

export interface FilmRequestWithUser extends ApiFilmRequest {
  username: string;
  /** Nombre de demandeurs de ce film. */
  requesters: number;
  /** Date de la première demande. */
  first_at: string;
}

/** Ligne de la file d'administration (`GET /api/admin/requests`) : la forme de la télé et de `/admin`, plus les demandeurs. */
export type ApiAdminRequest = FilmRequestWithUser;

export const admin = {
  async getStats(): Promise<AdminStats> {
    return request('/api/admin/stats');
  },

  async getAllFilms(): Promise<ApiFilm[]> {
    return request('/api/films?all=true');
  },

  async getRequests(status?: string): Promise<ApiAdminRequest[]> {
    const url = status ? `/api/admin/requests?status=${status}` : '/api/admin/requests';
    return request(url);
  },

  async updateRequestStatus(requestId: number, status: 'approved' | 'rejected' | 'added', adminNote?: string): Promise<void> {
    await request(`/api/admin/requests/${requestId}`, {
      method: 'PATCH',
      body: JSON.stringify({ status, admin_note: adminNote }),
    });
  },

  /**
   * Accepter : ajoute le film et lance son téléchargement (`downloadStarted` faux si rien n'était à lancer : film déjà en
   * préparation ou prêt). 409 `not-pending` si déjà traitée, 502 si TMDB ne répond pas.
   */
  async acceptRequest(requestId: number): Promise<{ filmId: number; downloadError: string | null; downloadStarted: boolean }> {
    return request(`/api/admin/requests/${requestId}`, {
      method: 'PATCH',
      body: JSON.stringify({ status: 'added' }),
    });
  },

  /** Refuser pour tous les demandeurs ; la raison est coupée à 300 caractères côté serveur. */
  async rejectRequest(requestId: number, reason: string): Promise<{ notified: number }> {
    return request(`/api/admin/requests/${requestId}`, {
      method: 'PATCH',
      body: JSON.stringify({ status: 'rejected', admin_note: reason }),
    });
  },

  async addFilm(tmdbId: number): Promise<{ film: ApiFilm }> {
    return request('/api/admin/films', {
      method: 'POST',
      body: JSON.stringify({ tmdb_id: tmdbId }),
    });
  },

  async setFilmAvailability(filmId: number, available: boolean): Promise<void> {
    await request(`/api/admin/films/${filmId}/availability`, {
      method: 'PATCH',
      body: JSON.stringify({ available }),
    });
  },

  async downloadFilm(filmId: number): Promise<{ film: ApiFilm }> {
    return request(`/api/admin/films/${filmId}/download`, {
      method: 'POST',
    });
  },

  async setFilmAisle(filmId: number, updates: { aisle?: string | null; is_nouveaute?: boolean; stock?: number }): Promise<void> {
    await request(`/api/admin/films/${filmId}/aisle`, {
      method: 'PATCH',
      body: JSON.stringify(updates),
    });
  },

  async getTranscodeStatus(): Promise<TranscodeStatus[]> {
    return request('/api/admin/films/status');
  },
};

// Export par défaut
export const api = {
  auth,
  rentals,
  reviews,
  films,
  genres,
  me,
  filmRequests,
  board,
  admin,
  castSessions,
  playbackFailures,
};

export default api;
