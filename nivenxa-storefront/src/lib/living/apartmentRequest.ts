// RV-08: which apartment a button was pressed for. Every screen of the dashboard sends the apartment it shows with each Server Action (ActionGuard puts it in this header). The server compares it with the
// apartment the person is working in NOW, found from the database, before any action does anything. A screen that is out of date, or one whose apartment could not be told, therefore cannot save into another
// apartment. The header is never trusted for anything else: who may do what is decided from the person's membership, as before.
export const APARTMENT_HEADER = 'x-living-apartment'

export interface ActionRequest {
  /** True when this request runs a Server Action (not the page that is shown afterwards). */
  action: boolean
  /** The apartment the screen showed; null when the request does not say. */
  shown: string | null
}

/** Reads it from the request's headers. A form sent by the browser itself, before the page's program was running, is an action too, and it cannot say which apartment it was for. */
export function readActionRequest(h: { get: (name: string) => string | null }): ActionRequest {
  const shown = h.get(APARTMENT_HEADER) || null
  if (h.get('next-action')) return { action: true, shown }
  // after an action, the server fetches the next page with the same headers, but as an ordinary page request (it carries `rsc`)
  return { action: !h.get('rsc') && /^(multipart\/form-data|application\/x-www-form-urlencoded)/i.test(h.get('content-type') ?? ''), shown }
}

/** 'ok', or why an action must not go on. */
export function checkActionApartment(req: ActionRequest, apartmentId: string): 'ok' | 'other_apartment' | 'not_said' {
  if (!req.action) return 'ok'
  if (!req.shown) return 'not_said'
  return req.shown === apartmentId ? 'ok' : 'other_apartment'
}
