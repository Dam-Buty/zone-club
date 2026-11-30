// Abonnement du navigateur aux notifications (Web Push). Toutes les fonctions sont sûres dans un navigateur sans
// Notification, service worker ou PushManager : elles rendent un état, elles ne lèvent pas.
// ⚠️ `navigator.serviceWorker.ready` ne se résout jamais quand aucun worker n'est enregistré (développement) :
// on lit toujours getRegistration(), qui rend undefined dans ce cas (enablePush n'attend `ready` que si une
// inscription existe déjà sans worker actif, et avec un délai).
import { pushSubscribe } from '../api';
import { pushState, type PushState } from './push-state';

export { pushState };
export type { PushState };

const VAPID_KEY = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;

/** Clé publique base64url → octets, forme exigée par applicationServerKey. */
function decodeKey(base64url: string): Uint8Array<ArrayBuffer> {
  const padded = base64url.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(base64url.length / 4) * 4, '=');
  const raw = atob(padded);
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

function isIos(): boolean {
  if (typeof navigator === 'undefined') return false;
  return /iPhone|iPad|iPod/.test(navigator.userAgent)
    || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1); // iPadOS se présente comme un Mac
}

function isStandalone(): boolean {
  if (typeof window === 'undefined') return false;
  // Le manifeste déclare `display: fullscreen` : les deux modes comptent comme « écran d'accueil ».
  return window.matchMedia?.('(display-mode: standalone)').matches
    || window.matchMedia?.('(display-mode: fullscreen)').matches
    || (navigator as unknown as { standalone?: boolean }).standalone === true;
}

function permission(): 'default' | 'granted' | 'denied' {
  return typeof Notification === 'undefined' ? 'default' : Notification.permission;
}

async function currentSubscription(): Promise<PushSubscription | null> {
  try {
    if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return null;
    const reg = await navigator.serviceWorker.getRegistration();
    return (await reg?.pushManager?.getSubscription()) ?? null;
  } catch {
    return null;
  }
}

export async function readPushState(): Promise<PushState> {
  const hasSw = typeof navigator !== 'undefined' && 'serviceWorker' in navigator;
  const sub = await currentSubscription();
  return pushState({
    hasKey: !!VAPID_KEY,
    hasServiceWorker: hasSw,
    hasPushManager: typeof window !== 'undefined' && 'PushManager' in window,
    isIos: isIos(),
    standalone: isStandalone(),
    permission: permission(),
    subscribed: sub !== null,
  });
}

/** À appeler sur un geste de l'utilisateur : seul endroit du code qui demande la permission. */
export async function enablePush(): Promise<PushState> {
  try {
    const avant = await readPushState();
    if (avant === 'indisponible' || avant === 'ecran-accueil' || avant === 'non-pris-en-charge') return avant;
    let reg = await navigator.serviceWorker.getRegistration();
    if (!reg || !VAPID_KEY) return 'non-pris-en-charge';
    const result = await Notification.requestPermission();
    if (result !== 'granted') return readPushState();
    // Première visite : le service worker est enregistré mais s'installe encore ; subscribe() exige un worker actif.
    // On attend `ready`, au plus 15 s (il ne se résout jamais si le worker échoue) ; au-delà, on rend l'état relu.
    if (!reg.active) {
      const prete = await Promise.race([
        navigator.serviceWorker.ready,
        new Promise<null>((resolve) => setTimeout(() => resolve(null), 15_000)),
      ]);
      if (!prete) return readPushState();
      reg = prete;
    }
    const subscription = (await reg.pushManager.getSubscription())
      ?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: decodeKey(VAPID_KEY) }));
    try {
      await pushSubscribe.subscribe(subscription.toJSON() as PushSubscriptionJSON);
    } catch {
      // Le serveur n'a rien reçu : on ne laisse pas un abonnement du navigateur que lui seul connaît,
      // sinon l'état rendrait « activées » sans qu'aucune notification n'arrive.
      try { await subscription.unsubscribe(); } catch { /* rien de plus à défaire */ }
      return 'desactivees';
    }
  } catch {
    // Permission refusée, navigateur sans push : l'état relu ci-dessous dit où l'on en est.
  }
  return readPushState();
}

/** Désabonne côté serveur d'abord (il a besoin de la session), puis dans le navigateur. */
export async function disablePush(): Promise<PushState> {
  try {
    const sub = await currentSubscription();
    if (sub) {
      await pushSubscribe.unsubscribe(sub.endpoint);
      await sub.unsubscribe();
    }
  } catch {
    // On rend l'état réel.
  }
  return readPushState();
}

/** Compte connecté : renvoie l'abonnement existant au serveur (il a pu être posé sous un autre compte). */
export async function resyncPush(): Promise<void> {
  try {
    if (permission() !== 'granted') return;
    const sub = await currentSubscription();
    if (!sub) return;
    await pushSubscribe.subscribe(sub.toJSON() as PushSubscriptionJSON);
  } catch {
    // Silencieux : le prochain compte connecté réessaiera.
  }
}

/** Avant la déconnexion : le serveur oublie cet appareil pour ce compte. L'abonnement du navigateur reste. Ne lève jamais. */
export async function detachPushForLogout(): Promise<void> {
  try {
    const sub = await currentSubscription();
    if (sub) await pushSubscribe.unsubscribe(sub.endpoint);
  } catch {
    // Une déconnexion ne doit jamais échouer à cause des notifications.
  }
}
