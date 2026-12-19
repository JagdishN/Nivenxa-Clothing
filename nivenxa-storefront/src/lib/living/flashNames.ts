// Names shared by src/proxy.ts and flash.ts (no server imports here: the proxy loads this file).
/** The one-time message on its way from a server action to the next page. */
export const FLASH_COOKIE = 'living_flash'
/** The same message, handed to that page by the proxy, which removes the cookie. Never accepted from outside. */
export const FLASH_HEADER = 'x-living-flash'
