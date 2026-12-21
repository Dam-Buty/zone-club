import { useEffect, useId, useRef, type ReactNode } from 'react';
import styles from './KioskPanels.module.css';

/** Un message dans l'écran de la borne : un titre, un texte (sauf pour un message d'une seule ligne), un ou deux boutons. */
export type KioskNoticeSpec = {
  title: string;
  body?: string;
  /** Une ligne par élément, sous le texte. */
  lines?: string[];
  /** Posé entre le texte et les boutons (les six mains du choix de la teinte). */
  content?: ReactNode;
  /** Facultatif : un message qui n'a que son contenu (« Vos mains ») n'a pas de bouton ; le focus va alors au dialogue. */
  primary?: { label: string; onPress: () => void };
  secondary?: { label: string; onPress: () => void };
};

export function KioskNotice({ title, body, lines, content, primary, secondary }: KioskNoticeSpec) {
  const titleId = useId();
  const primaryRef = useRef<HTMLButtonElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);

  // Le bouton principal reçoit le focus à l'ouverture, et à chaque nouveau message ; sans bouton, c'est le dialogue.
  const linesKey = lines?.join('\n');
  useEffect(() => {
    (primaryRef.current ?? dialogRef.current)?.focus();
  }, [title, body, linesKey]);

  return (
    <div className={styles.kNoticeScrim}>
      <div ref={dialogRef} tabIndex={-1} className={styles.kNotice} role="dialog" aria-modal="true" aria-labelledby={titleId}>
        <h2 id={titleId} className={styles.kNoticeTitle}>{title}</h2>
        {body && <p className={styles.kNoticeBody}>{body}</p>}
        {lines && lines.length > 0 && (
          <ul className={styles.kNoticeList}>
            {lines.map((line, i) => <li key={i}>{line}</li>)}
          </ul>
        )}
        {content}
        {(primary || secondary) && (
        <div className={styles.kNoticeActions}>
          {secondary && (
            <button type="button" className={styles.kNoticeBtn} onClick={secondary.onPress}>
              {secondary.label}
            </button>
          )}
          {primary && (
            <button
              ref={primaryRef}
              type="button"
              className={`${styles.kNoticeBtn} ${styles.kNoticeBtnPrimary}`}
              onClick={primary.onPress}
            >
              {primary.label}
            </button>
          )}
        </div>
        )}
      </div>
    </div>
  );
}
