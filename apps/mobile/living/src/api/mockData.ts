// SYNTHETIC demonstration data only: no real person, apartment or amount. It implements the @nivenxa/contracts shapes and nothing else.
import type { DashboardResponse, FlatLedgerResponse, MaintenanceSummaryResponse, MeResponse, PaymentHistoryResponse, WaterSummaryResponse } from '@nivenxa/contracts'

export const DEMO_EMAIL_HINT = 'resident@example.test'
/** Any valid email is accepted by the mock; this is the only code it accepts. */
export const DEMO_CODE = '123456'

export const ME: MeResponse = {
  userId: '00000000-0000-4000-8000-000000000001',
  memberships: [
    { membershipId: 'm1', apartmentId: 'a1', apartmentName: 'Demo Heights', role: 'owner', flat: { id: 'f101', flatNo: '101', ownerName: 'Demo Resident' } },
    { membershipId: 'm2', apartmentId: 'a1', apartmentName: 'Demo Heights', role: 'owner', flat: { id: 'f102', flatNo: '102', ownerName: 'Demo Resident' } },
    { membershipId: 'm3', apartmentId: 'a2', apartmentName: 'Sample Residency', role: 'treasurer', flat: { id: 'f201', flatNo: 'A-5', ownerName: 'Demo Resident' } },
  ],
}

const period = { id: 'p-2026-12', periodStart: '2026-12-01', periodEnd: '2026-12-31', dueDate: '2027-01-10' }
export const DASHBOARDS: Record<string, DashboardResponse> = {
  f101: { flatId: 'f101', apartmentName: 'Demo Heights', currentPeriod: period, billStatus: 'partial', outstanding: 1250, totalDue: 3450, lastPayment: { amount: 2200, paymentDate: '2026-12-05' } },
  f102: { flatId: 'f102', apartmentName: 'Demo Heights', currentPeriod: period, billStatus: 'paid', outstanding: 0, totalDue: 3450, lastPayment: { amount: 3450, paymentDate: '2026-12-02' } },
  f201: { flatId: 'f201', apartmentName: 'Sample Residency', currentPeriod: null, billStatus: 'not_billed', outstanding: 0, totalDue: 0, lastPayment: null },
}
/** A flat in an apartment the demo user does NOT belong to: used to prove cross-apartment reads are refused. */
DASHBOARDS.f999 = { flatId: 'f999', apartmentName: 'Other Towers', currentPeriod: null, billStatus: 'not_billed', outstanding: 0, totalDue: 0, lastPayment: null }
export const MAINTENANCE: Record<string, MaintenanceSummaryResponse> = {
  f101: { flatId: 'f101', period, lineItems: [{ label: 'Common maintenance', amount: 2400 }, { label: 'Lift and generator', amount: 450 }, { label: 'Sinking fund', amount: 600 }], total: 3450 },
  f102: { flatId: 'f102', period, lineItems: [{ label: 'Common maintenance', amount: 2400 }, { label: 'Lift and generator', amount: 450 }, { label: 'Sinking fund', amount: 600 }], total: 3450 },
  f201: { flatId: 'f201', period: null, lineItems: [], total: 0 },
}
export const WATER: Record<string, WaterSummaryResponse> = {
  f101: { flatId: 'f101', month: '2026-12', previousReading: 1480, currentReading: 1512, consumption: 32, charge: 640, basis: 'metered' },
  f102: { flatId: 'f102', month: '2026-12', previousReading: 980, currentReading: 1004, consumption: 24, charge: 480, basis: 'metered' },
  f201: { flatId: 'f201', month: null, previousReading: null, currentReading: null, consumption: null, charge: null, basis: null },
}
export const PAYMENTS: Record<string, PaymentHistoryResponse> = {
  f101: { flatId: 'f101', payments: [
    { id: 'pay2', periodId: 'p-2026-12', amount: 2200, paymentDate: '2026-12-05', method: 'upi', receiptNo: 'DEMO-2026-12-101-001' },
    { id: 'pay1', periodId: 'p-2026-11', amount: 3300, paymentDate: '2026-11-04', method: 'bank_transfer', receiptNo: 'DEMO-2026-11-101-001' },
  ] },
  f102: { flatId: 'f102', payments: [{ id: 'pay3', periodId: 'p-2026-12', amount: 3450, paymentDate: '2026-12-02', method: 'cash', receiptNo: 'DEMO-2026-12-102-001' }] },
  f201: { flatId: 'f201', payments: [] },
}
export const LEDGERS: Record<string, FlatLedgerResponse> = {
  f101: { flatId: 'f101', openingBalance: 0, closingBalance: 1250, transactions: [
    { kind: 'opening', date: '2026-11-01', amount: 0, balance: 0 },
    { kind: 'bill', date: '2026-11-01', periodStart: '2026-11-01', periodEnd: '2026-11-30', amount: 3300, balance: 3300 },
    { kind: 'payment', date: '2026-11-04', method: 'bank_transfer', referenceNote: null, amount: 3300, balance: 0 },
    { kind: 'bill', date: '2026-12-01', periodStart: '2026-12-01', periodEnd: '2026-12-31', amount: 3450, balance: 3450 },
    { kind: 'payment', date: '2026-12-05', method: 'upi', referenceNote: null, amount: 2200, balance: 1250 },
  ] },
  f102: { flatId: 'f102', openingBalance: -500, closingBalance: -500, transactions: [{ kind: 'opening', date: '2026-11-01', amount: -500, balance: -500 }] },
  f201: { flatId: 'f201', openingBalance: 0, closingBalance: 0, transactions: [] },
}
