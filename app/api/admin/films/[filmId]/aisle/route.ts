import { NextRequest, NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { setFilmAisle, setFilmNouveaute, setFilmStock } from '@/lib/films';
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
    const body = await request.json();

    if ('aisle' in body) {
        setFilmAisle(filmId, body.aisle);
    }
    if ('is_nouveaute' in body) {
        setFilmNouveaute(filmId, body.is_nouveaute);
    }
    if ('stock' in body) {
        setFilmStock(filmId, body.stock);
    }
    // Le stock a changé (à la main, ou par la nouveauté qui le règle) : un exemplaire ajouté sert la file ; un stock
    // baissé ne retire aucune tenue (lib/reservations.ts). Le changement est fait : un échec est journalisé.
    if ('stock' in body || 'is_nouveaute' in body) {
        try {
            advanceQueue(filmId);
        } catch (err) {
            console.warn('[réservations] file non avancée', (err as Error).message);
        }
    }

    return NextResponse.json({ success: true });
}
