import webpush from "web-push";
import { db } from "./db";

interface PushSubscriptionRecord {
  id: number;
  user_id: number;
  endpoint: string;
  p256dh: string;
  auth: string;
}

// Configure VAPID keys
const vapidPublicKey = process.env.VAPID_PUBLIC_KEY || "";
const vapidPrivateKey = process.env.VAPID_PRIVATE_KEY || "";
const vapidSubject = process.env.VAPID_SUBJECT || "mailto:admin@lazone.at";

if (vapidPublicKey && vapidPrivateKey) {
  webpush.setVapidDetails(vapidSubject, vapidPublicKey, vapidPrivateKey);
}

export function savePushSubscription(
  userId: number,
  subscription: { endpoint: string; keys: { p256dh: string; auth: string } },
): void {
  db.prepare(
    `INSERT INTO push_subscriptions (user_id, endpoint, p256dh, auth)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(endpoint) DO UPDATE SET user_id = ?, p256dh = ?, auth = ?`,
  ).run(
    userId,
    subscription.endpoint,
    subscription.keys.p256dh,
    subscription.keys.auth,
    userId,
    subscription.keys.p256dh,
    subscription.keys.auth,
  );
}

export function getUserPushSubscriptions(
  userId: number,
): PushSubscriptionRecord[] {
  return db
    .prepare("SELECT * FROM push_subscriptions WHERE user_id = ?")
    .all(userId) as PushSubscriptionRecord[];
}

/** Retire l'abonnement d'un appareil, à condition qu'il soit à ce compte. `false` si rien n'a été retiré. */
export function removePushSubscription(
  userId: number,
  endpoint: string,
): boolean {
  return (
    db
      .prepare("DELETE FROM push_subscriptions WHERE user_id = ? AND endpoint = ?")
      .run(userId, endpoint).changes > 0
  );
}

/** Au démarrage du serveur : sans clés, aucune notification ne part, et rien d'autre ne le dit. Jamais de valeur. */
export function warnIfVapidMissing(): void {
  if (!vapidPublicKey || !vapidPrivateKey) {
    console.warn("[push] clés VAPID absentes : aucune notification ne partira");
  }
}

/** Rend le nombre d'envois réussis (0 sans clés, 0 sans abonnement). */
export async function sendPushNotification(
  userId: number,
  payload: { title: string; body: string; data?: Record<string, unknown> },
): Promise<number> {
  if (!vapidPublicKey || !vapidPrivateKey) return 0;

  const subscriptions = getUserPushSubscriptions(userId);
  let sent = 0;

  for (const sub of subscriptions) {
    const pushSubscription = {
      endpoint: sub.endpoint,
      keys: {
        p256dh: sub.p256dh,
        auth: sub.auth,
      },
    };

    try {
      await webpush.sendNotification(
        pushSubscription,
        JSON.stringify(payload),
      );
      sent += 1;
    } catch (err: unknown) {
      const statusCode =
        err && typeof err === "object" && "statusCode" in err
          ? (err as { statusCode: number }).statusCode
          : 0;
      if (statusCode === 410 || statusCode === 404) {
        // Subscription expired or invalid — remove
        db.prepare("DELETE FROM push_subscriptions WHERE id = ?").run(sub.id);
      } else {
        // Ni l'endpoint ni une clé : seulement le code de réponse.
        console.warn("[push] envoi refusé", statusCode);
      }
    }
  }
  return sent;
}
