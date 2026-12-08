import { getChessSession } from '@/lib/chess/chessAuth'
import { aiConfigured, beginAiRequest, callModel, finishAiRequest } from '@/lib/chess/aiUsage'
import { handleGameLessons } from '@/lib/chess/aiRoutes'

// Signed-in players only. Every check (sign-in, size, content, per-account limits, concurrency, duplicates) runs in
// src/lib/chess/aiRoutes.ts BEFORE the AI provider is called; see aiRequestRules.ts for the limits.
export async function POST(request: Request) {
  return handleGameLessons(request, {
    getSession: getChessSession,
    configured: aiConfigured,
    begin: beginAiRequest,
    finish: finishAiRequest,
    callModel,
  })
}
