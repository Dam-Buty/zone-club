import { useEffect, useState } from 'react';
import api, { type AdminStats } from '../../api';
import { ADMIN_TABS, ADMIN_TEXTS, adminStatsRows, type AdminTab } from './kiosk-admin-logic';
import { KioskAdminFilms } from './KioskAdminFilms';
import { KioskAdminRequests } from './KioskAdminRequests';
import { KioskOrder } from './KioskOrder';
import type { Film } from '../../types';
import adminStyles from './KioskAdmin.module.css';
import styles from './KioskPanels.module.css';

// La page « Administration » de la borne (spec 2026-11-30-borne-commandes-reservations, § 7) : ouverte depuis la ligne
// « Administration » de « Mon compte », pour les seuls comptes administrateurs ; les routes /api/admin/* vérifient
// `is_admin` de leur côté. Elle remplace le contenu de « Mon compte » ; « Retour » et le geste retour y ramènent.

/** Les onglets construits : tous. */
const BUILT_TABS: readonly AdminTab[] = ['tableau', 'demandes', 'films', 'ajouter'];

/** Tableau de bord : relu à chaque ouverture de l'onglet. */
function AdminDashboard() {
  const [stats, setStats] = useState<AdminStats | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let alive = true;
    api.admin.getStats().then(
      (s) => {
        if (alive) setStats(s);
      },
      () => {
        if (alive) setFailed(true);
      },
    );
    return () => {
      alive = false;
    };
  }, []);

  if (failed) return <p className={styles.kSearchHint} role="alert">{ADMIN_TEXTS.statsErreur}</p>;
  if (!stats) return <p className={styles.kSearchHint}>{ADMIN_TEXTS.chargement}</p>;
  return (
    <div role="list">
      {adminStatsRows(stats).map((row) => (
        <div key={row.label} role="listitem" className={adminStyles.kAdminStat}>
          <span>{row.label}</span>
          <span className={`${adminStyles.kAdminStatValue} ${row.hot ? adminStyles.kAdminStatHot : ''}`}>{row.value}</span>
        </div>
      ))}
    </div>
  );
}

/** `films` : le catalogue de la borne, pour dire « Déjà au catalogue » même si le suivi du serveur est en échec. */
export function KioskAdmin({ onBack, films }: { onBack: () => void; films?: Film[] }) {
  const [tab, setTab] = useState<AdminTab>('tableau');
  const tabs = ADMIN_TABS.filter((t) => BUILT_TABS.includes(t.id));
  const tabName = tabs.find((t) => t.id === tab)?.label ?? '';

  return (
    <div className={styles.kSearchPane}>
      <button type="button" className={styles.kAuthBack} onClick={onBack}>
        Retour
      </button>
      <h2 className={styles.kRentalsTitle}>{ADMIN_TEXTS.titre}</h2>
      <div className={adminStyles.kAdminTabs} role="tablist" aria-label="Rubriques de l'administration">
        {tabs.map(({ id, label }) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={id === tab}
            className={`${adminStyles.kAdminTab} ${id === tab ? adminStyles.kAdminTabOn : ''}`}
            onClick={() => setTab(id)}
          >
            {label}
          </button>
        ))}
      </div>
      <div className={styles.kSearchResults} role="tabpanel" aria-label={tabName}>
        {tab === 'tableau' && <AdminDashboard />}
        {tab === 'demandes' && <KioskAdminRequests />}
        {tab === 'films' && <KioskAdminFilms />}
        {tab === 'ajouter' && <KioskOrder mode="admin" films={films} />}
      </div>
    </div>
  );
}
