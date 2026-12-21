import { useEffect, useMemo, useState } from 'react';
import api, { type ApiMyRequest } from '../../api';
import { useCredits, useStore } from '../../store';
import type { Film } from '../../types';
import { FULL_OFFER, versionName, versionRows, type VersionChoice } from '../../utils/version-choice';
import { VersionList } from '../version/VersionList';
import { KioskPoster } from './KioskBrowse';
import { KioskHandsChoice } from './KioskHands';
import { bonusButtonLabel, bonusLine, bonusLineText, canRewind, rewindBusyText } from './kiosk-account-logic';
import { MY_ORDERS_TEXTS, myOrderLine } from './kiosk-orders-logic';
import { accountHistoryRows, creditsLabel, dayLabel, rentalRows, reviewStateFor, type KioskReviewState } from './kiosk-logic';
import type { KioskNoticeSpec } from './KioskNotice';
import { KioskAdmin } from './KioskAdmin';
import { KioskQuizLine } from './KioskQuizLine';
import type { CreditHelpRequest } from './kiosk-quiz-logic';
import { KioskReservations } from './KioskReservations';
import { KioskWatchlistSection } from './KioskWatchlistSection';
import type { Watchlist } from './useWatchlist';
import { ADMIN_TEXTS } from './kiosk-admin-logic';
import adminStyles from './KioskAdmin.module.css';
import orderStyles from './KioskOrder.module.css';
import styles from './KioskPanels.module.css';

// « Mon compte » : ouvert par « Compte » à tout moment, sans avoir à louer d'abord
// (docs/superpowers/specs/2026-11-17-borne-mon-compte-design.md, § 4). Crédits, version préférée, locations en
// cours, tout l'historique avec le rembobinage, le retour anticipé et la critique de chaque film.

interface KioskAccountProps {
  /** Tout le catalogue, sans doublon : jaquettes et titres. */
  films: Film[];
  /**
   * La liste « Version préférée » remplace le contenu de l'écran. La borne tient cet état : son geste retour ferme la
   * liste avant le compte (`kioskBackAction`, « close-pref »).
   */
  prefOpen: boolean;
  onPrefOpen: (open: boolean) => void;
  /** La liste « Mes mains » remplace elle aussi le contenu ; la borne tient cet état (`kioskBackAction`, « close-hands »). */
  handsOpen: boolean;
  onHandsOpen: (open: boolean) => void;
  /**
   * La page « Administration » remplace elle aussi le contenu de l'écran, pour un compte administrateur seulement. La
   * borne tient cet état (`kioskBackAction`, « close-admin ») et le referme quand le compte perd ses droits.
   */
  adminOpen: boolean;
  onAdminOpen: (open: boolean) => void;
  onWatch: (filmId: number) => void;
  /** La liste « À voir plus tard » de la borne (un seul `useWatchlist`, dans KioskView). */
  watchlist: Watchlist;
  onReview: (filmId: number) => void;
  /** Le retour en cours (bouton « Retour… ») et la demande de rendre : le parcours est celui de `useKioskReturn`. */
  returningId: number | null;
  onAskReturn: (filmId: number) => void;
  /** Le rembobinage en cours (bouton « Rembobinage… ») et son lancement : `useKioskRewind`. */
  rewindingId: number | null;
  onRewind: (filmId: number) => void;
  /** Pour expliquer un appui qui ne ferait rien (un autre rembobinage tourne). */
  onNotice: (notice: KioskNoticeSpec | null) => void;
  /** Ouvre le panneau « Crédits insuffisants » depuis la ligne du Hess Quizz. */
  onCreditHelp: (request: CreditHelpRequest) => void;
  /** Le panneau « Crédits insuffisants » est ouvert : la ligne du quiz se relit quand il se ferme. */
  creditHelpOpen: boolean;
  /** « Voir la fiche » d'une commande arrivée : ferme le compte et ouvre la fiche de ce film (`films.id`). */
  onOpenFilm: (filmId: number) => void;
  onLogout: () => void;
  onBack: () => void;
}

/** Durée pendant laquelle la ligne « Version préférée » dit « Enregistré » après un choix accepté par le serveur. */
const PREF_SAVED_MS = 2000;

/** Durée du « Enregistré » de la ligne « Mes mains » après un choix accepté. */
const HANDS_SAVED_MS = 2000;

/** Coche ou croix dessinées (aucun glyphe tiré d'une police de secours). */
function Mark({ ok }: { ok: boolean }) {
  return (
    <svg className={ok ? styles.kMarkOk : styles.kMarkNo} viewBox="0 0 12 12" aria-hidden="true">
      {ok ? <path d="M2 6.5 5 9.5 10.5 3" /> : <path d="M3 3l6 6M9 3 3 9" />}
    </svg>
  );
}

function ReviewLine({ state, onWrite }: { state: KioskReviewState; onWrite: () => void }) {
  if (state.kind === 'publiée') {
    // Une seule critique par film et par visiteur, mais elle se modifie toujours (spec § 5) — sans crédit.
    return (
      <>
        <span className={styles.kAccountFact}>
          <Mark ok /> Critique publiée
        </span>
        <button type="button" className={`${styles.kNoticeBtn} ${styles.kAccountReview}`} onClick={onWrite}>
          Modifier ma critique
        </button>
      </>
    );
  }
  if (state.kind === 'possible') {
    return (
      <button type="button" className={`${styles.kNoticeBtn} ${styles.kAccountReview}`} onClick={onWrite}>
        Écrire ma critique · +1 crédit
      </button>
    );
  }
  return <span className={styles.kAccountReason}>{state.reason}</span>;
}

export function KioskAccount({ films, prefOpen, onPrefOpen, handsOpen, onHandsOpen, adminOpen, onAdminOpen, onWatch, watchlist, onReview, returningId, onAskReturn, rewindingId, onRewind, onNotice, onCreditHelp, creditHelpOpen, onOpenFilm, onLogout, onBack }: KioskAccountProps) {
  const authUser = useStore((state) => state.authUser);
  const rentals = useStore((state) => state.rentals);
  const history = useStore((state) => state.rentalHistory);
  const userReviews = useStore((state) => state.userReviews);
  const eligibility = useStore((state) => state.reviewEligibility);
  const fetchMe = useStore((state) => state.fetchMe);
  const versionPref = useStore((state) => state.versionPref);
  const setVersionPref = useStore((state) => state.setVersionPref);
  const credits = useCredits();

  // ----- « Bonus de la semaine » : une ligne toujours présente sous le solde, qui dit son état (spec 2026-11-20, § 5.5) -----
  const bonus = bonusLine(useStore((state) => state.weeklyBonusStatus));
  const claimWeeklyBonus = useStore((state) => state.claimWeeklyBonus);
  const [bonusBusy, setBonusBusy] = useState(false);
  // Le montant qui vient d'être reçu (« +3 crédits reçus »), ou un refus.
  const [bonusGot, setBonusGot] = useState<number | null>(null);
  const [bonusFailed, setBonusFailed] = useState(false);
  const claimBonus = async (amount: number) => {
    if (bonusBusy) return;
    setBonusBusy(true);
    setBonusFailed(false);
    const ok = await claimWeeklyBonus();
    setBonusBusy(false);
    if (ok) setBonusGot(amount);
    else setBonusFailed(true);
  };

  // ----- « Version préférée » : un réglage que le visiteur fait lui-même, jamais déduit (spec 2026-11-19, § 4.2) -----
  const [expanded, setExpanded] = useState(false);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  // Compteur plutôt que booléen : un second choix accepté relance les deux secondes de « Enregistré ».
  const [savedTick, setSavedTick] = useState(0);
  useEffect(() => {
    if (savedTick === 0) return;
    const id = window.setTimeout(() => setSavedTick(0), PREF_SAVED_MS);
    return () => window.clearTimeout(id);
  }, [savedTick]);
  const prefRows = useMemo(() => versionRows({ offer: FULL_OFFER, current: versionPref, expanded, withAuto: true }), [versionPref, expanded]);
  const openPref = () => {
    setExpanded(false);
    setFailed(false);
    onPrefOpen(true);
  };
  // Le magasin n'écrit la préférence qu'après le oui du serveur : la liste se ferme alors, sinon elle reste et le dit.
  const pickPref = async (pref: VersionChoice | null) => {
    setSaving(true);
    setFailed(false);
    const ok = await setVersionPref(pref);
    setSaving(false);
    if (ok) {
      setSavedTick((tick) => tick + 1);
      onPrefOpen(false);
    } else setFailed(true);
  };

  // ----- « Mes mains » : la teinte du film de retour, réglée par le visiteur seul (spec mains-teinte, § 6.4) -----
  const handTone = useStore((state) => state.handTone);
  const [handsSavedTick, setHandsSavedTick] = useState(0);
  useEffect(() => {
    if (handsSavedTick === 0) return;
    const id = window.setTimeout(() => setHandsSavedTick(0), HANDS_SAVED_MS);
    return () => window.clearTimeout(id);
  }, [handsSavedTick]);

  // Les données du compte sont relues à l'ouverture : un retour, un rembobinage ou une critique faits
  // ailleurs (vidéoclub, autre appareil, serveur à la fin d'un Cast) doivent s'y voir.
  useEffect(() => {
    void fetchMe();
  }, [fetchMe]);

  // « Mes commandes » : lues à l'ouverture. null = pas encore là ; une lecture en échec le dit, elle ne passe pas pour « aucune ».
  const [orders, setOrders] = useState<ApiMyRequest[] | null>(null);
  const [ordersFailed, setOrdersFailed] = useState(false);
  useEffect(() => {
    // Relues aussi au retour de la page « Administration » (adminOpen repasse à faux) : une commande acceptée ou
    // refusée là-bas doit s'y voir. Rien pendant que la page est ouverte : « Mes commandes » n'est pas affiché.
    if (adminOpen) return;
    let alive = true;
    api.filmRequests.mine().then(
      (list) => {
        if (!alive) return;
        setOrders(list);
        setOrdersFailed(false);
      },
      () => {
        if (alive) setOrdersFailed(true);
      },
    );
    return () => {
      alive = false;
    };
  }, [adminOpen]);

  // Le temps restant des locations en cours se recalcule une fois par minute.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(id);
  }, []);

  const reviewed = useMemo(() => new Set(userReviews.map((r) => r.film_id)), [userReviews]);
  const current = useMemo(() => rentalRows(rentals, films, now), [rentals, films, now]);
  const past = useMemo(() => accountHistoryRows(history, reviewed, eligibility), [history, reviewed, eligibility]);
  const filmById = useMemo(() => new Map(films.map((f) => [f.id, f])), [films]);

  if (adminOpen && authUser?.is_admin) {
    return <KioskAdmin onBack={() => onAdminOpen(false)} films={films} />;
  }

  if (prefOpen) {
    return (
      <div className={styles.kSearchPane}>
        <VersionList
          title="Version préférée"
          rows={prefRows}
          classes={{
            list: styles.kVersionList,
            title: styles.kRentalsTitle,
            row: styles.kVersionRow,
            rowSelected: styles.kVersionRowOn,
            absent: styles.kVersionAbsent,
            name: styles.kVersionName,
            sub: styles.kVersionSub,
            more: styles.kVersionMore,
            back: `${styles.kAuthBack} ${styles.kVersionBack}`,
          }}
          onPick={(pref) => void pickPref(pref)}
          onMore={() => setExpanded(true)}
          onBack={() => onPrefOpen(false)}
          busy={saving}
        />
        {failed && (
          <p className={styles.kAuthError} role="alert">
            L'enregistrement n'a pas abouti. Réessayez.
          </p>
        )}
      </div>
    );
  }

  if (handsOpen) {
    return (
      <div className={styles.kSearchPane}>
        <h2 className={styles.kRentalsTitle}>Mes mains</h2>
        <KioskHandsChoice
          onChosen={() => {
            setHandsSavedTick((tick) => tick + 1);
            onHandsOpen(false);
          }}
        />
        <button type="button" className={`${styles.kAuthBack} ${styles.kVersionBack}`} onClick={() => onHandsOpen(false)}>
          Retour
        </button>
      </div>
    );
  }

  return (
    <div className={styles.kSearchPane}>
      <button type="button" className={styles.kAuthBack} onClick={onBack}>
        Retour
      </button>
      <h2 className={styles.kRentalsTitle}>Mon compte</h2>
      <p className={styles.kAccountWho}>
        <span>{authUser?.username ?? ''}</span>
        <span className={styles.kAccountCredits}>{creditsLabel(credits)}</span>
      </p>
      <div className={styles.kBonusLine} data-testid="borne-bonus">
        <span>Bonus de la semaine</span>
        {bonus.state === 'available' ? (
          <button type="button" className={`${styles.kNoticeBtn} ${styles.kNoticeBtnPrimary} ${styles.kBonusGet}`} aria-busy={bonusBusy} onClick={() => void claimBonus(bonus.amount)}>
            {bonusButtonLabel(bonus.amount)}
          </button>
        ) : (
          <span className={styles.kBonusState}>
            {bonusGot !== null ? `+${creditsLabel(bonusGot)} reçu${bonusGot > 1 ? 's' : ''}` : bonusLineText(bonus)}
          </span>
        )}
      </div>
      {bonusFailed && <p className={styles.kBonusFail} role="alert">Le bonus n’a pas pu être reçu. Réessayez dans un instant.</p>}
      <KioskQuizLine onCreditHelp={onCreditHelp} creditHelpOpen={creditHelpOpen} />
      <button type="button" className={styles.kPrefLine} onClick={openPref}>
        <span>Version préférée</span>
        <span className={styles.kPrefValue}>
          {savedTick > 0 ? (
            <>
              <Mark ok /> Enregistré
            </>
          ) : versionPref === null ? 'Automatique' : versionName(versionPref)}
        </span>
      </button>
      <button type="button" className={styles.kPrefLine} onClick={() => onHandsOpen(true)}>
        <span>Mes mains</span>
        <span className={styles.kPrefValue}>
          {handsSavedTick > 0 ? (
            <>
              <Mark ok /> Enregistré
            </>
          ) : handTone === null ? 'À choisir' : `Teinte ${handTone}`}
        </span>
      </button>
      {!!authUser?.is_admin && (
        <button type="button" className={`${styles.kPrefLine} ${adminStyles.kAdminLine}`} onClick={() => onAdminOpen(true)}>
          <span>{ADMIN_TEXTS.ligne}</span>
        </button>
      )}

      <div className={styles.kSearchResults}>
        <h3 className={styles.kAccountSection}>En cours</h3>
        {current.length === 0 && <p className={styles.kSearchHint}>Aucune location en cours.</p>}
        <div role="list">
          {current.map((row) => {
            const film = filmById.get(row.filmId);
            return (
              <div key={row.filmId} role="listitem" className={`${styles.kSearchRow} ${styles.kAccountRow}`}>
                {film && <KioskPoster film={film} size="w185" className={styles.kSearchPoster} />}
                <span className={styles.kSearchText}>
                  <span className={styles.kSearchTitle}>{row.title}</span>
                  <span className={styles.kSearchMeta}>{row.timeLeft}</span>
                  {rentals.find((r) => r.filmId === row.filmId)?.rewindClaimed && (
                    <span className={styles.kAccountFact}>
                      <Mark ok /> Rembobiné · +1 crédit
                    </span>
                  )}
                  <ReviewLine state={reviewStateFor(row.filmId, reviewed, eligibility)} onWrite={() => onReview(row.filmId)} />
                </span>
                <span className={styles.kRentalActions}>
                  <button type="button" className={`${styles.kNoticeBtn} ${styles.kNoticeBtnPrimary} ${styles.kRentalWatch}`} onClick={() => onWatch(row.filmId)}>
                    Regarder
                  </button>
                  {canRewind(rentals.find((r) => r.filmId === row.filmId)) && (
                    <button
                      type="button"
                      className={`${styles.kNoticeBtn} ${styles.kRentalWatch}`}
                      aria-busy={rewindingId === row.filmId}
                      onClick={() => {
                        if (rewindingId === null) {
                          onRewind(row.filmId);
                          return;
                        }
                        // Jamais un appui sans réponse : un autre film se rembobine, on le dit (sauf si c'est celui-ci).
                        if (rewindingId === row.filmId) return;
                        const running = current.find((c) => c.filmId === rewindingId)?.title ?? 'Ce film';
                        onNotice({ ...rewindBusyText(running), primary: { label: 'Fermer', onPress: () => onNotice(null) } });
                      }}
                    >
                      {rewindingId === row.filmId ? 'Rembobinage…' : 'Rembobiner'}
                    </button>
                  )}
                  <button
                    type="button"
                    className={`${styles.kNoticeBtn} ${styles.kRentalWatch}`}
                    aria-busy={returningId === row.filmId}
                    onClick={() => onAskReturn(row.filmId)}
                  >
                    {returningId === row.filmId ? 'Retour…' : 'Rendre'}
                  </button>
                </span>
              </div>
            );
          })}
        </div>

        <h3 className={styles.kAccountSection}>Historique</h3>
        {past.length === 0 && <p className={styles.kSearchHint}>Aucune location terminée.</p>}
        <div role="list">
          {past.map((row, i) => {
            const film = filmById.get(row.filmId);
            const end = row.end.atMs === null ? 'terminée' : `${row.end.kind} le ${dayLabel(row.end.atMs)}`;
            return (
              <div key={`${row.filmId}-${i}`} role="listitem" className={`${styles.kSearchRow} ${styles.kAccountRow}`}>
                {film && <KioskPoster film={film} size="w185" className={styles.kSearchPoster} />}
                <span className={styles.kSearchText}>
                  <span className={styles.kSearchTitle}>{row.title}</span>
                  <span className={styles.kSearchMeta}>{end}</span>
                  <span className={styles.kAccountFact}>
                    <Mark ok={row.rewound} /> {row.rewound ? 'Rembobiné · +1 crédit' : 'Pas rembobiné'}
                  </span>
                  <span className={styles.kAccountFact}>
                    <Mark ok={row.returnedEarly} /> {row.returnedEarly ? 'Rendu en avance · +1 crédit' : 'Pas rendu en avance'}
                  </span>
                  <ReviewLine state={row.review} onWrite={() => onReview(row.filmId)} />
                </span>
              </div>
            );
          })}
        </div>

        <h3 className={styles.kAccountSection}>{MY_ORDERS_TEXTS.titre}</h3>
        {ordersFailed && <p className={styles.kSearchHint} role="alert">{MY_ORDERS_TEXTS.erreur}</p>}
        {!ordersFailed && orders !== null && orders.length === 0 && <p className={styles.kSearchHint}>{MY_ORDERS_TEXTS.vide}</p>}
        <div role="list">
          {(orders ?? []).map((order) => {
            const line = myOrderLine(order);
            return (
              <div key={order.id} role="listitem" className={`${styles.kSearchRow} ${styles.kAccountRow}`}>
                {order.posterUrl && <img src={order.posterUrl} alt="" className={styles.kSearchPoster} />}
                <span className={styles.kSearchText}>
                  <span className={styles.kSearchTitle}>{order.title}</span>
                  <span className={styles.kSearchMeta}>{line.state}</span>
                  {line.detail && <span className={styles.kAccountReason}>{line.detail}</span>}
                </span>
                {line.voir && order.filmId !== null && (
                  <span className={styles.kRentalActions}>
                    <button type="button" className={`${styles.kNoticeBtn} ${styles.kNoticeBtnPrimary} ${orderStyles.kOrderSee}`} onClick={() => onOpenFilm(order.filmId as number)}>
                      Voir la fiche
                    </button>
                  </span>
                )}
              </div>
            );
          })}
        </div>

        <KioskReservations key={`reservations-${authUser?.id ?? 0}`} onOpenFilm={onOpenFilm} onNotice={onNotice} />

        <KioskWatchlistSection key={`liste-${authUser?.id ?? 0}`} watchlist={watchlist} onOpenFilm={onOpenFilm} onNotice={onNotice} />

        <button type="button" className={`${styles.kNoticeBtn} ${styles.kAccountLogout}`} onClick={onLogout}>
          Se déconnecter
        </button>
      </div>
    </div>
  );
}
