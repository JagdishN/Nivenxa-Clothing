/** A number typed into a form: the number, or null when the field is empty, missing or not a plain number. Nothing unreadable ever becomes 0 (RV-09, RV-15, RV-16). */
export function formNumber(fd: FormData, name: string): number | null {
  const raw = fd.get(name)
  if (typeof raw !== 'string' || !/^\s*-?\d+(\.\d+)?\s*$/.test(raw)) return null
  const n = Number(raw)
  return Number.isFinite(n) ? n : null
}
