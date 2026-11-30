import { NextRequest, NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { acceptRequest, rejectRequest, updateRequestStatus, RequestError } from '@/lib/requests';
import { getUserFromSession } from '@/lib/session';

const MAX_REASON_LENGTH = 300;

const NOT_PENDING = { code: 'not-pending', error: 'Cette demande a déjà été traitée.' };

export async function PATCH(
    request: NextRequest,
    { params }: { params: Promise<{ id: string }> }
) {
    const cookieStore = await cookies();
    const user = getUserFromSession(cookieStore.get('session')?.value);

    if (!user?.is_admin) {
        return NextResponse.json({ error: 'Non autorisé' }, { status: 403 });
    }

    const { id: idStr } = await params;
    const requestId = parseInt(idStr);
    const { status, admin_note } = await request.json();

    if (!['approved', 'rejected', 'added'].includes(status)) {
        return NextResponse.json({ error: 'Statut invalide' }, { status: 400 });
    }

    if (status === 'added') {
        try {
            return NextResponse.json(await acceptRequest(requestId));
        } catch (err) {
            if (err instanceof RequestError && err.code === 'not-pending') {
                return NextResponse.json(NOT_PENDING, { status: 409 });
            }
            const message = err instanceof Error ? err.message : '';
            if (message === 'Demande introuvable') {
                return NextResponse.json({ error: 'Demande non trouvée' }, { status: 404 });
            }
            // Double appui : l'autre requête a ajouté le film entre-temps (films.tmdb_id est UNIQUE).
            if (message.includes('UNIQUE')) {
                return NextResponse.json(NOT_PENDING, { status: 409 });
            }
            return NextResponse.json(
                { error: "TMDB ne répond pas : le film n'a pas été ajouté. Réessayez." },
                { status: 502 },
            );
        }
    }

    if (status === 'rejected') {
        const reason = typeof admin_note === 'string' ? admin_note.slice(0, MAX_REASON_LENGTH) : null;
        try {
            return NextResponse.json({ notified: rejectRequest(requestId, reason) });
        } catch {
            return NextResponse.json({ error: 'Demande non trouvée' }, { status: 404 });
        }
    }

    // `approved` : ancien comportement, pour la télé.
    updateRequestStatus(requestId, status, admin_note);
    return NextResponse.json({ success: true });
}
