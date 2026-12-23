// PLATFORM CONTRACT, Living v1: read-only flat ledger, payment history and resident dashboard.
// GET /api/v1/living/flats/{flatId}/ledger, GET /api/v1/living/flats/{flatId}/payments, GET /api/v1/living/flats/{flatId}/dashboard.
// All amounts are computed ON THE SERVER (decimal numbers with two decimals). Clients display them; they never recompute balances.

export type PaymentMethod = 'cash' | 'upi' | 'bank_transfer' | 'cheque' | 'other' | 'advance'

export type LedgerTransaction =
  | { kind: 'opening'; date: string; amount: number; balance: number }
  | { kind: 'bill'; date: string; periodStart: string; periodEnd: string; amount: number; balance: number }
  | { kind: 'payment'; date: string; method: PaymentMethod; referenceNote: string | null; amount: number; balance: number }
  | { kind: 'resident_expense'; date: string; expenseId: string; description: string; amount: number; balance: number }
  | { kind: 'reimbursement_settlement'; date: string; settlementType: string; amount: number; balance: number }

export interface FlatLedgerResponse {
  flatId: string
  /** Positive: the flat owes the association. Negative: an advance is on file. */
  openingBalance: number
  transactions: LedgerTransaction[]
  closingBalance: number
}

export interface PaymentRecord {
  id: string
  periodId: string
  amount: number
  paymentDate: string
  method: PaymentMethod
  receiptNo: string | null
}
export interface PaymentHistoryResponse {
  flatId: string
  payments: PaymentRecord[]
}

export type BillStatus = 'unpaid' | 'partial' | 'paid' | 'not_billed'
export interface DashboardResponse {
  flatId: string
  apartmentName: string
  /** The latest PUBLISHED period; null when nothing has been published yet. */
  currentPeriod: { id: string; periodStart: string; periodEnd: string; dueDate: string | null } | null
  billStatus: BillStatus
  /** Amount still owed for the current period (never negative). */
  outstanding: number
  /** Total billed for the current period. */
  totalDue: number
  lastPayment: { amount: number; paymentDate: string } | null
}
