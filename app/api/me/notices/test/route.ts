import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { getUserFromSession } from "@/lib/session";
import { checkRateLimit } from "@/lib/rate-limit";
import { notify } from "@/lib/notices";

// POST — Envoie un avis d'essai au compte (un par minute)
export async function POST() {
  const cookieStore = await cookies();
  const user = getUserFromSession(cookieStore.get("session")?.value);
  if (!user)
    return NextResponse.json({ error: "Non authentifié" }, { status: 401 });

  if (checkRateLimit(`notice-test:${user.id}`, 1, 60_000) !== null)
    return NextResponse.json({ error: "Un essai par minute." }, { status: 429 });

  const { sent } = await notify(user.id, {
    kind: "essai",
    filmId: null,
    title: "Zone Club",
    body: "Notification d'essai : tout fonctionne sur cet appareil.",
  });
  return NextResponse.json({ ok: true, sent });
}
