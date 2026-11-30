// État des notifications d'un navigateur : fonction pure, sans import, pour se charger telle quelle dans un test node.
// Les lectures du navigateur et les actions vivent dans push-client.ts, qui ré-exporte ceci.

export type PushState =
  | 'indisponible'
  | 'non-pris-en-charge'
  | 'ecran-accueil'
  | 'refusees'
  | 'desactivees'
  | 'activees';

export interface PushStateInput {
  hasKey: boolean;
  hasServiceWorker: boolean;
  hasPushManager: boolean;
  isIos: boolean;
  standalone: boolean;
  permission: 'default' | 'granted' | 'denied';
  subscribed: boolean;
}

/** Ordre : pas de clé, iOS hors écran d'accueil, ni service worker ni PushManager, refus, abonné, sinon désactivées. */
export function pushState(i: PushStateInput): PushState {
  if (!i.hasKey) return 'indisponible';
  if (i.isIos && !i.standalone) return 'ecran-accueil';
  if (!i.hasServiceWorker || !i.hasPushManager) return 'non-pris-en-charge';
  if (i.permission === 'denied') return 'refusees';
  if (i.permission === 'granted' && i.subscribed) return 'activees';
  return 'desactivees';
}
