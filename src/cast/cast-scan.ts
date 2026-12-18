// Le défilement (avance et retour rapides) du Cast : les calculs purs, sans état (spec 2026-11-19, § 7.2 et « Résultats
// du 21/11/2026 — essai du défilement »).
//
// Le SDK de Google ne sait pas changer la vitesse de lecture sur la télé : défiler, c'est une suite de sauts, la télé restant
// en pause entre deux sauts. Chaque saut part à l'accusé du précédent et vaut vitesse × temps écoulé : mesuré sur la
// vraie télé, ~110 ms par accusé, soit une vitesse réelle de 2,00 et 4,00. La machine (cast-machine.ts) décide ; ce
// module ne fait que le cycle des touches et la longueur d'un saut.
//
// Aucun import de valeur : Node le charge tel quel dans les tests (tests/domain/cast-scan.test.mjs).

/** Un défilement en cours. `id` : celui du saut en vol, un accusé d'un autre `id` est périmé. `lastAt` : l'horloge (ms) du dernier saut parti. */
export interface CastScan { id: number; direction: 1 | -1; speed: 2 | 4; lastAt: number }

/** Avant la fin, l'avance rapide s'arrête ici (secondes) : la fin du film n'est jamais atteinte en défilant. */
export const CAST_SCAN_END_MARGIN_S = 10;
/** Temps écoulé minimal d'un saut (secondes) : un accusé plus rapide que ça ne fait pas des sauts plus courts. */
export const CAST_SCAN_MIN_STEP_S = 0.1;
/** Délai minimal entre deux sauts (ms), pour le service : la télé n'en tient pas plus. */
export const CAST_SCAN_MIN_INTERVAL_MS = 100;

/**
 * Ce que fait une touche : même sens, ×2 puis ×4 puis l'arrêt ; l'autre sens (ou aucun défilement), ×2 dans ce sens.
 * Rend null quand le défilement s'arrête.
 */
export function nextScan(
  scan: Pick<CastScan, 'direction' | 'speed'> | null, direction: 1 | -1,
): { direction: 1 | -1; speed: 2 | 4 } | null {
  if (scan === null || scan.direction !== direction) return { direction, speed: 2 };
  return scan.speed === 2 ? { direction, speed: 4 } : null;
}

/** La longueur d'un saut (secondes) : la vitesse × le temps écoulé depuis le précédent, au moins CAST_SCAN_MIN_STEP_S. */
export function scanStepSeconds(speed: 2 | 4, elapsedMs: number): number {
  const elapsed = Number.isFinite(elapsedMs) ? elapsedMs / 1000 : 0;
  return speed * Math.max(elapsed, CAST_SCAN_MIN_STEP_S);
}
