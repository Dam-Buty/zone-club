import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { getUserFromSession } from "@/lib/session";
import { listUnseenNotices } from "@/lib/notices";

// GET — Les avis non vus du compte (moins de 30 jours)
export async function GET() {
  const cookieStore = await cookies();
  const user = getUserFromSession(cookieStore.get("session")?.value);
  if (!user)
    return NextResponse.json({ error: "Non authentifié" }, { status: 401 });

  return NextResponse.json({ notices: listUnseenNotices(user.id) });
}
