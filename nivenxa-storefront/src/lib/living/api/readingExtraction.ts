import Anthropic from '@anthropic-ai/sdk'

// Extraction PROVIDERS for meter-reading photographs. Server-only. A provider turns ONE photograph into proposed items (label and value exactly as written, with uncertainty flags); it never decides a meter, never writes a reading and is never sent anything but the
// image and a fixed prompt (no resident, flat list or apartment data). Two providers exist:
//   * 'simulated'  : a deterministic stand-in for automated tests. It reads a payload that the TEST embedded after the image data ("NXSIM:" + JSON). It is available only outside production and only when NIVENXA_EXTRACTION_PROVIDER=simulated. Tests using it prove the workflow, NOT the quality of any real extraction.
//   * 'anthropic'  : the real provider (Claude with vision), used when ANTHROPIC_API_KEY is set. Its genuine behaviour has NOT been integration-tested against real meter photographs in this development phase.
export interface ExtractedItem { label: string; value: string; label_uncertain: boolean; value_uncertain: boolean; note?: string }
export interface ExtractionResult { items: ExtractedItem[]; tokensIn: number; tokensOut: number }
export interface ExtractionProvider { name: 'simulated' | 'anthropic'; model: string; extract(bytes: Uint8Array, mime: string): Promise<ExtractionResult> }
export class ExtractionError extends Error { constructor(message: string) { super(message) } }

const MAX_ITEMS = 200
/** Keeps only well-formed items; every field is trimmed and bounded. Values stay TEXT as written: the database decides whether they are numbers. */
export function normaliseItems(raw: unknown): ExtractedItem[] {
  if (!Array.isArray(raw)) throw new ExtractionError('The provider did not return a list of readings.')
  const out: ExtractedItem[] = []
  for (const r of raw.slice(0, MAX_ITEMS)) {
    if (typeof r !== 'object' || r === null) continue
    const o = r as Record<string, unknown>
    const label = typeof o.label === 'string' || typeof o.label === 'number' ? String(o.label).trim().slice(0, 60) : ''
    const value = typeof o.value === 'string' || typeof o.value === 'number' ? String(o.value).trim().slice(0, 40) : ''
    if (!label && !value) continue
    out.push({ label, value, label_uncertain: o.label_uncertain === true || o.label_confidence === 'low', value_uncertain: o.value_uncertain === true || o.value_confidence === 'low', ...(typeof o.note === 'string' && o.note.trim() ? { note: o.note.trim().slice(0, 300) } : {}) })
  }
  return out
}

const MARK = 'NXSIM:'
export const simulatedProvider: ExtractionProvider = {
  name: 'simulated', model: 'simulated-1',
  async extract(bytes) {
    const text = Buffer.from(bytes).toString('latin1'); const at = text.lastIndexOf(MARK)
    if (at < 0) throw new ExtractionError('No readable meter values were found in this photograph.')
    let payload: { items?: unknown; fail?: unknown }
    try { payload = JSON.parse(text.slice(at + MARK.length)) } catch { throw new ExtractionError('The simulated provider could not parse its payload.') }
    if (typeof payload.fail === 'string') throw new ExtractionError(payload.fail.slice(0, 200))
    return { items: normaliseItems(payload.items), tokensIn: 1000 + bytes.length % 7, tokensOut: 200 }
  },
}

const PROMPT = `You are reading photographs of water meters or of a handwritten or printed meter-reading sheet. For every reading you can see, report what is WRITTEN, exactly as written. Respond with ONLY a JSON array, no markdown fences, no other text:
[{"label": "<the meter serial number or flat number exactly as written>", "value": "<the reading exactly as written, with any decimal point, as text>", "label_uncertain": true|false, "value_uncertain": true|false, "note": "<optional: what is unclear>"}]
Rules: never guess. If a digit or the label is smudged, cut off, ambiguous or shows glare, still report what you can see but set the matching *_uncertain flag to true and say what is unclear in the note. If a reading or its label is completely illegible, omit that item. Do not correct, round, add or remove decimal points or digits. Do not infer a label that is not visible.`

let client: Anthropic | null = null
export function anthropicProvider(): ExtractionProvider {
  const model = process.env.NIVENXA_EXTRACTION_MODEL || 'claude-sonnet-5-5'
  return {
    name: 'anthropic', model,
    async extract(bytes, mime) {
      if (!client) client = new Anthropic()
      try {
        const res = await client.messages.create({
          model, max_tokens: 4000, thinking: { type: 'adaptive' }, output_config: { effort: 'low' },
          messages: [{ role: 'user', content: [{ type: 'image', source: { type: 'base64', media_type: mime as 'image/jpeg' | 'image/png' | 'image/webp', data: Buffer.from(bytes).toString('base64') } }, { type: 'text', text: PROMPT }] }],
        })
        const block = res.content.find((b): b is Anthropic.TextBlock => b.type === 'text')
        const cleaned = (block?.text ?? '[]').trim().replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '')
        let parsed: unknown
        try { parsed = JSON.parse(cleaned) } catch { throw new ExtractionError('The provider answer could not be understood.') }
        return { items: normaliseItems(parsed), tokensIn: res.usage?.input_tokens ?? 0, tokensOut: res.usage?.output_tokens ?? 0 }
      } catch (e) {
        if (e instanceof ExtractionError) throw e
        throw new ExtractionError(e instanceof Anthropic.RateLimitError ? 'The extraction service is busy: try again shortly.' : 'The extraction service could not read this photograph.')
      }
    },
  }
}

/** The provider this environment allows, or null (extraction not configured). The simulated provider never runs in production. */
export function chooseProvider(): ExtractionProvider | null {
  if (process.env.NIVENXA_EXTRACTION_PROVIDER === 'simulated' && process.env.NODE_ENV !== 'production') return simulatedProvider
  if (process.env.ANTHROPIC_API_KEY) return anthropicProvider()
  return null
}
/** Cost in micro-USD (one micro-USD per token per USD-per-million-tokens). Rates are recorded for tracking only; nothing is limited or charged. */
export function costMicro(tokensIn: number, tokensOut: number): number {
  const rin = Number(process.env.NIVENXA_EXTRACTION_RATE_IN ?? 3), rout = Number(process.env.NIVENXA_EXTRACTION_RATE_OUT ?? 15)
  return Math.max(0, Math.round(tokensIn * (Number.isFinite(rin) ? rin : 3) + tokensOut * (Number.isFinite(rout) ? rout : 15)))
}
