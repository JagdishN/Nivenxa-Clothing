// Pure validators for the finance API (shared by clients for immediate feedback and by the server, which re-validates). No server code, no framework.
import type { CreateExpenseRequest, ExpenseActionRequest } from '@nivenxa/contracts'
import { isIsoDate, isMoneyAmount, isUuid } from './index'

export type Validation<T> = { ok: true; value: T } | { ok: false; field: string; message: string }
const fail = (field: string, message: string): { ok: false; field: string; message: string } => ({ ok: false, field, message })
const CODE = /^[A-Z][A-Z0-9_]{1,40}$/
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

export function validateCreateExpense(body: unknown): Validation<CreateExpenseRequest> {
  if (!isObj(body)) return fail('body', 'A JSON object is required.')
  const { category, description, amount, expenseDate, recognitionDate, treatment, funding, vendorId, vendorName, paidByFlatId, fundCode } = body
  if (typeof category !== 'string' || !CODE.test(category)) return fail('category', 'A category code is required.')
  if (typeof description !== 'string' || description.trim().length < 1 || description.length > 500) return fail('description', 'A description of 1 to 500 characters is required.')
  if (!isMoneyAmount(amount) || amount <= 0) return fail('amount', 'An amount greater than zero is required.')
  if (!isIsoDate(expenseDate)) return fail('expenseDate', 'A date (YYYY-MM-DD) is required.')
  if (!isIsoDate(recognitionDate)) return fail('recognitionDate', 'A date (YYYY-MM-DD) is required.')
  if (treatment !== undefined && treatment !== 'operating' && treatment !== 'capital' && treatment !== 'prepaid') return fail('treatment', 'Treatment must be operating, capital or prepaid.')
  if (funding !== 'payable' && funding !== 'bank' && funding !== 'cash' && funding !== 'resident' && funding !== 'reserve') return fail('funding', 'Funding must be payable, bank, cash, resident or reserve.')
  if (vendorId !== undefined && !isUuid(vendorId)) return fail('vendorId', 'A valid vendor id is required.')
  if (vendorName !== undefined && (typeof vendorName !== 'string' || vendorName.length > 200)) return fail('vendorName', 'The vendor name is too long.')
  if (paidByFlatId !== undefined && !isUuid(paidByFlatId)) return fail('paidByFlatId', 'A valid flat id is required.')
  if (funding === 'payable' && vendorId === undefined) return fail('vendorId', 'A vendor is required for an unpaid invoice.')
  if (funding === 'resident' && paidByFlatId === undefined) return fail('paidByFlatId', 'The flat that paid is required for a resident-funded expense.')
  if (funding !== 'resident' && paidByFlatId !== undefined) return fail('paidByFlatId', 'Only a resident-funded expense names a paying flat.')
  if (fundCode !== undefined && (typeof fundCode !== 'string' || !CODE.test(fundCode))) return fail('fundCode', 'A fund code is invalid.')
  return { ok: true, value: { category, description: description.trim(), amount, expenseDate, recognitionDate, treatment, funding, vendorId, vendorName, paidByFlatId, fundCode } }
}

export function validateExpenseAction(action: string, body: unknown): Validation<ExpenseActionRequest> {
  const b = isObj(body) ? body : {}
  const reason = typeof b.reason === 'string' ? b.reason.trim() : undefined
  const decision = b.decision
  const date = b.date
  if (date !== undefined && !isIsoDate(date)) return fail('date', 'A date (YYYY-MM-DD) is required.')
  if ((action === 'reject' || action === 'void') && (reason === undefined || reason.length < 3 || reason.length > 500)) return fail('reason', 'A reason of 3 to 500 characters is required.')
  if (action === 'decide-recovery' && decision !== 'none' && decision !== 'recover') return fail('decision', 'The decision must be none or recover.')
  return { ok: true, value: { reason, decision: decision as ExpenseActionRequest['decision'], date: date as string | undefined } }
}

/** An idempotency key: 8 to 120 characters of letters, digits, dash, underscore, colon or dot. */
export const isIdempotencyKey = (v: unknown): v is string => typeof v === 'string' && /^[A-Za-z0-9_:.-]{8,120}$/.test(v)
