// Les six teintes de peau des mains du visiteur. Pur et sans import de valeur : partagé par le serveur
// (lib/hand-tone.ts), la borne et plus tard le 3D, et chargé tel quel par Node dans les tests.

export const HAND_TONES = [1, 2, 3, 4, 5, 6] as const;

export type HandTone = (typeof HAND_TONES)[number];

/** Un NOMBRE entier de 1 à 6 ; tout le reste (chaîne « 3 », 0, 7, 2,5, null, undefined) vaut null. */
export function parseHandTone(value: unknown): HandTone | null {
  return typeof value === 'number' && (HAND_TONES as readonly number[]).includes(value) ? (value as HandTone) : null;
}

/** L'image des mains dans cette teinte. */
export function handToneImage(tone: HandTone): string {
  return `/kiosk/mains/teinte-${tone}.webp`;
}

/** Le nom accessible d'une teinte : les deux extrémités de l'échelle se disent, les autres ne portent que leur rang. */
export function handToneLabel(tone: HandTone): string {
  if (tone === 1) return 'Teinte 1 sur 6, la plus claire';
  if (tone === 6) return 'Teinte 6 sur 6, la plus foncée';
  return `Teinte ${tone} sur 6`;
}
