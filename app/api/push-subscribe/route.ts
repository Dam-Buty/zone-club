import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
import { getUserFromSession } from "@/lib/session";
import { savePushSubscription, removePushSubscription } from "@/lib/push";

// POST — Register a push subscription
export async function POST(request: NextRequest) {
  const cookieStore = await cookies();
  const user = getUserFromSession(cookieStore.get("session")?.value);
  if (!user)
    return NextResponse.json({ error: "Non authentifié" }, { status: 401 });

  const { subscription } = await request.json();

  if (!subscription?.endpoint || !subscription?.keys?.p256dh || !subscription?.keys?.auth) {
    return NextResponse.json(
      { error: "Subscription invalide" },
      { status: 400 },
    );
  }

  try {
    savePushSubscription(user.id, subscription);
    return NextResponse.json({ ok: true });
  } catch (err) {
    console.error('push-subscribe POST error:', err);
    return NextResponse.json(
      { error: "Erreur interne" },
      { status: 500 },
    );
  }
}

// DELETE — Retire l'abonnement push d'un appareil
export async function DELETE(request: NextRequest) {
  const cookieStore = await cookies();
  const user = getUserFromSession(cookieStore.get("session")?.value);
  if (!user)
    return NextResponse.json({ error: "Non authentifié" }, { status: 401 });

  const { endpoint } = await request.json().catch(() => ({}));
  if (typeof endpoint !== "string" || !endpoint)
    return NextResponse.json({ error: "Endpoint invalide" }, { status: 400 });

  try {
    removePushSubscription(user.id, endpoint);
    return NextResponse.json({ ok: true });
  } catch (err) {
    console.error('push-subscribe DELETE error:', err);
    return NextResponse.json({ error: "Erreur interne" }, { status: 500 });
  }
}
