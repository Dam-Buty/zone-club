// La page « Administration » de la borne (spec 2026-11-30-borne-commandes-reservations, § 7) : la logique pure de
// KioskAdmin, KioskAdminRequests et KioskAdminFilms — onglets, tableau de bord, file des demandes, accepter, refuser,
// liste et fiche des films.
//
// Chargé tel quel par Node dans les tests : imports de valeur relatifs avec l'extension `.ts`.

import type { AdminStats, ApiAdminRequest, ApiFilm, TranscodeStatus } from '../../api';
import type { AisleType } from '../../types';
import { AISLES_ORDER } from '../minitel/shared.ts';
import { tabLabel } from './kiosk-logic.ts';

/** Les textes de la page, mot pour mot. `{erreur}` : le message de Radarr. */
export const ADMIN_TEXTS = {
  /** La ligne de « Mon compte » qui ouvre la page (comptes administrateurs seulement). */
  ligne: 'Administration',
  titre: 'Administration',
  chargement: 'Chargement…',
  statsErreur: 'Le tableau de bord ne se charge pas. Réessayez plus tard.',
  demandesErreur: 'Les demandes ne se chargent pas. Réessayez plus tard.',
  demandesVide: 'Aucune demande.',
  accepter: 'Accepter',
  accepterEnCours: 'Ajout…',
  refuser: 'Refuser',
  refuserEnCours: 'Refus…',
  raison: 'Raison du refus',
  confirmer: 'Confirmer le refus',
  annuler: 'Annuler',
  raisonVide: 'Écrivez la raison : elle est envoyée aux demandeurs.',
  accepte: 'Ajouté au catalogue, téléchargement lancé.',
  /** « Accepter » sur un film que rien ne restait à télécharger (déjà demandé à Radarr, déjà transcodé, déjà visible). */
  accepteDejaPrepare: 'Ajouté au catalogue : le film était déjà en préparation ou prêt.',
  accepteSansTelechargement: 'Ajouté au catalogue, mais le téléchargement n\'est pas parti : {erreur}',
  relancer: 'Relancer le téléchargement',
  relancerEnCours: 'Relance…',
  echec: 'L\'action n\'a pas abouti. Réessayez dans un instant.',
} as const;

export type AdminTab = 'tableau' | 'demandes' | 'films' | 'ajouter';

/** Les onglets, dans l'ordre. « Films » et « Ajouter » arrivent avec les tâches 7 et 8 du plan. */
export const ADMIN_TABS: readonly { id: AdminTab; label: string }[] = [
  { id: 'tableau', label: 'Tableau de bord' },
  { id: 'demandes', label: 'Demandes' },
  { id: 'films', label: 'Films' },
  { id: 'ajouter', label: 'Ajouter' },
];

/**
 * Le tableau de bord : quatre lignes, dans l'ordre de la spec (§ 7.2). `hot` : la pastille orange, sur les demandes en
 * attente quand il y en a.
 */
export function adminStatsRows(
  s: Pick<AdminStats, 'totalUsers' | 'totalFilms' | 'availableFilms' | 'activeRentals' | 'pendingRequests'>,
): { label: string; value: string; hot: boolean }[] {
  return [
    { label: 'Membres', value: String(s.totalUsers), hot: false },
    { label: 'Films disponibles', value: `${s.availableFilms} / ${s.totalFilms}`, hot: false },
    { label: 'Locations en cours', value: String(s.activeRentals), hot: false },
    { label: 'Demandes en attente', value: String(s.pendingRequests), hot: s.pendingRequests > 0 },
  ];
}

const STATUS_RANK: Record<string, number> = { pending: 0, approved: 1 };

/**
 * La file des demandes : en attente d'abord, puis acceptées, puis les autres (ajoutées, refusées) ; dans chaque groupe,
 * la première demande la plus ancienne d'abord, l'identifiant départageant deux dates égales. Rend une copie.
 */
export function sortAdminRequests<T extends Pick<ApiAdminRequest, 'id' | 'status' | 'first_at'>>(rows: readonly T[]): T[] {
  return rows.slice().sort((a, b) =>
    (STATUS_RANK[a.status] ?? 2) - (STATUS_RANK[b.status] ?? 2) ||
    (a.first_at < b.first_at ? -1 : a.first_at > b.first_at ? 1 : 0) ||
    a.id - b.id);
}

const STATUS_LABELS: Record<ApiAdminRequest['status'], string> = {
  pending: 'En attente',
  approved: 'Acceptée',
  added: 'Ajoutée au catalogue',
  rejected: 'Refusée',
};

/** Le statut en toutes lettres, la raison d'un refus, et si « Accepter » / « Refuser » s'offrent (en attente ou acceptée). */
export function adminRequestStatus(r: Pick<ApiAdminRequest, 'status' | 'admin_note'>): { label: string; reason: string | null; decide: boolean } {
  return {
    label: STATUS_LABELS[r.status],
    reason: r.status === 'rejected' ? r.admin_note || null : null,
    decide: r.status === 'pending' || r.status === 'approved',
  };
}

/** « 1 demandeur », « 3 demandeurs ». */
export function requestersLabel(n: number): string {
  return `${n} demandeur${n > 1 ? 's' : ''}`;
}

/**
 * « Première demande le 30 novembre ». SQLite écrit `AAAA-MM-JJ HH:MM:SS` en UTC, sans fuseau : lue comme telle, puis
 * dite à l'heure de l'appareil. Une date illisible rend null (la ligne ne s'affiche pas). `timeZone` ne sert qu'aux tests.
 */
export function firstRequestLabel(firstAt: string, timeZone?: string): string | null {
  const ms = Date.parse(`${firstAt.replace(' ', 'T')}Z`);
  if (Number.isNaN(ms)) return null;
  return `Première demande le ${new Date(ms).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', timeZone })}`;
}

/**
 * Ce que dit l'écran après « Accepter » ou une relance. `ok` : vert (role="status") ; un téléchargement pas parti est un
 * échec (orange, role="alert") et offre sa relance. Sans erreur ni téléchargement lancé (`downloadStarted` faux : le
 * film était déjà en préparation ou prêt), l'écran ne parle pas de téléchargement.
 */
export function acceptOutcome(res: { filmId: number; downloadError: string | null; downloadStarted: boolean }): { text: string; ok: boolean; retryFilmId: number | null } {
  if (res.downloadError === null) {
    return { text: res.downloadStarted ? ADMIN_TEXTS.accepte : ADMIN_TEXTS.accepteDejaPrepare, ok: true, retryFilmId: null };
  }
  return {
    text: ADMIN_TEXTS.accepteSansTelechargement.replace('{erreur}', () => res.downloadError as string),
    ok: false,
    retryFilmId: res.filmId,
  };
}

/**
 * Une décision réussie appliquée à sa carte tout de suite (Accepter / Refuser disparaissent), avant que la relecture de
 * la liste n'arrive. Rend une copie ; une carte inconnue ne change rien.
 */
export function applyDecision<T extends Pick<ApiAdminRequest, 'id' | 'status' | 'admin_note'>>(
  rows: readonly T[],
  id: number,
  decision: { status: 'added' } | { status: 'rejected'; admin_note: string },
): T[] {
  return rows.map((r) => (r.id === id ? { ...r, ...decision } : r));
}

/** La raison d'un refus : obligatoire dans la borne, 300 caractères au plus (la route coupe au même endroit). */
export const REJECT_REASON_MAX = 300;

/** Le message d'une raison absente, ou null si elle peut partir. */
export function rejectReasonError(reason: string): string | null {
  return reason.trim() === '' ? ADMIN_TEXTS.raisonVide : null;
}

/** La raison coupée à la limite (un collage trop long ne passe pas en entier). */
export function clampReason(reason: string): string {
  return reason.slice(0, REJECT_REASON_MAX);
}

/** Le compteur sous le champ : « 42 / 300 ». */
export function reasonCounter(reason: string): string {
  return `${reason.length} / ${REJECT_REASON_MAX}`;
}

/** « Refusé. 2 demandeurs prévenus dans la borne. » */
export function rejectOutcome(notified: number): string {
  const s = notified > 1 ? 's' : '';
  return `Refusé. ${notified} demandeur${s} prévenu${s} dans la borne.`;
}

/**
 * Un refus du serveur (ApiError : `status`, `code`, message en français) ou une panne de liaison : le message se dit tel
 * quel. Demande déjà traitée (409) ou inconnue (404) → la liste se relit, pour montrer son vrai statut. Droits perdus
 * (401, 403) → le compte se relit : sans droits, la page se ferme.
 */
export function adminFailure(error: unknown): { text: string; reload: boolean; recheck: boolean } {
  const e = (error ?? {}) as { status?: unknown; message?: unknown };
  const text = typeof e.message === 'string' && e.message !== '' ? e.message : ADMIN_TEXTS.echec;
  return { text, reload: e.status === 409 || e.status === 404, recheck: e.status === 401 || e.status === 403 };
}

// ===== L'onglet « Films » (§ 7.2, point 3) =====

/** Les textes de l'onglet, mot pour mot. */
export const ADMIN_FILMS_TEXTS = {
  recherche: 'Titre du film',
  rayon: 'Rayon',
  tousLesRayons: 'Tous les rayons',
  filtres: 'Filtrer les films',
  filmsErreur: 'Les films ne se chargent pas. Réessayez plus tard.',
  filmsVide: 'Aucun film.',
  aucun: 'Aucun film ne correspond.',
  plus: 'Afficher plus',
  retour: 'Retour à la liste',
  preparation: 'Préparation',
  nouveaute: 'Nouveauté',
  visible: 'Visible',
  telecharger: 'Télécharger',
  telechargerEnCours: 'Lancement…',
  relancer: ADMIN_TEXTS.relancer,
  relancerEnCours: ADMIN_TEXTS.relancerEnCours,
  telechargementLance: 'Téléchargement lancé.',
  invisible: 'Invisible',
  /** Premier appui sur « Visible » pour un film qui n'est pas « Prêt » : le second appui envoie. */
  pasPret:
    "Ce film n'est pas encore prêt : il sera visible dans les rayons mais ne pourra pas être loué. Ses demandeurs seront prévenus quand il sera prêt. Appuyez de nouveau pour confirmer.",
} as const;

export type AdminFilmFilter = 'tous' | 'visibles' | 'invisibles' | 'preparation' | 'erreur';

/** Les filtres d'état, dans l'ordre ; « Tous » par défaut. */
export const ADMIN_FILM_FILTERS: readonly { id: AdminFilmFilter; label: string }[] = [
  { id: 'tous', label: 'Tous' },
  { id: 'visibles', label: 'Visibles' },
  { id: 'invisibles', label: 'Invisibles' },
  { id: 'preparation', label: 'En préparation' },
  { id: 'erreur', label: 'En erreur' },
];

/** Le filtre de rayon : un des 12 rayons, ou tous. */
export type AdminAisleFilter = AisleType | 'tous';

/** Une page de la liste : un téléphone ne rend pas des centaines de lignes d'un coup. */
export const ADMIN_FILMS_PAGE = 30;

/**
 * Les 12 rayons physiques, dans l'ordre du Minitel, nommés comme dans la borne. « Nouveautés » n'en est pas un : c'est la
 * bascule « Nouveauté » de la fiche.
 */
export function adminAisleOptions(): { id: AisleType; label: string }[] {
  return AISLES_ORDER.filter((a) => a !== 'nouveautes').map((id) => ({ id, label: tabLabel(id) }));
}

/** Le relevé de préparation, rangé par film. Un film absent du relevé n'a jamais été demandé à Radarr. */
export function indexStatuses(list: readonly TranscodeStatus[]): Map<number, TranscodeStatus> {
  return new Map(list.map((s) => [s.id, s]));
}

export type PreparationKind = 'absent' | 'attente' | 'conversion' | 'pret' | 'erreur' | 'refusee';

/** Les étapes de lib/media/process-film.ts une fois le fichier arrivé : la conversion a commencé. */
const CONVERSION_STEPS = new Set(['probing', 'transcoding_remote', 'muxing', 'subtitles']);

/**
 * Où en est la préparation d'un film. `absent` : pas dans le relevé (jamais demandé). Statut vide ou `pending` sans
 * progression : demandé, le fichier n'est pas encore là. `qc_failed` / `rejected_release` : la version téléchargée a été
 * refusée par le contrôle qualité.
 */
export function preparationKind(s: TranscodeStatus | undefined): PreparationKind {
  if (!s) return 'absent';
  switch (s.transcode_status) {
    case 'done':
      return 'pret';
    case 'error':
      return 'erreur';
    case 'qc_failed':
    case 'rejected_release':
      return 'refusee';
  }
  if (s.transcode_progress > 0 || CONVERSION_STEPS.has(s.transcode_status ?? '')) return 'conversion';
  return 'attente';
}

function errorDetail(message: string | null): string {
  const text = message?.trim();
  return text ? text : 'sans détail';
}

/** L'état de préparation en toutes lettres. */
export function preparationLabel(s: TranscodeStatus | undefined): string {
  switch (preparationKind(s)) {
    case 'absent':
      return 'Pas encore demandé';
    case 'pret':
      return 'Prêt';
    case 'attente':
      return 'En attente du téléchargement';
    case 'conversion': {
      const p = Math.min(100, Math.max(0, Math.round(s?.transcode_progress ?? 0)));
      return `Conversion : ${p} %`;
    }
    case 'erreur':
      return `Erreur : ${errorDetail(s?.transcode_error ?? null)}`;
    case 'refusee':
      return `Version refusée : ${errorDetail(s?.transcode_error ?? null)}`;
  }
}

/** Une recherche sans casse ni accents (« ete » trouve « Été meurtrier »). */
function fold(text: string): string {
  return text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
}

/** Les colonnes de préparation que porte aussi la ligne complète de `/api/films?all=true`. */
type PreparationColumns = Partial<
  Pick<ApiFilm, 'radarr_id' | 'transcode_status' | 'transcode_progress' | 'transcode_error' | 'file_path_vo_transcoded' | 'file_path_vf_transcoded'>
>;

type AdminFilmRow = Pick<ApiFilm, 'id' | 'title' | 'aisle' | 'is_available'> & Partial<Pick<ApiFilm, 'title_original'>> & PreparationColumns;

/**
 * L'état de préparation d'un film : le relevé quand il le connaît, sinon la ligne du film elle-même. Le relevé ne
 * contient que les films qui ont un `radarr_id` : un film qui a une version transcodée sans passer par Radarr est
 * « Prêt », un film demandé que le relevé n'a pas encore vu suit sa propre ligne, les autres n'ont jamais été demandés.
 */
export function effectiveStatus(film: Pick<ApiFilm, 'id' | 'title' | 'is_available'> & PreparationColumns, status: TranscodeStatus | undefined): TranscodeStatus | undefined {
  if (status) return status;
  const transcoded = !!(film.file_path_vo_transcoded || film.file_path_vf_transcoded);
  if (!transcoded && film.radarr_id == null && !film.transcode_status) return undefined;
  return {
    id: film.id,
    title: film.title,
    transcode_status: transcoded ? 'done' : film.transcode_status ?? null,
    transcode_progress: transcoded ? 100 : film.transcode_progress ?? 0,
    transcode_error: film.transcode_error ?? null,
    radarr_vo_id: null,
    radarr_vf_id: null,
    radarr_id: film.radarr_id ?? null,
    file_path_vo_transcoded: film.file_path_vo_transcoded ?? null,
    file_path_vf_transcoded: film.file_path_vf_transcoded ?? null,
    is_available: film.is_available,
  };
}

/**
 * La visibilité du relevé l'emporte sur celle lue à l'ouverture : la fin de la préparation rend un film visible côté
 * serveur, la liste et la fiche doivent le montrer. Une ligne inchangée garde son identité ; rend une copie.
 */
export function withStatusVisibility<T extends Pick<ApiFilm, 'id' | 'is_available'>>(films: readonly T[], statuses: ReadonlyMap<number, TranscodeStatus>): T[] {
  return films.map((f) => {
    const s = statuses.get(f.id);
    return s && s.is_available !== f.is_available ? { ...f, is_available: s.is_available } : f;
  });
}

/**
 * La liste filtrée et triée par titre : la recherche (titre ou titre original), le rayon et l'état se cumulent.
 * « En préparation » : demandé, pas encore prêt ni en échec ; « En erreur » : erreur ou version refusée. Rend une copie.
 */
export function filterAdminFilms<T extends AdminFilmRow>(
  films: readonly T[],
  statuses: ReadonlyMap<number, TranscodeStatus>,
  opts: { query: string; aisle: AdminAisleFilter; filter: AdminFilmFilter },
): T[] {
  const q = fold(opts.query.trim());
  return films
    .filter((f) => {
      if (q && !fold(f.title).includes(q) && !(f.title_original && fold(f.title_original).includes(q))) return false;
      if (opts.aisle !== 'tous' && f.aisle !== opts.aisle) return false;
      switch (opts.filter) {
        case 'visibles':
          return f.is_available;
        case 'invisibles':
          return !f.is_available;
        case 'preparation': {
          const kind = preparationKind(effectiveStatus(f, statuses.get(f.id)));
          return kind === 'attente' || kind === 'conversion';
        }
        case 'erreur': {
          const kind = preparationKind(effectiveStatus(f, statuses.get(f.id)));
          return kind === 'erreur' || kind === 'refusee';
        }
        default:
          return true;
      }
    })
    .sort((a, b) => a.title.localeCompare(b.title, 'fr', { sensitivity: 'base' }) || a.id - b.id);
}

/**
 * Le bouton de téléchargement selon l'état : « Télécharger » pour un film jamais demandé, « Relancer le
 * téléchargement » après une erreur ou une version refusée, rien sinon — relancer un film en cours ou prêt ferait
 * repartir une recherche Radarr (`addMovie`).
 */
export function downloadLabel(kind: PreparationKind): string | null {
  if (kind === 'absent') return ADMIN_FILMS_TEXTS.telecharger;
  if (kind === 'erreur' || kind === 'refusee') return ADMIN_FILMS_TEXTS.relancer;
  return null;
}

/**
 * Un appui sur « Visible ». Rendre invisible, ou visible un film « Prêt » : envoyé tout de suite. Rendre visible un film
 * qui n'est pas prêt : le premier appui demande confirmation (`confirm`, avec `pasPret`), le second (`armed`) envoie.
 */
export function visibilityStep(kind: PreparationKind, isAvailable: boolean, armed: boolean): 'send' | 'confirm' {
  if (isAvailable || kind === 'pret' || armed) return 'send';
  return 'confirm';
}

/** Une modification réussie appliquée à sa ligne tout de suite, sans relire la liste. Rend une copie. */
export function applyFilmPatch<T extends Pick<ApiFilm, 'id'>>(films: readonly T[], id: number, patch: Partial<T>): T[] {
  return films.map((f) => (f.id === id ? { ...f, ...patch } : f));
}

// ===== L'onglet « Ajouter » (§ 7.2, point 4) =====

/** Les textes de l'onglet, mot pour mot ; les messages de réussite et d'échec sont ceux d'« Accepter » (ADMIN_TEXTS). */
export const ADMIN_ADD_TEXTS = {
  ajouter: 'Ajouter et télécharger',
  ajouterEnCours: 'Ajout…',
  deja: 'Déjà au catalogue',
} as const;

/** Un résultat TMDB : déjà au catalogue (le suivi le dit, ou il vient d'y entrer) → une étiquette ; sinon le bouton. */
export function adminAddRowKind(filmId: number | null, addedHere: boolean): 'deja' | 'ajouter' {
  return filmId !== null || addedHere ? 'deja' : 'ajouter';
}

/**
 * Un refus de `POST /api/admin/films` : « Ce film est déjà dans le catalogue » (400) → la ligne passe à « Déjà au
 * catalogue » ; tout autre refus (TMDB en panne, droits perdus…) se dit tel quel, en orange.
 */
export function addFilmFailure(error: unknown): { kind: 'deja' } | { kind: 'erreur'; text: string; recheck: boolean } {
  const { text, recheck } = adminFailure(error);
  const status = ((error ?? {}) as { status?: unknown }).status;
  if (status === 400 && /déjà dans le catalogue/i.test(text)) return { kind: 'deja' };
  return { kind: 'erreur', text, recheck };
}
