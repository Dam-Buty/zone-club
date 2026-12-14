import { NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { getUserFromSession } from '@/lib/session';
import { QuizError, askQuestion, quizStatus } from '@/lib/quiz';
import { quizErrorResponse } from '@/lib/quiz-http';

// GET — l'état du Hess Quizz : partie en cours et sa question ouverte, parties encore jouables cette semaine, ou porte
// fermée (jamais en cache).
export async function GET() {
    const cookieStore = await cookies();
    const user = getUserFromSession(cookieStore.get('session')?.value);
    if (!user) {
        return NextResponse.json({ error: 'Non authentifié' }, { status: 401 });
    }

    return NextResponse.json(quizStatus(user.id, Date.now()), { headers: { 'Cache-Control': 'no-store' } });
}

// POST — pose une question (rend celle qui est déjà ouverte). Refus : 409 `closed`.
export async function POST() {
    const cookieStore = await cookies();
    const user = getUserFromSession(cookieStore.get('session')?.value);
    if (!user) {
        return NextResponse.json({ error: 'Non authentifié' }, { status: 401 });
    }

    try {
        return NextResponse.json(await askQuestion(user.id, Date.now()), { headers: { 'Cache-Control': 'no-store' } });
    } catch (e) {
        if (e instanceof QuizError) return quizErrorResponse(e);
        throw e;
    }
}
