// Le clac de la télécommande rétro (docs/superpowers/specs/2026-12-15-telecommande-retro-design.md, § 6.2) : le SEUL
// appel du site à navigator.vibrate. Le jour où un navigateur livrera la Web Haptics API (navigator.playHaptics('align'),
// « Proposed » chez Chrome en novembre 2026), on ne changera que cette fonction.
//
// Aucun import : Node la charge telle quelle (tests/domain/retro-remote.test.mjs).

/** Durée du clac, en millisecondes (décision du 15/12 : valeurs minimales). */
const CLICK_MS = 10;

/**
 * Le clac du fond de course. Sans vibreur (PC ; la télécommande n'existe pas sur iPhone), ou si le navigateur refuse,
 * rien — jamais d'erreur : une vibration manquée ne doit pas faire tomber l'appui.
 */
export function remotePressClick(): void {
  try {
    if (typeof navigator === 'undefined' || typeof navigator.vibrate !== 'function') return;
    navigator.vibrate(CLICK_MS);
  } catch {
    // Refus du navigateur (cadre sans geste, politique) : l'enfoncement et la diode suffisent.
  }
}
