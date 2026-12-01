import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
import { getUserFromSession } from "@/lib/session";
import { removeWatch } from "@/lib/watchlist";

// DELETE — Retire un film de la liste (idempotent : { ok: true } même s'il n'y était pas)
export async function DELETE(
  _request: NextRequest,
  { params }: { params: Promise<{ filmId: string }> },
) {
  const cookieStore = await cookies();
  const user = getUserFromSession(cookieStore.get("session")?.value);
  if (!user)
    return NextResponse.json({ error: "Non authentifié" }, { status: 401 });

  const { filmId } = await params;
  const id = Number(filmId);
  if (!Number.isInteger(id) || id <= 0)
    return NextResponse.json({ error: "filmId invalide" }, { status: 400 });

  removeWatch(user.id, id);
  return NextResponse.json({ ok: true });
}
