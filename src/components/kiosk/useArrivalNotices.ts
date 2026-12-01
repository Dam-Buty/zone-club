// L'avis à l'arrivée (spec 2026-11-30, § 4) : à l'ouverture de la borne, les avis non vus du compte (commande arrivée,
// film réservé revenu…) s'affichent un par un, chacun une seule fois — le serveur le marque vu à l'affichage.
// Ces avis restent sur notre serveur : aucune notification ne passe par un service tiers (décision du 30/11/2026).
import { useEffect, useRef, useState } from 'react';
import { me, type ApiNotice } from '../../api';
import { useStore } from '../../store';
import type { Film } from '../../types';
import { NOTICE_LABELS, noticeView } from './kiosk-account-logic';
import type { KioskNoticeSpec } from './KioskNotice';

interface ArrivalNoticesOptions {
  /** La borne est au repos, la proposition de retour est réglée et aucun message n'est ouvert. */
  active: boolean;
  onNotice: (notice: KioskNoticeSpec | null) => void;
  /** « Voir la fiche » : ouvre la fiche de ce film. */
  onOpenFilm: (film: Film) => void;
  films: Film[];
}

export function useArrivalNotices({ active, onNotice, onOpenFilm, films }: ArrivalNoticesOptions): void {
  // La file des avis lus, une seule fois par ouverture de la borne ; `null` tant qu'elle n'est pas lue.
  // Elle appartient à un compte : changer de compte (déconnexion, autre visiteur) la vide.
  const accountId = useStore((state) => state.authUser?.id);
  const queue = useRef<ApiNotice[] | null>(null);
  const loading = useRef(false);
  const owner = useRef(accountId);
  if (owner.current !== accountId) {
    owner.current = accountId;
    queue.current = null;
    loading.current = false;
  }
  const [loaded, setLoaded] = useState(0);
  const latest = useRef({ onNotice, onOpenFilm, films });
  latest.current = { onNotice, onOpenFilm, films };

  useEffect(() => {
    if (!active || accountId === undefined) return;
    if (queue.current === null) {
      if (loading.current) return;
      loading.current = true;
      // Une réponse arrivée pour un autre compte que l'actuel est ignorée.
      const forAccount = accountId;
      me.getNotices()
        .then((r) => { if (owner.current === forAccount) queue.current = r.notices; })
        // Un échec réseau : rien à montrer, la prochaine ouverture réessaiera.
        .catch(() => { if (owner.current === forAccount) queue.current = []; })
        .finally(() => setLoaded((n) => n + 1));
      return;
    }
    const next = queue.current.shift();
    if (!next) return;
    const { onNotice: notify, onOpenFilm: open, films: catalogue } = latest.current;
    const film = next.filmId === null ? undefined : catalogue.find((f) => f.id === next.filmId);
    const view = noticeView(next, film !== undefined);
    // Vu dès l'affichage : si la page se recharge ensuite, l'avis ne revient pas.
    void me.markNoticeSeen(next.id).catch(() => {});
    const close = () => notify(null);
    notify({
      title: view.title,
      body: view.body,
      primary:
        view.primary === 'voir' && film
          ? { label: NOTICE_LABELS.voir, onPress: () => { close(); open(film); } }
          : { label: NOTICE_LABELS.fermer, onPress: close },
      secondary: view.secondary ? { label: NOTICE_LABELS.later, onPress: close } : undefined,
    });
  }, [active, loaded, accountId]);
}
