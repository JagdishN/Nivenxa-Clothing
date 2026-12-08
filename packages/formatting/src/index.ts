/** Locale-aware money and date formatting from decimal strings or numbers. Pure; uses only the standard Intl API available in Node, browsers and Hermes. */
export function formatMoney(amount: number, currency: string, locale = 'en-IN'): string {
  return new Intl.NumberFormat(locale, { style: 'currency', currency }).format(amount)
}
export function formatDate(iso: string, locale = 'en-IN', timeZone = 'Asia/Kolkata'): string {
  return new Intl.DateTimeFormat(locale, { timeZone, day: '2-digit', month: '2-digit', year: 'numeric' }).format(new Date(iso))
}
