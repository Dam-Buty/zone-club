import { NextResponse } from 'next/server';
import type { QuizError, QuizErrorCode } from './quiz';

// Le Hess Quizz : le statut HTTP de chaque refus du quiz, commun aux routes de /api/me/quiz.
const STATUS: Record<QuizErrorCode, number> = {
  'not-found': 404,
  closed: 409,
  invalid: 400,
};

export function quizErrorResponse(e: QuizError): NextResponse {
  return NextResponse.json({ error: e.message, code: e.code }, { status: STATUS[e.code] });
}
