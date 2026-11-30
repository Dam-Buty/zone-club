// Commander un film absent depuis la recherche de la borne (spec 2026-11-30-borne-commandes-reservations, § 5) : la
// logique pure de l'écran KioskOrder — textes, bouton de chaque résultat, suite de chaque refus du serveur.

import type { ApiMyRequest, ApiRequestState } from '../../api';

/** Les textes de l'écran de commande, mot pour mot. `{q}` : le texte cherché ; `{titre}` : le titre du film. */
export const ORDER_TEXTS = {
  titre: 'Commander un film',
  aide: 'Tapez le titre du film que vous voulez voir arriver au vidéoclub.',
  recherche: 'Recherche…',
  aucun: 'Aucun film trouvé pour « {q} ».',
  erreur: 'La recherche ne répond pas. Réessayez dans un instant.',
  voir: 'Voir la fiche',
  commande: 'Déjà commandé par vous',
  rejoindre: 'Déjà commandé — me prévenir aussi',
  commander: 'Commander',
  confirmerTitre: 'Commander « {titre} » ?',
  confirmerTexte: 'Le vidéoclub va le chercher. Vous serez prévenu ici, dans la borne, quand il sera arrivé. La commande ne coûte aucun crédit.',
  okTitre: 'C\'est noté',
  okTexte: 'Vous serez prévenu ici, dans la borne, quand « {titre} » sera arrivé.',
  limite: 'Vous avez déjà 5 commandes en attente. Attendez qu\'une arrive avant d\'en passer une autre.',
  echec: 'La commande n\'est pas partie. Réessayez dans un instant.',
} as const;

export type OrderTextKey = keyof typeof ORDER_TEXTS;

/**
 * Un texte de ORDER_TEXTS, ses marques remplacées. Un seul passage sur le modèle : une valeur qui contiendrait elle-même
 * `{q}` ou `{titre}` (un titre de film) n'est pas relue.
 */
export function orderText(key: OrderTextKey, vars: { q?: string; titre?: string } = {}): string {
  return ORDER_TEXTS[key].replace(/\{(q|titre)\}/g, (mark, name: 'q' | 'titre') => vars[name] ?? mark);
}

/** Attente après la dernière frappe avant d'interroger TMDB. */
export const ORDER_SEARCH_DEBOUNCE_MS = 400;
/** Résultats TMDB montrés au plus (le suivi du serveur en accepte 20). */
export const ORDER_MAX_RESULTS = 6;

/** Ce que la borne sait d'un résultat TMDB : la forme de `GET /api/requests/lookup`. */
export interface OrderRowState {
  /** Le film au catalogue (`films.id`), s'il y est. */
  filmId: number | null;
  /** Visible au catalogue : il se loue déjà. */
  available: boolean;
  /** Une commande existe pour ce film. */
  requested: boolean;
  /** Ce compte est parmi ses demandeurs. */
  mine: boolean;
}

export type OrderRowAction = 'voir' | 'commande' | 'rejoindre' | 'commander';

/**
 * Le bouton d'un résultat, dans l'ordre des contrôles du serveur (requestFilm) : visible au catalogue → sa fiche ;
 * déjà demandé par ce compte → une étiquette, sans action ; commandé par un autre, ou au catalogue sans être encore
 * visible (sa préparation est en cours) → le rejoindre ; sinon → le commander.
 */
export function orderRowAction(r: OrderRowState): OrderRowAction {
  if (r.available && r.filmId !== null) return 'voir';
  if (r.mine) return 'commande';
  if (r.requested || r.filmId !== null) return 'rejoindre';
  return 'commander';
}

/**
 * L'état d'un résultat. Le suivi du serveur fait foi quand il est là ; sans lui (visiteur pas connecté, suivi en échec)
 * la borne sait au moins si le film est dans son catalogue (`local` : son identifiant, et s'il est visible).
 * `orderedHere` : commandé (ou rejoint) depuis cet écran — à moi, sans attendre un nouveau suivi.
 */
export function orderRowState(
  lookup: OrderRowState | undefined,
  local: { filmId: number; available: boolean } | null,
  orderedHere: boolean,
): OrderRowState {
  const base: OrderRowState = lookup ?? { filmId: local?.filmId ?? null, available: local?.available ?? false, requested: false, mine: false };
  return orderedHere ? { ...base, requested: true, mine: true } : base;
}

export type OrderFailure =
  | { kind: 'open-film'; filmId: number }
  | { kind: 'mine' }
  | { kind: 'limit' }
  | { kind: 'auth' }
  | { kind: 'echec' };

/** Le film est au vidéoclub (le serveur le dit) mais pas encore dans le catalogue que la borne a chargé. */
export const ORDER_FILM_PENDING = 'Le film est bien au vidéoclub, mais la borne n\'a pas encore sa fiche. Réessayez dans un instant.';

/**
 * Ouvrir la fiche d'un film désigné par son identifiant (« Voir la fiche », refus `in-catalogue`) : jamais la fiche d'un
 * autre film. Présent au catalogue de la borne → l'ouvrir ; absent → recharger le catalogue d'abord ; toujours absent
 * après le rechargement (ou rechargement en échec) → le message ORDER_FILM_PENDING.
 */
export function openFilmStep(present: boolean, reloaded: boolean): 'open' | 'reload' | 'missing' {
  if (present) return 'open';
  return reloaded ? 'missing' : 'reload';
}

/**
 * La suite d'un refus de `POST /api/requests` (erreur ApiError : `status`, `code`, `filmId`) : le film est arrivé entre
 * temps → sa fiche ; déjà demandé → la ligne le dit ; limite → le message de la limite ; session perdue → la connexion ;
 * tout le reste (panne de liaison comprise) → le message d'échec.
 */
export function orderFailure(error: unknown): OrderFailure {
  const e = (error ?? {}) as { status?: unknown; code?: unknown; filmId?: unknown };
  if (e.code === 'in-catalogue' && typeof e.filmId === 'number') return { kind: 'open-film', filmId: e.filmId };
  if (e.code === 'already-mine') return { kind: 'mine' };
  if (e.code === 'limit') return { kind: 'limit' };
  if (e.status === 401) return { kind: 'auth' };
  return { kind: 'echec' };
}

/** Les textes de « Mes commandes » (« Mon compte »), mot pour mot. */
export const MY_ORDERS_TEXTS = {
  titre: 'Mes commandes',
  vide: 'Aucune commande en cours. Un film manque ? Cherchez-le, puis « Le commander ».',
  erreur: 'Vos commandes ne se chargent pas. Réessayez plus tard.',
} as const;

const MY_ORDER_STATES: Record<ApiRequestState, string> = {
  'en-attente': 'En attente',
  'en-preparation': 'Acceptée, en préparation',
  disponible: 'Disponible',
  refusee: 'Refusée',
};

/**
 * Une ligne de « Mes commandes » : l'état en toutes lettres, la raison d'un refus, et si « Voir la fiche » s'offre
 * (disponible ET film retrouvé : sans lui il n'y a pas de fiche à ouvrir, jamais celle d'un autre film).
 */
export function myOrderLine(r: ApiMyRequest): { state: string; detail: string | null; voir: boolean } {
  return {
    state: MY_ORDER_STATES[r.state],
    detail: r.state === 'refusee' ? r.reason : null,
    voir: r.state === 'disponible' && r.filmId !== null,
  };
}
