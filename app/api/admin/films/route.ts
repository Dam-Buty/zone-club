import { NextRequest, NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { addFilmFromTmdb } from '@/lib/films';
import { markRequestsAdded } from '@/lib/requests';
import { getUserFromSession } from '@/lib/session';

export async function POST(request: NextRequest) {
    const cookieStore = await cookies();
    const user = getUserFromSession(cookieStore.get('session')?.value);

    if (!user?.is_admin) {
        return NextResponse.json({ error: 'Non autorisé' }, { status: 403 });
    }

    const { tmdb_id } = await request.json();

    let film;
    try {
        film = await addFilmFromTmdb(tmdb_id);
    } catch (err) {
        return NextResponse.json({ error: (err as Error).message }, { status: 400 });
    }

    // Le film était peut-être commandé : ses demandes passent « ajoutées », l'administrateur n'a plus à les trancher.
    // Le film est ajouté : un échec ici est journalisé, il ne fait pas échouer l'ajout.
    try {
        markRequestsAdded(film.tmdb_id);
    } catch (err) {
        console.warn('[commandes] demandes non mises à jour', (err as Error).message);
    }
    return NextResponse.json({ film });
}
