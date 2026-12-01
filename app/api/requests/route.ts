import { NextRequest, NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { getMyRequests, requestFilm, RequestError } from '@/lib/requests';
import { getUserFromSession } from '@/lib/session';

// « Mes commandes » : état déduit, plus récentes d'abord.
export async function GET() {
    const cookieStore = await cookies();
    const user = getUserFromSession(cookieStore.get('session')?.value);

    if (!user) {
        return NextResponse.json({ error: 'Non authentifié' }, { status: 401 });
    }

    return NextResponse.json(getMyRequests(user.id));
}

/** Le titre est rangé tel quel et relu dans les avis : coupé à cette longueur. */
const MAX_TITLE_LENGTH = 200;

// Commander un film, ou rejoindre la commande d'un autre. Accepte le corps du Minitel `{ tmdb_id, title, poster_url }`.
export async function POST(request: NextRequest) {
    const cookieStore = await cookies();
    const user = getUserFromSession(cookieStore.get('session')?.value);

    if (!user) {
        return NextResponse.json({ error: 'Non authentifié' }, { status: 401 });
    }

    const body = await request.json().catch(() => null);
    const { tmdb_id, title, poster_url } = (body ?? {}) as { tmdb_id?: unknown; title?: unknown; poster_url?: unknown };

    if (typeof tmdb_id !== 'number' || !Number.isInteger(tmdb_id) || tmdb_id <= 0) {
        return NextResponse.json({ error: 'Film inconnu.' }, { status: 400 });
    }
    const cleanTitle = typeof title === 'string' ? title.trim().slice(0, MAX_TITLE_LENGTH) : '';
    if (!cleanTitle) {
        return NextResponse.json({ error: 'Titre du film manquant.' }, { status: 400 });
    }

    try {
        const result = requestFilm(user, { tmdbId: tmdb_id, title: cleanTitle, posterUrl: typeof poster_url === 'string' ? poster_url : null });
        return NextResponse.json(result);
    } catch (err) {
        if (err instanceof RequestError) {
            const status = err.code === 'limit' ? 429 : 409;
            const body = err.code === 'in-catalogue'
                ? { code: err.code, filmId: err.filmId, error: err.message }
                : { code: err.code, error: err.message };
            return NextResponse.json(body, { status });
        }
        return NextResponse.json({ error: (err as Error).message }, { status: 400 });
    }
}
