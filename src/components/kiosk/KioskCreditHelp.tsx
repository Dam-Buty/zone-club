import { useEffect, useMemo, useRef, useState } from 'react';
import { useCredits, useStore } from '../../store';
import type { Film } from '../../types';
import { bonusLine, bonusLineText, insufficientText } from './kiosk-account-logic';
import { creditsLabel, reviewStateFor } from './kiosk-logic';
import {
  QUIZ_TEXTS,
  STARTER_BUTTON,
  STARTER_SIGNATURE,
  STARTER_TEXT,
  TIPS_TITLE,
  creditTips,
  expiredLine,
  finishedLine,
  helpQuizLine,
  type CreditHelpRequest,
  type CreditTip,
} from './kiosk-quiz-logic';
import type { KioskNoticeSpec } from './KioskNotice';
import { KioskQuiz } from './KioskQuiz';
import { useHessQuiz } from './useHessQuiz';
import { useMoreBelow } from './useMoreBelow';
import styles from './KioskPanels.module.css';
import quizStyles from './KioskQuiz.module.css';

// Le panneau « Crédits insuffisants » (spec 2026-12-11-borne-quiz-credits-design, § 5.2) : il remplace l'avis à deux
// boutons de la fiche et s'ouvre aussi depuis « Mon compte ». Dans l'ordre, seulement ce qui s'applique : le bonus de
// la semaine, les gestes qui rapportent un crédit tout de suite, puis le Hess Quizz (ou le coup de pouce de Michel, ou
// la raison pour laquelle le quiz n'est pas ouvert). Il porte aussi l'écran du quiz, qui garde le même état.

interface KioskCreditHelpProps {
  request: CreditHelpRequest;
  /** Tout le catalogue : les titres des astuces. */
  films: Film[];
  onClose: () => void;
  /** Rembobiner et rendre se font dans « Mon compte ». */
  onOpenAccount: () => void;
  onReview: (filmId: number) => void;
  onNotice: (notice: KioskNoticeSpec | null) => void;
}

/** Le texte du titre et de la première phrase, sans l'offre du bonus : le bonus a sa propre ligne. */
const NO_BONUS = { state: 'unknown' } as const;

export function KioskCreditHelp({ request, films, onClose, onOpenAccount, onReview, onNotice }: KioskCreditHelpProps) {
  const q = useHessQuiz();
  const credits = useCredits();
  const username = useStore((state) => state.authUser?.username ?? '');
  const rentals = useStore((state) => state.rentals);
  const history = useStore((state) => state.rentalHistory);
  const userReviews = useStore((state) => state.userReviews);
  const eligibility = useStore((state) => state.reviewEligibility);
  const bonus = bonusLine(useStore((state) => state.weeklyBonusStatus));

  const startsOnQuiz = request.from === 'compte' && request.start === 'quiz';
  const [view, setView] = useState<'panneau' | 'quiz'>(startsOnQuiz ? 'quiz' : 'panneau');

  // À l'ouverture : le compte est relu (locations, critiques, éligibilité, bonus) avant le calcul des astuces, et l'état
  // du quiz aussi — il donne le résultat d'une question laissée en plan. Une seule fois, même rejoué par StrictMode.
  const [accountRead, setAccountRead] = useState(false);
  const opened = useRef(false);
  const { refresh, ask } = q;
  const fetchMe = useStore((state) => state.fetchMe);
  // Posée par « Fermer » et par le démontage : la première lecture, encore en route, ne pose alors aucune question (une
  // partie compte dès sa première question, § 14.2 : une question posée hors écran coûterait la partie du jour).
  const closedRef = useRef(false);
  useEffect(() => {
    // Remise à faux à chaque montage : StrictMode monte, démonte puis remonte le panneau.
    closedRef.current = false;
    return () => {
      closedRef.current = true;
    };
  }, []);
  useEffect(() => {
    if (opened.current) return;
    opened.current = true;
    void fetchMe().finally(() => setAccountRead(true));
    // Une lecture qui vient de solder la partie de la veille (minuit passé) : son résultat est montré, et la partie du
    // jour ne démarre pas seule, le visiteur la lance par « Jouer » (comme dans `ask`).
    void refresh().then((read) => {
      if (startsOnQuiz && !closedRef.current && !read?.finished) void ask();
    });
  }, [fetchMe, refresh, ask, startsOnQuiz]);

  // L'écran du quiz sans question à montrer, porte fermée : le panneau reprend la main et dit pourquoi.
  useEffect(() => {
    if (view === 'quiz' && !q.busy && q.question === null && q.status !== null && q.status.kind !== 'quiz') setView('panneau');
  }, [view, q.busy, q.question, q.status]);

  // « Rendre avant 21 h 40 » ne vaut que dans les 8 h : l'heure est relue chaque minute.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(id);
  }, []);

  const tips = useMemo((): CreditTip[] => {
    const reviewed = new Set(userReviews.map((r) => r.film_id));
    const reviewableFilmIds = Object.keys(eligibility)
      .map(Number)
      .filter((filmId) => reviewStateFor(filmId, reviewed, eligibility).kind === 'possible');
    const titleOf = (filmId: number): string | null =>
      films.find((f) => f.id === filmId)?.title ?? (history.find((h) => h.filmId === filmId)?.title?.trim() || null);
    return creditTips({ rentals, reviewableFilmIds, titleOf, nowMs: now });
  }, [rentals, history, userReviews, eligibility, films, now]);

  // La liste défile quand elle est longue (bonus, plusieurs astuces, puis le quiz) : un triangle sous la liste le dit,
  // comme dans la rubrique de la fiche, pour que la ligne du quiz ne reste pas cachée sous le pli.
  const more = useMoreBelow();

  // ----- Le bonus de la semaine : il garde son comportement (reçu depuis une fiche, la location reprend) -----
  const [bonusBusy, setBonusBusy] = useState(false);
  const [bonusGot, setBonusGot] = useState<number | null>(null);
  const claimBonus = async (amount: number) => {
    if (bonusBusy) return;
    setBonusBusy(true);
    const ok = await useStore.getState().claimWeeklyBonus();
    setBonusBusy(false);
    if (!ok) {
      onNotice({
        title: 'Bonus indisponible',
        body: 'Le bonus n’a pas pu être reçu. Réessayez dans un instant.',
        primary: { label: 'Fermer', onPress: () => onNotice(null) },
      });
      return;
    }
    setBonusGot(amount);
    if (request.from === 'fiche') {
      // Reçu : la location reprend, par sa confirmation habituelle.
      onClose();
      request.resume();
      return;
    }
    // Depuis « Mon compte » : on reste ici ; le solde a quitté zéro, l'état du quiz est relu.
    void q.refresh();
  };

  // ----- Le coup de pouce : un crédit gagné qui paie le film enchaîne sur la confirmation, comme le bonus -----
  const [giftTapped, setGiftTapped] = useState(false);
  const claimGift = async () => {
    setGiftTapped(true);
    const ok = await q.claimStarter();
    const after = useStore.getState().authUser?.credits ?? 0;
    if (ok && request.from === 'fiche' && after >= request.cost) {
      onClose();
      request.resume();
    }
  };

  const play = () => {
    // Un appel est en route (relecture de l'état) : l'appui est ignoré, l'écran ne change pas pour rien.
    if (q.busy) return;
    setGiftTapped(false);
    setView('quiz');
    void q.ask();
  };

  const close = () => {
    closedRef.current = true;
    onClose();
  };

  const rent = () => {
    if (request.from !== 'fiche') return;
    onClose();
    request.resume();
  };

  if (view === 'quiz') {
    return (
      <KioskQuiz
        state={q}
        request={request}
        credits={credits}
        onDone={(action) => {
          if (action === 'louer') return rent();
          closedRef.current = true;
          // « Fermer » pendant « Un instant… » : la question demandée n'arrivera pas hors écran (voir `abandon`).
          if (q.busy && q.question === null) q.abandon();
          // Venu de la ligne du quiz de « Mon compte » : on y retourne ; sinon retour au panneau, à jour.
          if (startsOnQuiz) onClose();
          else setView('panneau');
        }}
      />
    );
  }

  const text = insufficientText({ cost: request.from === 'fiche' ? request.cost : 0, credits, bonus: NO_BONUS });
  // Les boutons du bonus, du coup de pouce et « Jouer » attendent le compte relu, comme les astuces : un solde reçu par
  // un appui arrivé avant la fin de cette relecture serait écrasé par elle (lue plus tôt, avec l'ancien solde).
  const hint = { credits, cost: request.from === 'fiche' ? request.cost : null };
  const line = accountRead ? helpQuizLine(q.status, hint) : helpQuizLine(null, hint);
  const expired = accountRead && q.status?.expired ? expiredLine(q.status.expired) : null;
  const finished = accountRead && q.status?.finished ? finishedLine(q.status.finished) : null;
  const canRent = request.from === 'fiche' && credits >= request.cost;
  const failure = q.failed ? (giftTapped ? QUIZ_TEXTS.cadeauPerdu : QUIZ_TEXTS.panne) : null;

  return (
    <div className={styles.kSearchPane} data-testid="borne-aide-credits">
      <h2 className={styles.kRentalsTitle}>{text.title}</h2>
      {request.from === 'fiche' ? (
        <p className={quizStyles.kHelpBody}>{text.body}</p>
      ) : (
        <p className={styles.kAccountWho}>
          <span>{username}</span>
          <span className={styles.kAccountCredits}>{creditsLabel(credits)}</span>
        </p>
      )}

      <div ref={more.frameRef} className={quizStyles.kScrollFrame}>
        <div ref={more.scrollRef} className={styles.kSearchResults}>
          {/* Toujours là, comme dans « Mon compte » : le bouton s'il attend, sinon son état (« déjà reçu »). */}
          {accountRead && (
            <div className={styles.kBonusLine} data-testid="borne-aide-bonus">
              <span>Bonus de la semaine</span>
              {bonus.state === 'available' ? (
                <button
                  type="button"
                  className={`${styles.kNoticeBtn} ${styles.kNoticeBtnPrimary} ${quizStyles.kHelpBtn}`}
                  aria-busy={bonusBusy}
                  onClick={() => void claimBonus(bonus.amount)}
                >
                  {`Recevoir ${creditsLabel(bonus.amount)}`}
                </button>
              ) : (
                <span className={styles.kBonusState}>
                  {bonusGot !== null ? `+${creditsLabel(bonusGot)} reçu${bonusGot > 1 ? 's' : ''}` : bonusLineText(bonus)}
                </span>
              )}
            </div>
          )}

          {accountRead && tips.length > 0 && (
            <>
              <h3 className={styles.kAccountSection}>{TIPS_TITLE}</h3>
              <ul className={quizStyles.kTips}>
                {tips.map((tip) => (
                  <li key={`${tip.kind}-${tip.filmId}`} className={quizStyles.kTip}>
                    <span>{tip.text}</span>
                    <button
                      type="button"
                      className={`${styles.kNoticeBtn} ${quizStyles.kTipBtn}`}
                      aria-label={`${tip.text} (+1 crédit)`}
                      onClick={() => (tip.kind === 'critique' ? onReview(tip.filmId) : onOpenAccount())}
                    >
                      +1
                    </button>
                  </li>
                ))}
              </ul>
            </>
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

          {line.kind === 'quiz' && (
            <div className={`${styles.kBonusLine} ${quizStyles.kHelpRow}`}>
              <span className={quizStyles.kHelpRowText}>
                <span>{line.title}</span>
                <span className={quizStyles.kHelpDetail}>{line.detail}</span>
              </span>
              <button type="button" className={`${styles.kNoticeBtn} ${styles.kNoticeBtnPrimary} ${quizStyles.kHelpBtn}`} aria-busy={q.busy} onClick={play}>
                {line.button}
              </button>
            </div>
          )}
          {line.kind === 'info' && (
            <div className={`${styles.kBonusLine} ${quizStyles.kHelpRow}`}>
              <span>{line.text}</span>
            </div>
          )}
          {line.kind === 'coup-de-pouce' && (
            <div className={quizStyles.kStarter}>
              <p className={quizStyles.kStarterText}>{`« ${STARTER_TEXT} »`}</p>
              <p className={quizStyles.kStarterSign}>{STARTER_SIGNATURE}</p>
              <button
                type="button"
                className={`${styles.kNoticeBtn} ${styles.kNoticeBtnPrimary} ${quizStyles.kStarterBtn}`}
                data-testid="borne-coup-de-pouce"
                aria-busy={q.busy}
                onClick={() => void claimGift()}
              >
                {STARTER_BUTTON}
              </button>
            </div>
          )}
          {/* L'état du quiz n'a pas pu être lu (ou sa relecture a été abandonnée par « Fermer ») : « Jouer » le relit, et ne
              pose une question que si le quiz est ouvert. */}
          {accountRead && q.status === null && !q.busy && (
            <div className={`${styles.kBonusLine} ${quizStyles.kHelpRow}`}>
              <span>{QUIZ_TEXTS.panne}</span>
              <button type="button" className={`${styles.kNoticeBtn} ${quizStyles.kHelpBtn}`} aria-busy={q.busy} onClick={play}>
                {QUIZ_TEXTS.jouer}
              </button>
            </div>
          )}
          {failure && q.status !== null && <p className={styles.kBonusFail} role="alert">{failure}</p>}
        </div>
      </div>

      <div className={quizStyles.kHelpActions}>
        {canRent && request.from === 'fiche' && (
          <button type="button" className={`${styles.kNoticeBtn} ${styles.kNoticeBtnPrimary} ${quizStyles.kActionBtn}`} onClick={rent}>
            {`Louer « ${request.filmTitle} »`}
          </button>
        )}
        <button type="button" className={`${styles.kNoticeBtn} ${quizStyles.kActionBtn}`} onClick={close}>
          {QUIZ_TEXTS.fermer}
        </button>
      </div>
    </div>
  );
}
