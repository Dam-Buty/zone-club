import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
import { getUserFromSession } from "@/lib/session";
import { listWatch, addWatch } from "@/lib/watchlist";

// GET — La liste « À voir plus tard » du compte, le plus récent d'abord
export async function GET() {
  const cookieStore = await cookies();
  const user = getUserFromSession(cookieStore.get("session")?.value);
  if (!user)
    return NextResponse.json({ error: "Non authentifié" }, { status: 401 });

  return NextResponse.json({ items: listWatch(user.id) });
}

// POST { filmId } — Range un film dans la liste (idempotent ; 404 si le film n'existe pas ou est invisible)
export async function POST(request: NextRequest) {
  const cookieStore = await cookies();
  const user = getUserFromSession(cookieStore.get("session")?.value);
  if (!user)
    return NextResponse.json({ error: "Non authentifié" }, { status: 401 });

  const body = await request.json().catch(() => null);
  const filmId = Number(body?.filmId);
  if (!Number.isInteger(filmId) || filmId <= 0)
    return NextResponse.json({ error: "filmId invalide" }, { status: 400 });

  if (!addWatch(user.id, filmId))
    return NextResponse.json({ error: "Film inconnu." }, { status: 404 });

  return NextResponse.json({ ok: true });
}
