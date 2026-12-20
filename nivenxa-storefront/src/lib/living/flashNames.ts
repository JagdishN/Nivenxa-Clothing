// Names shared by src/proxy.ts and flash.ts (no server imports here: the proxy loads this file).
/** The one-time message on its way from a server action to the next page. */
export const FLASH_COOKIE = 'living_flash'
/** The same message, handed to that page by the proxy, which removes the cookie. Never accepted from outside. */
export const FLASH_HEADER = 'x-living-flash'

/** How long a message is handed to the requests that follow the action (ms). */
export const FLASH_KEEP_MS = 3000
/** May the proxy drop the message now? Yes when a whole page is loaded with it (that page shows it for certain), when it is older than a few seconds, and when its time cannot be read. */
export function flashIsSpent(raw: string, wholePage: boolean, now: number): boolean {
  if (wholePage) return true
  try { const at = Number(JSON.parse(raw)?.at); return !(at > 0 && now - at >= 0 && now - at < FLASH_KEEP_MS) } catch { return true }
}
