import { NextRequest, NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { cancelReservation, reserve, ReservationError } from '@/lib/reservations';
import { getUserFromSession } from '@/lib/session';

// Réserver un film loué (spec 2026-11-30-borne-commandes-reservations, § 8). `filmId` = `films.id` interne. Aucun corps
// lu : le droit de dépasser la limite de 3 vient de la ligne `users` relue par la session, jamais du visiteur.

function parseFilmId(raw: string): number | null {
    const id = Number(raw);
    return Number.isInteger(id) && id > 0 ? id : null;
}

// POST — Entre en fin de file : `{ rank }`, ou `{ error, code }` (404 film inconnu, 400 sinon).
export async function POST(
    _request: NextRequest,
    { params }: { params: Promise<{ filmId: string }> }
) {
    const cookieStore = await cookies();
    const user = getUserFromSession(cookieStore.get('session')?.value);
    if (!user) {
        return NextResponse.json({ error: 'Non authentifié' }, { status: 401 });
    }

    const filmId = parseFilmId((await params).filmId);
    if (filmId === null) {
        return NextResponse.json({ error: 'Film inconnu.', code: 'not-found' }, { status: 404 });
    }

    try {
        return NextResponse.json(reserve(user.id, filmId, !!user.is_admin));
    } catch (err) {
        if (err instanceof ReservationError) {
            return NextResponse.json(
                { error: err.message, code: err.code },
                { status: err.code === 'not-found' ? 404 : 400 },
            );
        }
        throw err;
    }
}

// DELETE — Quitte la file, ou rend l'exemplaire tenu (il passe au suivant). Idempotent : `{ ok: true }` même sans
// réservation en cours.
export async function DELETE(
    _request: NextRequest,
    { params }: { params: Promise<{ filmId: string }> }
) {
    const cookieStore = await cookies();
    const user = getUserFromSession(cookieStore.get('session')?.value);
    if (!user) {
        return NextResponse.json({ error: 'Non authentifié' }, { status: 401 });
    }

    const filmId = parseFilmId((await params).filmId);
    if (filmId === null) {
        return NextResponse.json({ error: 'Film inconnu.', code: 'not-found' }, { status: 404 });
    }

    cancelReservation(user.id, filmId);
    return NextResponse.json({ ok: true });
}
