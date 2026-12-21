import { useEffect, useRef, useState } from 'react';
import { useStore } from '../../store';
import { HAND_TONES, handToneImage, handToneLabel, type HandTone } from '../../utils/hand-tones';
import styles from './KioskPanels.module.css';

/**
 * Les six mains, de la plus claire à la plus foncée (spec mains-teinte, § 4 et § 6.4) : le choix de la teinte que le
 * film du retour donnera à la main du visiteur. Un appui l'envoie au serveur ; `onChosen` n'est appelé qu'après son oui.
 * Un envoi à la fois ; un refus garde le choix ouvert et le dit, un nouvel appui réessaie.
 */
export function KioskHandsChoice({ onChosen }: { onChosen: () => void }) {
  const current = useStore((state) => state.handTone);
  const setHandTone = useStore((state) => state.setHandTone);
  const [busy, setBusy] = useState<HandTone | null>(null);
  const [failed, setFailed] = useState(false);
  // Le verrou vit hors du rendu : deux appuis dans le même instant ne laissent passer qu'un envoi.
  const sending = useRef(false);
  // Le message a pu être refermé (geste retour, Échap, borne quittée) pendant l'envoi : le oui du serveur reste acquis
  // dans le magasin, mais plus rien ne se lance. Posé dans l'effet et défait dans son nettoyage : sûr en StrictMode.
  const alive = useRef(false);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const choose = async (tone: HandTone) => {
    if (sending.current) return;
    sending.current = true;
    setBusy(tone);
    setFailed(false);
    let ok = false;
    try {
      ok = await setHandTone(tone);
    } finally {
      sending.current = false;
      if (alive.current) setBusy(null);
    }
    if (!alive.current) return;
    if (ok) onChosen();
    else setFailed(true);
  };

  return (
    <div className={styles.kHandsBlock}>
      <div className={styles.kHands} role="group" aria-label="Teinte de vos mains">
        {HAND_TONES.map((tone) => (
          <button
            key={tone}
            type="button"
            className={styles.kHand}
            aria-label={handToneLabel(tone)}
            aria-pressed={current === tone}
            aria-busy={busy === tone}
            onClick={() => void choose(tone)}
          >
            <img src={handToneImage(tone)} alt="" className={styles.kHandImg} draggable={false} />
          </button>
        ))}
      </div>
      {failed && (
        <p className={styles.kAuthError} role="alert">
          L'enregistrement n'a pas abouti. Réessayez.
        </p>
      )}
    </div>
  );
}
