import { NextRequest, NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { getUserFromSession } from '@/lib/session';
import { db } from '@/lib/db';
import { parseHandToneBody, writeHandTone } from '@/lib/hand-tone';

// PATCH — la teinte des mains du visiteur, choisie à la borne (spec des mains, § 6.4). Corps : `{ tone }`, de 1 à 6.
// Session requise ; un corps illisible ou une valeur hors de 1 à 6 est refusé sans rien écrire. La réponse dit ce qui
// est enregistré : le magasin ne change qu'après elle.
export async function PATCH(request: NextRequest) {
    const cookieStore = await cookies();
    const user = getUserFromSession(cookieStore.get('session')?.value);
    if (!user) return NextResponse.json({ error: 'Non authentifié' }, { status: 401 });

    let json: unknown;
    try {
        json = await request.json();
    } catch {
        json = undefined;
    }
    const parsed = parseHandToneBody(json);
    if (!parsed.ok) return NextResponse.json({ error: 'Teinte inconnue' }, { status: 400 });

    try {
        writeHandTone(db, user.id, parsed.tone);
    } catch (err) {
        console.error('me/hands PATCH error:', err instanceof Error ? err.message : 'inconnue');
        return NextResponse.json({ error: 'Enregistrement impossible' }, { status: 500 });
    }
    return NextResponse.json({ hand_tone: parsed.tone });
}
