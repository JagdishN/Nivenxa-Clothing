import { getChessSession } from '@/lib/chess/chessAuth'
import { aiConfigured, beginAiRequest, callModel, finishAiRequest } from '@/lib/chess/aiUsage'
import { handleExtractScoresheet } from '@/lib/chess/aiRoutes'

// Signed-in players only. Every check (sign-in, declared and real size, file signature, PDF page cap, per-account limits,
// concurrency, duplicates) runs in src/lib/chess/aiRoutes.ts BEFORE the AI provider is called.
export async function POST(request: Request) {
  return handleExtractScoresheet(request, {
    getSession: getChessSession,
    configured: aiConfigured,
    begin: beginAiRequest,
    finish: finishAiRequest,
    callModel,
  })
}
