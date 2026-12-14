import { useEffect, useState } from 'react';
import { quiz, type QuizStatusResponse } from '../../api';
import { useCredits } from '../../store';
import { accountQuizLine, expiredLine, finishedLine, type CreditHelpRequest } from './kiosk-quiz-logic';
import styles from './KioskPanels.module.css';
import quizStyles from './KioskQuiz.module.css';

// La ligne « Le Hess Quizz » de « Mon compte », sous celle du bonus (spec § 5.3 et § 14.3). La lecture du serveur a lieu
// à l'ouverture et à chaque changement de solde, quel qu'il soit : une partie en cours se reprend même après des crédits
// reçus ; « Jouer » et les raisons de fermeture, eux, restent à zéro crédit (`accountQuizLine`).
// Même forme que la ligne du quiz du panneau « Crédits insuffisants » : le nom, puis le détail en dessous ; le texte
// passe à la ligne et le bouton (48 px au moins) reste dans le cadre (`kHelpRow`, `kHelpBtn`).

export function KioskQuizLine({ onCreditHelp, creditHelpOpen }: { onCreditHelp: (request: CreditHelpRequest) => void; creditHelpOpen: boolean }) {
  const credits = useCredits();
  const [status, setStatus] = useState<QuizStatusResponse | null>(null);

  useEffect(() => {
    setStatus(null);
    // Le panneau ouvert tient le statut : on relit à sa fermeture, pas pendant.
    if (creditHelpOpen) return;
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
  // Lire l'état a clos une question périmée côté serveur : son résultat n'est rendu qu'une fois, ici (R9, spec § 7.6),
  // sous son énoncé, comme dans le panneau et l'écran du quiz.
  const expired = status?.expired ? expiredLine(status.expired) : null;
  // Une partie soldée hors de l'écran (minuit passé) : ce qu'elle a rapporté, quel que soit le solde.
  const finished = status?.finished ? finishedLine(status.finished) : null;
  if (!line && !expired && !finished) return null;
  const button = line?.button ?? null;

  return (
    <>
      {line && (
        <div className={`${styles.kBonusLine} ${quizStyles.kHelpRow}`} data-testid="borne-quiz-ligne">
          <span className={quizStyles.kHelpRowText}>
            <span>{line.label}</span>
            {line.detail && <span className={quizStyles.kHelpDetail}>{line.detail}</span>}
          </span>
          {button && (
            <button
              type="button"
              className={`${styles.kNoticeBtn} ${styles.kNoticeBtnPrimary} ${quizStyles.kHelpBtn}`}
              onClick={() => onCreditHelp({ from: 'compte', start: button.start })}
            >
              {button.label}
            </button>
          )}
        </div>
      )}
      {finished && (
        <p className={quizStyles.kQuizNote} role="status">
          {finished}
        </p>
      )}
      {expired && (
        <div className={quizStyles.kExpired} role="status">
          <p className={quizStyles.kExpiredQuestion}>{expired.question}</p>
          <p>{expired.result}</p>
        </div>
      )}
    </>
  );
}
