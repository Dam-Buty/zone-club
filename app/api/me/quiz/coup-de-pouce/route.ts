import { NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { getUserFromSession } from '@/lib/session';
import { QuizError, claimStarterGift } from '@/lib/quiz';
import { quizErrorResponse } from '@/lib/quiz-http';

// POST — le coup de pouce du débutant : 2 crédits, une seule fois dans la vie du compte. Refus : 409 `closed`.
export async function POST() {
    const cookieStore = await cookies();
    const user = getUserFromSession(cookieStore.get('session')?.value);
    if (!user) {
        return NextResponse.json({ error: 'Non authentifié' }, { status: 401 });
    }

    try {
        return NextResponse.json(claimStarterGift(user.id, Date.now()));
    } catch (e) {
        if (e instanceof QuizError) return quizErrorResponse(e);
        throw e;
    }
}
