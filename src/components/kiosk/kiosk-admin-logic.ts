// La page « Administration » de la borne (spec 2026-11-30-borne-commandes-reservations, § 7) : la logique pure de
// KioskAdmin et KioskAdminRequests — onglets, tableau de bord, file des demandes, accepter, refuser.

import type { AdminStats, ApiAdminRequest } from '../../api';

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
 * échec (orange, role="alert") et offre sa relance.
 */
export function acceptOutcome(res: { filmId: number; downloadError: string | null }): { text: string; ok: boolean; retryFilmId: number | null } {
  if (res.downloadError === null) return { text: ADMIN_TEXTS.accepte, ok: true, retryFilmId: null };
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
