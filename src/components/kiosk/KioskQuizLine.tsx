import { useEffect, useState } from 'react';
import { quiz, type QuizExpired, type QuizGameOutcome, type QuizStatusResponse } from '../../api';
import { useCredits, useStore } from '../../store';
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
  const userId = useStore((state) => state.authUser?.id);
  const [status, setStatus] = useState<QuizStatusResponse | null>(null);
  // `finished` et `expired` ne sont rendus qu'une fois par le serveur : ils vivent à part, qu'une relecture (le solde
  // vient de changer parce que ce même résultat a payé) ne doit pas effacer. Une relecture ne les remplace que par une
  // nouvelle valeur ; ils tombent au changement de compte, ou à l'ouverture du panneau (qui les tient alors).
  const [oneShot, setOneShot] = useState<{ finished: QuizGameOutcome | null; expired: QuizExpired | null }>({ finished: null, expired: null });

  // Le compte change : rien de l'ancien ne reste.
  useEffect(() => {
    setStatus(null);
    setOneShot({ finished: null, expired: null });
  }, [userId]);

  useEffect(() => {
    // Le panneau ouvert tient le statut et les résultats : on relit à sa fermeture, pas pendant.
    if (creditHelpOpen) {
      setOneShot({ finished: null, expired: null });
      return;
    }
    // Une réponse qui arrive après le démontage ou après un nouveau changement de solde n'écrit pas son statut. Ses
    // résultats uniques, eux, sont déjà consommés au serveur (aucune autre lecture ne les rendra) : ils paraissent tant
    // que le compte est le même. Le statut précédent reste affiché pendant la relecture : la ligne ne clignote pas.
    let current = true;
    const owner = useStore.getState().authUser?.id;
    quiz
      .status()
      .then((s) => {
        if (useStore.getState().authUser?.id !== owner) return;
        if (s.finished || s.expired) setOneShot((prev) => ({ finished: s.finished ?? prev.finished, expired: s.expired ?? prev.expired }));
        // Une partie soldée par cette lecture a pu payer : le solde affiché suit. La relecture que ce solde déclenche
        // rend `finished: null` (déjà soldée) : elle ne relit pas le compte, pas de boucle.
        if (s.finished && s.finished.credited > 0) void Promise.resolve(useStore.getState().fetchMe()).catch(() => {});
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
  const expired = oneShot.expired ? expiredLine(oneShot.expired) : null;
  // Une partie soldée hors de l'écran (minuit passé) : ce qu'elle a rapporté, quel que soit le solde.
  const finished = oneShot.finished ? finishedLine(oneShot.finished) : null;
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
