import { NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { listReservations } from '@/lib/reservations';
import { getUserFromSession } from '@/lib/session';

// GET — « Mes réservations » : les exemplaires tenus d'abord, puis la file, par date (lib/reservations.ts).
export async function GET() {
    const cookieStore = await cookies();
    const user = getUserFromSession(cookieStore.get('session')?.value);
    if (!user) {
        return NextResponse.json({ error: 'Non authentifié' }, { status: 401 });
    }

    return NextResponse.json({ items: listReservations(user.id) });
}
