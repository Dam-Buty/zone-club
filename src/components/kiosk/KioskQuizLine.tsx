import { useEffect, useState } from 'react';
import { quiz, type QuizStatusResponse } from '../../api';
import { useCredits } from '../../store';
import { accountQuizLine, expiredLine, type CreditHelpRequest } from './kiosk-quiz-logic';
import styles from './KioskPanels.module.css';

// La ligne « Le Hess Quizz » de « Mon compte », sous celle du bonus (spec § 5.3). Présente à zéro crédit seulement ;
// la lecture du serveur n'a lieu qu'à zéro, à l'ouverture et à chaque changement de solde.

export function KioskQuizLine({ onCreditHelp, creditHelpOpen }: { onCreditHelp: (request: CreditHelpRequest) => void; creditHelpOpen: boolean }) {
  const credits = useCredits();
  const [status, setStatus] = useState<QuizStatusResponse | null>(null);

  useEffect(() => {
    setStatus(null);
    // Le panneau ouvert tient le statut : on relit à sa fermeture, pas pendant.
    if (credits !== 0 || creditHelpOpen) return;
    // Une réponse qui arrive après le démontage ou après un nouveau changement de solde est ignorée.
    let current = true;
    quiz
      .status()
      .then((s) => {
        if (current) setStatus(s);
      })
      .catch(() => {
        // Panne de lecture : aucune ligne, aucun texte d'erreur.
      });
    return () => {
      current = false;
    };
  }, [credits, creditHelpOpen]);

  const line = accountQuizLine(status, credits);
  // Lire l'état a clos une question périmée côté serveur : son résultat n'est rendu qu'une fois, ici (R9, spec § 7.6).
  const expired = status && credits === 0 ? status.expired : null;
  if (!line && !expired) return null;
  const button = line?.button ?? null;

  return (
    <>
      {line && (
        <div className={styles.kBonusLine} data-testid="borne-quiz-ligne">
          <span>{line.detail ? `${line.label} : ${line.detail}` : line.label}</span>
          {button && (
            <button
              type="button"
              className={`${styles.kNoticeBtn} ${styles.kNoticeBtnPrimary} ${styles.kBonusGet}`}
              onClick={() => onCreditHelp({ from: 'compte', start: button.start })}
            >
              {button.label}
            </button>
          )}
        </div>
      )}
      {expired && <p className={styles.kBonusState}>{expiredLine(expired)}</p>}
    </>
  );
}
