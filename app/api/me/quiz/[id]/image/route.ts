import { NextRequest, NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { getUserFromSession } from '@/lib/session';
import { QuizError, questionImageSource } from '@/lib/quiz';
import { quizErrorResponse } from '@/lib/quiz-http';
import { TmdbImageError, getTmdbImageBytes } from '@/lib/tmdb-image';
import { cropDetail, revealImage } from '@/lib/quiz-image';

// GET — l'image d'une question, réservée à son visiteur. Tant que la question est ouverte, seul le détail recadré
// sort (jamais l'image entière ni son chemin) ; une fois répondue, l'image entière. C'est la base qui décide, pas
// le paramètre d'adresse `?revele=1`, qui ne sert qu'à faire recharger l'image au navigateur.
export async function GET(
    _request: NextRequest,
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
        return NextResponse.json({ error: 'Image introuvable', code: 'not-found' }, { status: 404 });
    }

    try {
        const source = questionImageSource(user.id, questionId);
        if (!source) {
            return NextResponse.json({ error: 'Image introuvable', code: 'not-found' }, { status: 404 });
        }
        const { bytes } = await getTmdbImageBytes('w1280', source.imagePath);
        const jpeg = source.revealed ? await revealImage(bytes) : await cropDetail(bytes, source.crop);
        return new NextResponse(new Uint8Array(jpeg), {
            headers: { 'Content-Type': 'image/jpeg', 'Cache-Control': 'no-store' },
        });
    } catch (e) {
        if (e instanceof QuizError) return quizErrorResponse(e);
        if (e instanceof TmdbImageError) {
            return NextResponse.json({ error: 'Image indisponible' }, { status: e.status });
        }
        throw e;
    }
}
