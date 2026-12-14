import { NextRequest, NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { getUserFromSession } from '@/lib/session';
import { QuizError, answerQuestion } from '@/lib/quiz';
import { quizErrorResponse } from '@/lib/quiz-http';

// POST { choice: number | null } — répond à la question (`null` : temps écoulé). Idempotent côté serveur.
export async function POST(
    request: NextRequest,
    { params }: { params: Promise<{ id: string }> },
) {
    const cookieStore = await cookies();
    const user = getUserFromSession(cookieStore.get('session')?.value);
    if (!user) {
        return NextResponse.json({ error: 'Non authentifié' }, { status: 401 });
    }

    const { id } = await params;
    const questionId = Number(id);
    if (!Number.isInteger(questionId) || questionId <= 0) {
        return NextResponse.json({ error: 'Question introuvable', code: 'not-found' }, { status: 404 });
    }

    let choice: unknown;
    try {
        choice = ((await request.json()) as { choice?: unknown } | null)?.choice;
    } catch {
        return NextResponse.json({ error: 'Corps de requête illisible', code: 'invalid' }, { status: 400 });
    }
    if (choice !== null && typeof choice !== 'number') {
        return NextResponse.json({ error: 'Réponse invalide', code: 'invalid' }, { status: 400 });
    }

    try {
        return NextResponse.json(answerQuestion(user.id, questionId, choice, Date.now()));
    } catch (e) {
        if (e instanceof QuizError) return quizErrorResponse(e);
        throw e;
    }
}
