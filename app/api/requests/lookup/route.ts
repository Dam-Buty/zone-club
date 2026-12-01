import { NextRequest, NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { lookupRequests } from '@/lib/requests';
import { getUserFromSession } from '@/lib/session';

const MAX_LOOKUP_IDS = 20;

// GET /api/requests/lookup?ids=1,2,3 : pour chaque film TMDB, au catalogue ? disponible ? commandé ? par moi ?
export async function GET(request: NextRequest) {
    const cookieStore = await cookies();
    const user = getUserFromSession(cookieStore.get('session')?.value);

    if (!user) {
        return NextResponse.json({ error: 'Non authentifié' }, { status: 401 });
    }

    const raw = request.nextUrl.searchParams.get('ids') ?? '';
    const ids = raw.split(',').map((s) => s.trim()).filter(Boolean).map(Number);
    if (ids.length === 0 || ids.some((n) => !Number.isInteger(n) || n <= 0)) {
        return NextResponse.json({ error: 'ids invalides' }, { status: 400 });
    }
    if (ids.length > MAX_LOOKUP_IDS) {
        return NextResponse.json({ error: `${MAX_LOOKUP_IDS} identifiants au plus` }, { status: 400 });
    }

    return NextResponse.json(lookupRequests(user.id, [...new Set(ids)]));
}
