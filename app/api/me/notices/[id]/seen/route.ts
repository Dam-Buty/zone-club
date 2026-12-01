import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
import { getUserFromSession } from "@/lib/session";
import { markNoticeSeen } from "@/lib/notices";

// POST — Marque un avis comme vu (404 : pas à ce compte, déjà vu, ou identifiant invalide)
export async function POST(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const cookieStore = await cookies();
  const user = getUserFromSession(cookieStore.get("session")?.value);
  if (!user)
    return NextResponse.json({ error: "Non authentifié" }, { status: 401 });

  const { id } = await params;
  const noticeId = Number(id);
  if (!Number.isInteger(noticeId) || !markNoticeSeen(user.id, noticeId))
    return NextResponse.json({ error: "Avis introuvable" }, { status: 404 });

  return NextResponse.json({ ok: true });
}
