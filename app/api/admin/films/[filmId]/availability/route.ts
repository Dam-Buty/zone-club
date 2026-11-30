import { NextRequest, NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { setFilmAvailability } from '@/lib/films';
import { notifyRequestersOfFilm } from '@/lib/requests';
import { advanceQueue } from '@/lib/reservations';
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
    // Le film devient visible : ses demandeurs en sont prévenus (une seule fois, voir lib/requests.ts), et sa file de
    // réservations, gelée tant qu'il était invisible, est servie. Le changement est fait : un avis qui échoue est
    // journalisé, il ne fait pas échouer la route.
    if (available === true) {
        try {
            notifyRequestersOfFilm(filmId);
            advanceQueue(filmId);
        } catch (err) {
            console.warn('[commandes] avis non créés', (err as Error).message);
        }
    }
    return NextResponse.json({ success: true });
}
