import { useCallback, useEffect, useRef, useState } from 'react';
import api, { type ApiAdminRequest } from '../../api';
import { useStore } from '../../store';
import {
  ADMIN_TEXTS,
  REJECT_REASON_MAX,
  acceptOutcome,
  adminFailure,
  adminRequestStatus,
  applyDecision,
  clampReason,
  firstRequestLabel,
  reasonCounter,
  rejectOutcome,
  rejectReasonError,
  requestersLabel,
  sortAdminRequests,
} from './kiosk-admin-logic';
import adminStyles from './KioskAdmin.module.css';
import styles from './KioskPanels.module.css';

// L'onglet « Demandes » de la page « Administration » (spec 2026-11-30-borne-commandes-reservations, § 7.2) : une carte
// par film demandé. « Accepter » ajoute le film et lance son téléchargement ; « Refuser » exige une raison, envoyée à
// tous les demandeurs. Une action à la fois : un appui pendant qu'une autre tourne est ignoré, et le bouton en cours le
// dit (« Ajout… », « Refus… ») — jamais de bouton désactivé, qui avale l'appui sans retour sur mobile.

/** Ce que dit une carte après une action ; `retryFilmId` : le film dont le téléchargement est à relancer. */
interface CardMessage {
  text: string;
  ok: boolean;
  retryFilmId: number | null;
}

type Busy = { id: number; kind: 'accept' | 'reject' | 'retry' } | null;

export function KioskAdminRequests() {
  const fetchMe = useStore((state) => state.fetchMe);
  const [rows, setRows] = useState<ApiAdminRequest[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState<Busy>(null);
  const busyRef = useRef(false);
  const [messages, setMessages] = useState<Record<number, CardMessage>>({});
  // La demande dont le champ « Raison du refus » est ouvert, son texte et son message.
  const [refusing, setRefusing] = useState<number | null>(null);
  const [reason, setReason] = useState('');
  const [reasonError, setReasonError] = useState<string | null>(null);

  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const load = useCallback(() => {
    api.admin.getRequests().then(
      (list) => {
        if (!alive.current) return;
        setRows(sortAdminRequests(list));
        setFailed(false);
      },
      () => {
        if (alive.current) setFailed(true);
      },
    );
  }, []);
  useEffect(load, [load]);

  const say = (id: number, message: CardMessage) => setMessages((m) => ({ ...m, [id]: message }));

  /** Une action à la fois ; la liste se relit après un succès, ou quand le serveur dit la demande déjà traitée. */
  const run = async (id: number, kind: 'accept' | 'reject' | 'retry', action: () => Promise<CardMessage>, onError: (text: string) => CardMessage) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy({ id, kind });
    let reload = true;
    try {
      const message = await action();
      if (alive.current) say(id, message);
    } catch (error) {
      const failure = adminFailure(error);
      reload = failure.reload;
      // Droits perdus : le compte se relit ; sans `is_admin`, la borne ferme la page.
      if (failure.recheck) void fetchMe();
      if (alive.current) say(id, onError(failure.text));
    } finally {
      busyRef.current = false;
      if (alive.current) setBusy(null);
    }
    if (reload && alive.current) load();
  };

  const accept = (row: ApiAdminRequest) =>
    void run(
      row.id,
      'accept',
      async () => {
        const res = await api.admin.acceptRequest(row.id);
        // La carte change tout de suite (plus d'Accepter / Refuser) ; la relecture suit.
        if (alive.current) setRows((list) => list && applyDecision(list, row.id, { status: 'added' }));
        return acceptOutcome(res);
      },
      (text) => ({ text, ok: false, retryFilmId: null }),
    );

  // La relance ne change pas la demande : seul le message de la carte change.
  const retry = (id: number, filmId: number) =>
    void run(
      id,
      'retry',
      async () => {
        await api.admin.downloadFilm(filmId);
        return acceptOutcome({ filmId, downloadError: null, downloadStarted: true });
      },
      (text) => acceptOutcome({ filmId, downloadError: text, downloadStarted: false }),
    );

  const openRefuse = (id: number) => {
    if (busyRef.current) return;
    setRefusing(id);
    setReason('');
    setReasonError(null);
  };

  const confirmRefuse = (id: number) => {
    if (busyRef.current) return;
    const missing = rejectReasonError(reason);
    setReasonError(missing);
    if (missing) return;
    void run(
      id,
      'reject',
      async () => {
        const note = reason.trim();
        const { notified } = await api.admin.rejectRequest(id, note);
        if (alive.current) {
          setRefusing(null);
          setRows((list) => list && applyDecision(list, id, { status: 'rejected', admin_note: note }));
        }
        return { text: rejectOutcome(notified), ok: true, retryFilmId: null };
      },
      // Le champ reste ouvert avec son texte : rien n'est à retaper.
      (text) => ({ text, ok: false, retryFilmId: null }),
    );
  };

  if (failed && rows === null) return <p className={styles.kSearchHint} role="alert">{ADMIN_TEXTS.demandesErreur}</p>;
  if (rows === null) return <p className={styles.kSearchHint}>{ADMIN_TEXTS.chargement}</p>;
  if (rows.length === 0) return <p className={styles.kSearchHint}>{ADMIN_TEXTS.demandesVide}</p>;

  return (
    <div role="list">
      {failed && <p className={styles.kSearchHint} role="alert">{ADMIN_TEXTS.demandesErreur}</p>}
      {rows.map((row) => {
        const status = adminRequestStatus(row);
        const since = firstRequestLabel(row.first_at);
        const message = messages[row.id];
        const open = refusing === row.id && status.decide;
        const busyHere = busy?.id === row.id ? busy.kind : null;
        return (
          <div key={row.id} role="listitem">
            <div className={`${styles.kSearchRow} ${styles.kAccountRow}`}>
              {row.poster_url ? <img src={row.poster_url} alt="" className={styles.kSearchPoster} /> : <span className={styles.kSearchPoster} aria-hidden="true" />}
              <span className={styles.kSearchText}>
                <span className={styles.kSearchTitle}>{row.title}</span>
                <span className={styles.kSearchMeta}>{requestersLabel(row.requesters)}</span>
                {since && <span className={styles.kSearchMeta}>{since}</span>}
                <span className={styles.kSearchMeta}>{status.label}</span>
                {status.reason && <span className={styles.kAccountReason}>{status.reason}</span>}
                {message && (
                  <span className={`${adminStyles.kAdminMsg} ${message.ok ? '' : adminStyles.kAdminMsgErr}`} role={message.ok ? 'status' : 'alert'}>
                    {message.text}
                  </span>
                )}
              </span>
              {(status.decide && !open) || message?.retryFilmId != null ? (
                <span className={styles.kRentalActions}>
                  {status.decide && !open && (
                    <>
                      <button
                        type="button"
                        className={`${styles.kNoticeBtn} ${styles.kNoticeBtnPrimary} ${adminStyles.kAdminBtn}`}
                        aria-busy={busyHere === 'accept'}
                        onClick={() => accept(row)}
                      >
                        {busyHere === 'accept' ? ADMIN_TEXTS.accepterEnCours : ADMIN_TEXTS.accepter}
                      </button>
                      <button type="button" className={`${styles.kNoticeBtn} ${adminStyles.kAdminBtn}`} onClick={() => openRefuse(row.id)}>
                        {ADMIN_TEXTS.refuser}
                      </button>
                    </>
                  )}
                  {message?.retryFilmId != null && (
                    <button
                      type="button"
                      className={`${styles.kNoticeBtn} ${adminStyles.kAdminBtn}`}
                      aria-busy={busyHere === 'retry'}
                      onClick={() => retry(row.id, message.retryFilmId as number)}
                    >
                      {busyHere === 'retry' ? ADMIN_TEXTS.relancerEnCours : ADMIN_TEXTS.relancer}
                    </button>
                  )}
                </span>
              ) : null}
            </div>
            {open && (
              <div className={adminStyles.kAdminRefuse}>
                <label className={styles.kField}>
                  <span className={styles.kFieldLabel}>{ADMIN_TEXTS.raison}</span>
                  <textarea
                    className={`${styles.kInput} ${adminStyles.kAdminReason}`}
                    value={reason}
                    maxLength={REJECT_REASON_MAX}
                    rows={3}
                    onChange={(e) => {
                      setReason(clampReason(e.target.value));
                      if (reasonError) setReasonError(null);
                    }}
                  />
                </label>
                <p className={adminStyles.kAdminCounter} aria-live="polite">{reasonCounter(reason)}</p>
                {reasonError && (
                  <p className={styles.kAuthError} role="alert">
                    {reasonError}
                  </p>
                )}
                <div className={adminStyles.kAdminActions}>
                  <button
                    type="button"
                    className={`${styles.kNoticeBtn} ${styles.kNoticeBtnPrimary} ${adminStyles.kAdminBtn}`}
                    aria-busy={busyHere === 'reject'}
                    onClick={() => confirmRefuse(row.id)}
                  >
                    {busyHere === 'reject' ? ADMIN_TEXTS.refuserEnCours : ADMIN_TEXTS.confirmer}
                  </button>
                  <button
                    type="button"
                    className={`${styles.kNoticeBtn} ${adminStyles.kAdminBtn}`}
                    onClick={() => {
                      if (!busyRef.current) setRefusing(null);
                    }}
                  >
                    {ADMIN_TEXTS.annuler}
                  </button>
                </div>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
