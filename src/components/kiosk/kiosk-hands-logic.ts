// Le film de retour rangé par teinte de la main (spec mains-teinte, § 6.4) : quelle variante joue pour quel visiteur.
// Pur, testé par tests/domain/kiosk-hands-logic.test.mjs. Aucun import de valeur.
import type { HandTone } from '../../utils/hand-tones';
import type { DistributionFilm, DistributionVariant } from './kiosk-distribution-logic';

/** Le film du retour et ses planches, pour un appareil (même forme que la distribution, sans décor : c'est le sien). */
export type ReturnVariant = Omit<DistributionVariant, 'decor'>;

/** Les films d'un appareil, par teinte (« 1 » à « 6 ») : seules les teintes rendues y figurent. */
export type ReturnFilms = Partial<Record<string, DistributionFilm>>;

/** La forme de `src/data/kiosk-retour.json`, écrit par `tools/devanture-borne/retour_donnees.py` (jamais à la main). */
export type ReturnData = {
  films: ReturnFilms;
  suivi: string;
  caches: string;
  ombres: string;
  pc?: { films: ReturnFilms; suivi: string; caches: string; ombres: string };
};

/** La variante du visiteur ; `null` sans teinte, sans variante pour cet appareil ou sans film pour cette teinte. */
export function returnVariantFor(data: ReturnData, tone: HandTone | null, pc: boolean): ReturnVariant | null {
  if (tone === null) return null;
  const device = pc ? data.pc : data;
  const film = device?.films[String(tone)];
  if (!device || !film) return null;
  return { film, suivi: device.suivi, caches: device.caches, ombres: device.ombres };
}

/** Au moins une teinte est filmée pour cet appareil : une main peut y paraître. */
export function deviceHasReturnFilm(data: ReturnData, pc: boolean): boolean {
  const device = pc ? data.pc : data;
  return !!device && Object.values(device.films).some((film) => film !== undefined);
}

/** Le message qui demande les mains ne paraît que si une main va vraiment paraître. */
export function needsHandsChoice(s: { tone: HandTone | null; reducedMotion: boolean; deviceHasFilm: boolean }): boolean {
  return s.tone === null && !s.reducedMotion && s.deviceHasFilm;
}
