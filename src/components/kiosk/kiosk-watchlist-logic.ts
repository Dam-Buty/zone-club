// Liste « À voir plus tard » de la borne (spec 2026-11-30-borne-commandes-reservations, § 6) : la logique pure de la
// ligne « MA LISTE » de l'ardoise, une étoile seule depuis le 01/12/2026 (décisions de Rusmir), et de la section de
// « Mon compte ».

/** Les textes de la liste, mot pour mot. */
export const WATCH_TEXTS = {
  /** Le mot posé à la verticale à gauche de l'étoile (Rusmir, 01/12/2026). */
  liste: 'LISTE',
  titre: 'À voir plus tard',
  vide: 'Votre liste est vide. Touchez l\'étoile d\'un film pour l\'y ranger.',
  plusDispo: 'Plus disponible',
  retirer: 'Retirer',
  erreurListe: 'Votre liste ne se charge pas. Réessayez plus tard.',
  erreurBascule: 'La liste n\'a pas pu être mise à jour. Réessayez dans un instant.',
} as const;

/** Le nom accessible de l'étoile : ce que fera l'appui (le mot « LISTE » visible ne le dit pas). */
export function watchLabel(inList: boolean): string {
  return inList ? 'Retirer de ma liste « À voir plus tard »' : 'Ajouter à ma liste « À voir plus tard »';
}

/** L'ensemble des films de la liste, ce film rangé (`inList`) ou retiré ; le même ensemble s'il n'y a rien à changer. */
export function withWatch(ids: ReadonlySet<number>, filmId: number, inList: boolean): Set<number> {
  if (ids.has(filmId) === inList) return ids as Set<number>;
  const next = new Set(ids);
  if (inList) next.add(filmId);
  else next.delete(filmId);
  return next;
}

/** Une bascule réussie : `seq` croît à chaque bascule, `account` est le compte pour lequel elle a été faite. */
export interface WatchOverride {
  account: number;
  filmId: number;
  inList: boolean;
  seq: number;
}

/**
 * Les films de la liste d'après la lecture du serveur, partie quand le compteur des bascules valait `since`. Une
 * bascule finie après ce départ (`seq > since`) n'y est peut-être pas encore : elle l'emporte. Seules celles de ce
 * compte comptent.
 */
export function mergeWatchIds(serverIds: readonly number[], overrides: Iterable<WatchOverride>, account: number, since: number): Set<number> {
  let ids = new Set(serverIds);
  for (const o of overrides) {
    if (o.account === account && o.seq > since) ids = withWatch(ids, o.filmId, o.inList);
  }
  return ids;
}

/** Ce que la section de « Mon compte » fait d'une ligne : s'ouvre-t-elle, et quelle étiquette porte-t-elle. */
export function watchRow(item: { available: boolean }): { opens: boolean; tag: string | null } {
  return item.available ? { opens: true, tag: null } : { opens: false, tag: WATCH_TEXTS.plusDispo };
}

/** La session a expiré (le serveur répond 401) : la borne redemande la connexion au lieu d'annoncer un échec. */
export function isSessionExpired(error: unknown): boolean {
  return typeof error === 'object' && error !== null && (error as { status?: unknown }).status === 401;
}

/**
 * Ce que rend une relecture de la liste : les films (`items`), un échec réel de la lecture (`failed`), ou une réponse
 * sans objet (`stale` : personne n'est connecté, ou elle est arrivée pour un autre compte que l'actuel).
 */
export type WatchRead<T> = { kind: 'items'; items: T[] } | { kind: 'failed' } | { kind: 'stale' };

/**
 * Ce que la section de « Mon compte » fait d'une relecture : ses lignes et son message d'échec, ou `null` pour ne rien
 * changer. Seul un échec réel affiche « Votre liste ne se charge pas » ; une réponse sans objet est ignorée.
 */
export function watchSectionUpdate<T>(read: WatchRead<T>): { items: T[] | null; failed: boolean } | null {
  if (read.kind === 'items') return { items: read.items, failed: false };
  if (read.kind === 'failed') return { items: null, failed: true };
  return null;
}

/** La cible d'un appui sur l'étoile, calculée à cet instant : rangé s'il n'y est pas, retiré sinon. */
export function watchTarget(ids: ReadonlySet<number>, filmId: number): boolean {
  return !ids.has(filmId);
}

/**
 * La reprise d'une bascule après une connexion demandée par un 401 : on rejoue seulement si le compte connecté à
 * l'arrivée est le même qu'au départ (quand celui-ci était connu) ; un autre compte ne reçoit pas la bascule du premier.
 */
export function shouldResumeAfterLogin(startAccount: number | null, arrivalAccount: number | null): boolean {
  if (arrivalAccount === null) return false;
  return startAccount === null || startAccount === arrivalAccount;
}

/** Une réponse arrivée pour un autre compte que l'actuel (ou plus personne) est sans objet : on l'ignore. */
export function isStaleRead(startAccount: number, currentAccount: number | null): boolean {
  return currentAccount !== startAccount;
}
