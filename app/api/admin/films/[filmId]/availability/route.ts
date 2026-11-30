import { NextRequest, NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { setFilmAvailability } from '@/lib/films';
import { notifyRequestersOfFilm } from '@/lib/requests';
import { getUserFromSession } from '@/lib/session';

export async function PATCH(
    request: NextRequest,
    { params }: { params: Promise<{ filmId: string }> }
) {
    const cookieStore = await cookies();
    const user = getUserFromSession(cookieStore.get('session')?.value);

    if (!user?.is_admin) {
        return NextResponse.json({ error: 'Non autorisé' }, { status: 403 });
    }

    const { filmId: filmIdStr } = await params;
    const filmId = parseInt(filmIdStr);
    const { available } = await request.json();

    setFilmAvailability(filmId, available);
    // Le film devient visible : ses demandeurs en sont prévenus (une seule fois, voir lib/requests.ts).
    if (available === true) notifyRequestersOfFilm(filmId);
    return NextResponse.json({ success: true });
}
