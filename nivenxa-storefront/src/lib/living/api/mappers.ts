import type { DashboardResponse, FlatLedgerResponse, LedgerTransaction as ContractTransaction, MeResponse, PaymentHistoryResponse, PaymentMethod } from '@nivenxa/contracts'
import type { Apartment, Bill, Flat, MaintenanceMonth, Payment } from '../types'
import type { FlatLedgerHistory } from '../queries'
import type { MembershipRow } from './access'

// Pure mappers from the existing, authoritative server calculations to the API contract. They COPY numbers; they never recompute a balance or a bill.

export function toLedgerResponse(flatId: string, h: FlatLedgerHistory): FlatLedgerResponse {
  return { flatId, openingBalance: h.openingBalance, closingBalance: h.closingBalance, transactions: h.transactions.map((t): ContractTransaction => ({ ...t })) }
}

export function toPaymentHistory(flatId: string, payments: Payment[]): PaymentHistoryResponse {
  const sorted = [...payments].sort((a, b) => b.payment_date.localeCompare(a.payment_date) || b.created_at.localeCompare(a.created_at))
  return { flatId, payments: sorted.map((p) => ({ id: p.id, periodId: p.maintenance_month_id, amount: p.amount, paymentDate: p.payment_date, method: p.method as PaymentMethod, receiptNo: p.receipt_no })) }
}

export function toDashboard(apartment: Pick<Apartment, 'name'>, flat: Pick<Flat, 'id'>, period: MaintenanceMonth | null, bill: Bill | null, payments: Payment[]): DashboardResponse {
  // Residents only see a bill once its period is published (same rule as the web owner home); a draft period is "not billed".
  const published = period !== null && period.status === 'published' && bill !== null
  const real = payments.filter((p) => p.method !== 'advance')
  const last = [...real].sort((a, b) => b.payment_date.localeCompare(a.payment_date) || b.created_at.localeCompare(a.created_at))[0]
  return {
    flatId: flat.id,
    apartmentName: apartment.name,
    currentPeriod: published ? { id: period.id, periodStart: period.month, periodEnd: period.period_end, dueDate: period.due_date } : null,
    billStatus: published ? bill.payment_status : 'not_billed',
    outstanding: published ? Math.max(0, bill.balance_remaining) : 0,
    totalDue: published ? bill.total_due : 0,
    lastPayment: last ? { amount: last.amount, paymentDate: last.payment_date } : null,
  }
}

export function toMe(
  userId: string,
  memberships: MembershipRow[],
  apartments: Array<{ id: string; name: string }>,
  flats: Array<{ id: string; flat_no: string; owner_name: string | null }>
): MeResponse {
  const apt = new Map(apartments.map((a) => [a.id, a.name]))
  const flat = new Map(flats.map((f) => [f.id, f]))
  return {
    userId,
    memberships: memberships
      .filter((m) => m.user_id === userId && apt.has(m.apartment_id)) // a membership whose apartment is not visible is never listed
      .map((m) => {
        const f = m.flat_id ? flat.get(m.flat_id) : undefined
        return { membershipId: m.id, apartmentId: m.apartment_id, apartmentName: apt.get(m.apartment_id)!, role: m.role, flat: f ? { id: f.id, flatNo: f.flat_no, ownerName: f.owner_name } : null }
      }),
  }
}
