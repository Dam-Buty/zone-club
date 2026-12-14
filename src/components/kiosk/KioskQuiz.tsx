import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { quiz } from '../../api';
import {
  QUIZ_NAME,
  QUIZ_TEXTS,
  afterAnswerActions,
  answerLine,
  expiredLine,
  finishedLine,
  gameResultLine,
  helpQuizLine,
  nextGameText,
  progressText,
  quizFailureText,
  secondsShown,
  type CreditHelpRequest,
} from './kiosk-quiz-logic';
import type { useHessQuiz } from './useHessQuiz';
import { useMoreBelow } from './useMoreBelow';
import styles from './KioskPanels.module.css';
import quizStyles from './KioskQuiz.module.css';

// L'écran du Hess Quizz (spec 2026-12-11-borne-quiz-credits-design, § 7.4) : le compte à rebours, la question, quatre
// réponses en grille 2 × 2, puis le résultat avec la bonne réponse mise en évidence et la suite possible. Les réponses
// ne se grisent jamais : un appui pendant qu'une réponse est en route est simplement ignoré.
// Les boutons de la suite sont en bas de l'écran, hors de la zone qui défile, comme dans le panneau : une question
// haute (image, choix sur deux lignes) ne les pousse jamais sous le pli ; la zone signale ce qui reste en dessous.

interface KioskQuizProps {
  state: ReturnType<typeof useHessQuiz>;
  request: CreditHelpRequest;
  /** Le solde affiché : « Louer « X » » n'est proposé que s'il paie le film. */
  credits: number;
  onDone: (action: 'louer' | 'fermer') => void;
}

const NBSP = '\u00a0';

/** Un cadran dessiné (aucun glyphe tiré d'une police de secours). */
function ClockIcon() {
  return (
    <svg className={quizStyles.kQuizClockIcon} viewBox="0 0 24 24" aria-hidden="true">
      <circle cx="12" cy="13" r="8" />
      <path d="M12 13V9M10 3h4" />
    </svg>
  );
}

export function KioskQuiz({ state, request, credits, onDone }: KioskQuizProps) {
  const { status, failed, lostChoice, question, deadlineAtMs, result, busy } = state;
  const running = question !== null && result === null && deadlineAtMs !== null;

  // Le chiffre se recalcule à chaque seconde pleine avant l'échéance.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!running || deadlineAtMs === null) return;
    let id = 0;
    const tick = () => {
      const t = Date.now();
      setNow(t);
      const left = deadlineAtMs - t;
      if (left > 0) id = window.setTimeout(tick, left % 1000 || 1000);
    };
    id = window.setTimeout(tick, 0);
    return () => window.clearTimeout(id);
  }, [running, deadlineAtMs]);

  // La réponse touchée, pour montrer qu'elle est en route (aria-busy) : par question, pour ne pas déborder sur la suivante.
  const [tapped, setTapped] = useState<{ questionId: number; index: number } | null>(null);
  const pending = busy && question !== null && tapped?.questionId === question.id ? tapped.index : null;

  // Le dernier état connu : celui que la réponse a rendu, ou plus récent (relu après un refus).
  const next = status ?? result?.next ?? null;
  // Sur cet écran, la phrase « Un film à 1 crédit » n'a pas sa place : `cost: null`.
  const line = helpQuizLine(next, { credits, cost: null });
  const info = line.kind === 'info' ? line.text : null;
  const louerLabel = request.from === 'fiche' ? `Louer « ${request.filmTitle} »` : '';
  const expired = status?.expired ? expiredLine(status.expired) : null;
  // Une partie soldée hors de cet écran (minuit passé) : ce qu'elle a rapporté, au-dessus de la question périmée.
  const finished = status?.finished ? finishedLine(status.finished) : null;

  const seconds = question && deadlineAtMs !== null ? Math.min(question.secondsLeft, secondsShown(deadlineAtMs, now)) : 0;

  const failure = quizFailureText({ failed, lostChoice });
  const more = useMoreBelow();

  // La barre de la suite paraît avec le résultat : la zone qui défile rétrécit au moment où ses lignes s'ajoutent, et
  // sous une image elles tombaient sous le pli. Après chaque réponse, le dernier paragraphe du résultat (la ligne de la
  // réponse, ou la dernière de la fin de partie) est amené au plus près dans la zone, sans animation : la zone défile
  // juste assez, la page autour ne bouge pas.
  const resultEndRef = useRef<HTMLParagraphElement | null>(null);
  useLayoutEffect(() => {
    if (result) resultEndRef.current?.scrollIntoView({ block: 'nearest', behavior: 'auto' });
  }, [question?.id, result]);

  return (
    <div className={styles.kSearchPane} data-testid="borne-quiz">
      <div className={quizStyles.kQuizHead}>
        <div className={quizStyles.kQuizHeadText}>
          <h2 className={quizStyles.kQuizTitle}>{QUIZ_NAME}</h2>
          {question && <span className={quizStyles.kQuizProgress}>{progressText(question.position, question.of)}</span>}
        </div>
        {running && (
          <span className={`${quizStyles.kQuizClock} ${seconds <= 5 ? quizStyles.kQuizClockLow : ''}`} role="timer">
            <ClockIcon />
            {`${seconds}${NBSP}s`}
          </span>
        )}
      </div>
      {running && question && (
        <span className={quizStyles.kQuizTrack} aria-hidden="true">
          <span key={question.id} className={quizStyles.kQuizBar} style={{ animationDuration: `${question.secondsLeft}s` }} />
        </span>
      )}

      <div ref={more.frameRef} className={quizStyles.kScrollFrame}>
        <div ref={more.scrollRef} className={styles.kSearchResults}>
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

          {question ? (
            <>
              {question.intro && <p className={quizStyles.kQuizIntro}>{question.intro}</p>}
              <p className={quizStyles.kQuizPrompt}>{question.prompt}</p>
              {question.hasImage && (
                <img className={quizStyles.kQuizImage} src={quiz.imageUrl(question.id, result !== null)} alt={QUIZ_TEXTS.imageAlt} />
              )}

              <div className={quizStyles.kQuizGrid} role="group" aria-label={question.prompt}>
                {question.choices.map((choice, i) => {
                  const cell = `${styles.kNoticeBtn} ${quizStyles.kQuizChoice}`;
                  if (result) {
                    // La réponse est connue : plus rien à toucher, la grille montre la bonne (et la mauvaise choisie).
                    const mark = i === result.answerIndex ? quizStyles.kQuizRight : i === result.chosenIndex ? quizStyles.kQuizWrong : quizStyles.kQuizDim;
                    return (
                      <div key={i} className={`${cell} ${mark}`} data-testid="borne-quiz-choix">
                        {choice}
                      </div>
                    );
                  }
                  return (
                    <button
                      key={i}
                      type="button"
                      className={cell}
                      data-testid="borne-quiz-choix"
                      aria-busy={pending === i}
                      onClick={() => {
                        if (busy) return;
                        setTapped({ questionId: question.id, index: i });
                        void state.answer(i);
                      }}
                    >
                      {choice}
                    </button>
                  );
                })}
              </div>

              {result && (
                <>
                  <p
                    ref={result.done ? undefined : resultEndRef}
                    className={`${quizStyles.kQuizOutcome} ${result.outcome === 'juste' ? quizStyles.kQuizOutcomeOk : quizStyles.kQuizOutcomeKo}`}
                    role="status"
                  >
                    {answerLine(result)}
                  </p>
                  {result.done ? (
                    <>
                      <p className={`${quizStyles.kQuizOutcome} ${result.done.credited > 0 ? quizStyles.kQuizOutcomeOk : quizStyles.kQuizOutcomeKo}`} role="status">
                        {gameResultLine(result.done)}
                      </p>
                      <p ref={resultEndRef} className={quizStyles.kQuizNote}>{nextGameText(result.next.gamesLeftThisWeek)}</p>
                    </>
                  ) : (
                    info && <p className={quizStyles.kQuizNote}>{info}</p>
                  )}
                </>
              )}
              {failure && <p className={styles.kBonusFail} role="alert">{failure}</p>}
            </>
          ) : (
            <>
              {/* Pas encore de question : elle arrive, la lecture a échoué, ou la porte s'est fermée (le panneau reprend
                  alors la main). Au repos, quiz ouvert, « Jouer » la demande : l'écran n'attend jamais sans rien proposer. */}
              {failure ? (
                <p className={styles.kBonusFail} role="alert">{failure}</p>
              ) : busy || status === null ? (
                <p className={styles.kSearchHint}>Un instant…</p>
              ) : line.kind === 'quiz' ? (
                <p className={quizStyles.kQuizNote}>{`${line.title} · ${line.detail}`}</p>
              ) : (
                info && <p className={quizStyles.kQuizNote}>{info}</p>
              )}
            </>
          )}
        </div>
      </div>

      {/* Hors de la zone qui défile : la suite d'une réponse, ou « Jouer » et « Fermer » tant qu'il n'y a pas de question. */}
      {question && result && (
        <div className={quizStyles.kQuizActions}>
          {afterAnswerActions({ done: result.done !== null, credits, request }).map((action, _i, all) => {
            if (action === 'suivante') {
              const primary = !all.includes('louer');
              return (
                <button
                  key={action}
                  type="button"
                  className={`${styles.kNoticeBtn} ${primary ? styles.kNoticeBtnPrimary : ''} ${quizStyles.kActionBtn}`}
                  aria-busy={busy}
                  onClick={() => void state.ask()}
                >
                  {QUIZ_TEXTS.suivante}
                </button>
              );
            }
            if (action === 'louer') {
              return (
                <button key={action} type="button" className={`${styles.kNoticeBtn} ${styles.kNoticeBtnPrimary} ${quizStyles.kActionBtn}`} onClick={() => onDone('louer')}>
                  {louerLabel}
                </button>
              );
            }
            return (
              <button key={action} type="button" className={`${styles.kNoticeBtn} ${quizStyles.kActionBtn}`} onClick={() => onDone('fermer')}>
                {QUIZ_TEXTS.fermer}
              </button>
            );
          })}
        </div>
      )}
      {!question && (
        <div className={quizStyles.kQuizActions}>
          {(failed || (!busy && line.kind === 'quiz')) && (
            <button type="button" className={`${styles.kNoticeBtn} ${styles.kNoticeBtnPrimary} ${quizStyles.kActionBtn}`} aria-busy={busy} onClick={() => void state.ask()}>
              {line.kind === 'quiz' ? line.button : QUIZ_TEXTS.jouer}
            </button>
          )}
          <button type="button" className={`${styles.kNoticeBtn} ${quizStyles.kActionBtn}`} onClick={() => onDone('fermer')}>
            {QUIZ_TEXTS.fermer}
          </button>
        </div>
      )}
    </div>
  );
}
