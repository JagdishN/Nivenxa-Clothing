// PLATFORM CONTRACT, Living v1 (DRAFT, served by the mock API only; no backend endpoint exists yet): maintenance and water bill summaries for one flat.
// GET /api/v1/living/flats/{flatId}/maintenance and GET /api/v1/living/flats/{flatId}/water. Amounts are computed on the server.

export interface MaintenanceLineItem { label: string; amount: number }
export interface MaintenanceSummaryResponse {
  flatId: string
  period: { id: string; periodStart: string; periodEnd: string; dueDate: string | null } | null
  lineItems: MaintenanceLineItem[]
  /** Sum of the flat's maintenance share for the period (server-computed). */
  total: number
}

export interface WaterSummaryResponse {
  flatId: string
  month: string | null
  previousReading: number | null
  currentReading: number | null
  /** Litres or units, as the apartment measures them. */
  consumption: number | null
  charge: number | null
  /** 'metered' when the flat has its own reading; 'shared' when charged from a common pool. */
  basis: 'metered' | 'shared' | null
}
