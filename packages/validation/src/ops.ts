// Operation registry for the water and maintenance APIs (shared by web and mobile for immediate feedback; the server re-validates and the DATABASE decides). Each operation names ONE database function
// and how request fields map to its parameters. No financial figure is computed here. Pure TypeScript, no framework.
import { isIsoDate, isMoneyAmount, isUuid } from './index'
import type { Validation } from './finance'

type FieldType = 'uuid' | 'date' | 'month' | 'text' | 'money' | 'number' | 'int' | 'bool' | 'enum' | 'uuidlist' | 'allocations'
export interface Field { key: string; type: FieldType; required?: boolean; max?: number; values?: readonly string[]; positive?: boolean; /** int: inclusive bounds */ lo?: number; hi?: number; param: string }
export interface Operation { scope: 'apartment' | 'period'; fn: string; scopeParam: string; fields: Field[]; /** the database function needs an idempotency key (header) */ keyParam?: string; /** cross-field rule: return a problem or null */ check?: (b: Record<string, unknown>) => { field: string; message: string } | null }

const f = (key: string, type: FieldType, param: string, extra: Partial<Field> = {}): Field => ({ key, type, param, ...extra })
export const WATER_SOURCE_KINDS = ['municipal', 'public_tanker', 'private_tanker', 'borewell', 'other'] as const
export const OPERATIONS: Record<string, Operation> = {
  'water/add-source': { scope: 'apartment', fn: 'biz_water_add_source', scopeParam: 'p_apartment', fields: [f('kind', 'enum', 'p_kind', { required: true, values: WATER_SOURCE_KINDS }), f('name', 'text', 'p_name', { required: true, max: 120 }), f('capacity', 'number', 'p_capacity', { positive: true }), f('supplierId', 'uuid', 'p_party'), f('connectionRef', 'text', 'p_ref', { max: 40 })] },
  'water/set-rule': { scope: 'apartment', fn: 'biz_water_set_rule', scopeParam: 'p_apartment', fields: [f('method', 'enum', 'p_method', { required: true, values: ['cost_recovery', 'rate'] }), f('rate', 'number', 'p_rate', { positive: true }), f('commonPolicy', 'enum', 'p_common_policy', { required: true, values: ['pro_rata', 'absorb', 'equal_share'] })],
    check: (b) => (b.method === 'rate' && b.rate === undefined ? { field: 'rate', message: 'A rate per unit is required for rate billing.' } : null) },
  'water/add-meter': { scope: 'apartment', fn: 'biz_water_add_meter', scopeParam: 'p_apartment', fields: [f('scope', 'enum', 'p_scope', { required: true, values: ['flat', 'common', 'source'] }), f('flatId', 'uuid', 'p_flat'), f('sourceId', 'uuid', 'p_source'), f('serial', 'text', 'p_serial', { required: true, max: 60 }), f('installedOn', 'date', 'p_installed_on', { required: true })],
    check: (b) => (b.scope === 'flat' && !b.flatId ? { field: 'flatId', message: 'A flat meter needs the flat.' } : b.scope === 'source' && !b.sourceId ? { field: 'sourceId', message: 'A source meter needs the source.' } : null) },
  'water/enter-reading': { scope: 'apartment', fn: 'biz_water_enter_reading', scopeParam: '', fields: [f('meterId', 'uuid', 'p_meter', { required: true }), f('month', 'month', 'p_month', { required: true }), f('closing', 'number', 'p_closing', { required: true }), f('date', 'date', 'p_date', { required: true }), f('opening', 'number', 'p_opening'), f('estimated', 'bool', 'p_estimated'), f('note', 'text', 'p_note', { max: 300 })],
    check: (b) => (b.estimated === true && !(typeof b.note === 'string' && b.note.trim().length >= 3) ? { field: 'note', message: 'An estimated reading needs a note saying why.' } : null) },
  'water/replace-meter': { scope: 'apartment', fn: 'biz_water_replace_meter', scopeParam: '', fields: [f('meterId', 'uuid', 'p_meter', { required: true }), f('newSerial', 'text', 'p_new_serial', { required: true, max: 60 }), f('on', 'date', 'p_on', { required: true }), f('oldFinal', 'number', 'p_old_final', { required: true }), f('newOpening', 'number', 'p_new_opening', { required: true }), f('reason', 'text', 'p_reason', { required: true, max: 300 }), f('oldOpening', 'number', 'p_old_opening')] },
  'water/add-supply': { scope: 'apartment', fn: 'biz_water_add_supply', scopeParam: 'p_apartment', fields: [f('month', 'month', 'p_month', { required: true }), f('sourceId', 'uuid', 'p_source', { required: true }), f('quantity', 'number', 'p_quantity', { required: true }), f('cost', 'money', 'p_cost', { required: true }), f('expenseId', 'uuid', 'p_expense'), f('note', 'text', 'p_note', { max: 300 })] },
  'water/link-expense': { scope: 'apartment', fn: 'biz_water_link_expense', scopeParam: '', fields: [f('expenseId', 'uuid', 'p_expense', { required: true }), f('month', 'month', 'p_month', { required: true })] },
  'water/open-period': { scope: 'apartment', fn: 'biz_create_water_period', scopeParam: 'p_apartment', fields: [f('month', 'month', 'p_month', { required: true })] },
  'maintenance/open-period': { scope: 'apartment', fn: 'biz_create_period', scopeParam: 'p_apartment', fields: [f('month', 'month', 'p_month', { required: true }), f('supplementary', 'bool', 'p_supplementary')] },
  'vendor/add': { scope: 'apartment', fn: 'fnd_add_party', scopeParam: 'p_apartment', fields: [f('name', 'text', 'p_name', { required: true, max: 200 })] },
  'expense/add-category': { scope: 'apartment', fn: 'biz_add_category', scopeParam: 'p_apartment', fields: [f('code', 'text', 'p_code', { required: true, max: 41 }), f('name', 'text', 'p_name', { required: true, max: 100 }), f('defaultTreatment', 'enum', 'p_default_treatment', { required: true, values: ['operating', 'capital', 'prepaid'] })],
    check: (b) => (typeof b.code === 'string' && !/^[A-Z][A-Z0-9_]{1,40}$/.test(b.code) ? { field: 'code', message: 'A category code is capital letters, digits and underscores, starting with a letter.' } : null) },
  // package 6b: recovery plan chosen at entry (1 = one cycle; spread 2 to 24), schedule from the plan, correction of a recognised expense, removal of a document (recorded, never a delete)
  'expense/plan-recovery': { scope: 'apartment', fn: 'biz_plan_expense_recovery', scopeParam: '', fields: [f('expenseId', 'uuid', 'p_expense', { required: true }), f('firstCycle', 'month', 'p_first_cycle', { required: true }), f('months', 'int', 'p_months', { lo: 1, hi: 24 }), f('confirmShift', 'bool', 'p_confirm_shift')] },
  // package 6c: the billing-cycle options of an expense from its date, the apartment's billing context and publication status (read-only; the database decides)
  'expense/cycle-options': { scope: 'apartment', fn: 'biz_expense_cycle_for', scopeParam: 'p_apartment', fields: [f('expenseDate', 'date', 'p_expense_date', { required: true })] },
  'expense/schedule-from-plan': { scope: 'apartment', fn: 'biz_create_planned_recovery_schedule', scopeParam: '', fields: [f('expenseId', 'uuid', 'p_expense', { required: true }), f('confirmShift', 'bool', 'p_confirm_shift')] },
  'expense/correct': { scope: 'apartment', fn: 'biz_correct_expense', scopeParam: '', fields: [f('expenseId', 'uuid', 'p_expense', { required: true }), f('reason', 'text', 'p_reason', { required: true, max: 500 }), f('amount', 'money', 'p_amount', { positive: true }), f('description', 'text', 'p_description', { max: 300 }), f('category', 'text', 'p_category', { max: 41 }), f('expenseDate', 'date', 'p_expense_date')],
    check: (b) => (typeof b.reason === 'string' && b.reason.trim().length < 3 ? { field: 'reason', message: 'A reason of at least 3 characters is required.' } : null) },
  'expense/remove-document': { scope: 'apartment', fn: 'biz_remove_expense_document', scopeParam: '', fields: [f('documentId', 'uuid', 'p_document', { required: true }), f('reason', 'text', 'p_reason', { required: true, max: 300 })] },
  'expense/reverse-payment': { scope: 'apartment', fn: 'biz_reverse_expense_payment', scopeParam: '', keyParam: 'p_key', fields: [f('paymentId', 'uuid', 'p_payment', { required: true }), f('reason', 'text', 'p_reason', { required: true, max: 300 }), f('date', 'date', 'p_date', { required: true })] },
  'payment/record': { scope: 'apartment', fn: 'biz_record_resident_payment_v2', scopeParam: 'p_apartment', keyParam: 'p_key', fields: [f('flatId', 'uuid', 'p_flat', { required: true }), f('date', 'date', 'p_date', { required: true }), f('amount', 'money', 'p_amount', { required: true, positive: true }), f('into', 'enum', 'p_into', { required: true, values: ['BANK', 'CASH'] }), f('method', 'enum', 'p_method', { required: true, values: ['bank_transfer', 'cash', 'cheque', 'upi', 'other'] }), f('confirmation', 'enum', 'p_confirmation', { required: true, values: ['manager_confirmed_bank_statement', 'manager_confirmed_cash_receipt', 'manager_confirmed_cheque_cleared'] }), f('reference', 'text', 'p_reference', { max: 100 }), f('allocations', 'allocations', 'p_allocations')] },
  'payment/reallocate': { scope: 'apartment', fn: 'biz_reallocate_payment', scopeParam: '', keyParam: 'p_key', fields: [f('paymentId', 'uuid', 'p_payment', { required: true }), f('release', 'allocations', 'p_release'), f('allocate', 'allocations', 'p_allocate'), f('reason', 'text', 'p_reason', { required: true, max: 300 })],
    check: (b) => (b.release === undefined && b.allocate === undefined ? { field: 'allocate', message: 'Name the allocations to release or to make.' } : null) },
  'payment/reverse': { scope: 'apartment', fn: 'biz_reverse_resident_payment', scopeParam: '', keyParam: 'p_key', fields: [f('paymentId', 'uuid', 'p_payment', { required: true }), f('reason', 'text', 'p_reason', { required: true, max: 300 }), f('date', 'date', 'p_date', { required: true })] },
  'advance/apply': { scope: 'apartment', fn: 'biz_apply_advance', scopeParam: 'p_apartment', keyParam: 'p_key', fields: [f('flatId', 'uuid', 'p_flat', { required: true }), f('date', 'date', 'p_date', { required: true }), f('amount', 'money', 'p_amount', { required: true, positive: true })] },
  'advance/refund': { scope: 'apartment', fn: 'biz_refund_advance', scopeParam: 'p_apartment', keyParam: 'p_key', fields: [f('flatId', 'uuid', 'p_flat', { required: true }), f('date', 'date', 'p_date', { required: true }), f('amount', 'money', 'p_amount', { required: true, positive: true }), f('from', 'enum', 'p_from', { required: true, values: ['BANK', 'CASH'] })] },
  'reimbursement/apply-to-bill': { scope: 'apartment', fn: 'biz_apply_reimbursement_to_bill', scopeParam: '', keyParam: 'p_key', fields: [f('expenseId', 'uuid', 'p_expense', { required: true }), f('date', 'date', 'p_date', { required: true }), f('amount', 'money', 'p_amount', { required: true, positive: true })] },
  'approval/set-policy': { scope: 'apartment', fn: 'biz_set_approval_policy', scopeParam: 'p_apartment', fields: [f('mode', 'enum', 'p_mode', { required: true, values: ['single', 'maker_checker', 'threshold'] }), f('threshold', 'money', 'p_threshold', { positive: true }), f('reason', 'text', 'p_reason', { required: true, max: 500 })],
    check: (b) => (b.mode === 'threshold' && b.threshold === undefined ? { field: 'threshold', message: 'A threshold amount is required for the threshold policy.' } : b.mode !== 'threshold' && b.threshold !== undefined ? { field: 'threshold', message: 'Only the threshold policy has an amount.' } : typeof b.reason === 'string' && b.reason.trim().length < 3 ? { field: 'reason', message: 'A reason of at least 3 characters is required.' } : null) },
  'period/prepare-water': { scope: 'period', fn: 'biz_water_prepare_period', scopeParam: 'p_period', fields: [] },
  'period/calculate': { scope: 'period', fn: 'biz_calculate_period', scopeParam: 'p_period', fields: [] },
  'period/set-status': { scope: 'period', fn: 'biz_set_period_status', scopeParam: 'p_period', fields: [f('status', 'enum', 'p_status', { required: true, values: ['collection', 'closed'] })] },
  'period/set-charge': { scope: 'period', fn: 'biz_set_period_charge', scopeParam: 'p_period', fields: [f('description', 'text', 'p_description', { required: true, max: 200 }), f('method', 'enum', 'p_method', { required: true, values: ['equal', 'fixed', 'area', 'flat_type', 'consumption', 'hybrid'] }), f('total', 'money', 'p_total'), f('amountPerFlat', 'money', '$params.amount_per_flat', { positive: true }), f('equalShare', 'number', '$params.equal_share')] },
  'period/remove-charge': { scope: 'period', fn: 'biz_remove_period_charge', scopeParam: '', fields: [f('chargeId', 'uuid', 'p_charge', { required: true })] },
  'period/set-consumption': { scope: 'period', fn: 'biz_set_consumption', scopeParam: 'p_period', fields: [f('flatId', 'uuid', 'p_flat', { required: true }), f('units', 'number', 'p_units', { required: true })] },
  'period/adjust': { scope: 'period', fn: 'biz_post_adjustment', scopeParam: 'p_period', keyParam: 'p_key', fields: [f('flatId', 'uuid', 'p_flat', { required: true }), f('direction', 'enum', 'p_direction', { required: true, values: ['charge', 'credit'] }), f('amount', 'money', 'p_amount', { required: true, positive: true }), f('reason', 'text', 'p_reason', { required: true, max: 300 })] },
}
export const isOperation = (n: string): boolean => Object.prototype.hasOwnProperty.call(OPERATIONS, n)

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
/** Validates a request body against the operation's fields. Returns the database parameters (without the scope id and key). */
export function validateOperation(name: string, body: unknown): Validation<Record<string, unknown>> {
  const op = OPERATIONS[name]
  if (!op) return { ok: false, field: 'operation', message: 'Unknown operation.' }
  const b = isObj(body) ? body : {}
  const out: Record<string, unknown> = {}, params: Record<string, unknown> = {}
  for (const fd of op.fields) {
    const v = b[fd.key]
    if (v === undefined || v === null) { if (fd.required) return { ok: false, field: fd.key, message: 'This field is required.' }; if (fd.param.startsWith('$params.')) continue; if (fd.type !== 'bool') out[fd.param] = null; else out[fd.param] = false; continue }
    let ok = false
    switch (fd.type) {
      case 'uuid': ok = isUuid(v); break
      case 'date': ok = isIsoDate(v); break
      case 'month': ok = isIsoDate(v) && String(v).endsWith('-01'); break
      case 'text': ok = typeof v === 'string' && v.trim().length >= 1 && v.length <= (fd.max ?? 500); break
      case 'money': ok = isMoneyAmount(v) && (!fd.positive || v > 0); break
      case 'number': ok = typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1e12 && (!fd.positive || v > 0); break
      case 'int': ok = typeof v === 'number' && Number.isInteger(v) && v >= (fd.lo ?? 0) && v <= (fd.hi ?? 1000000); break
      case 'bool': ok = typeof v === 'boolean'; break
      case 'enum': ok = typeof v === 'string' && (fd.values ?? []).includes(v); break
      case 'allocations': ok = Array.isArray(v) && v.length >= 1 && v.length <= 200 && v.every((x) => isObj(x) && isUuid(x.bill) && typeof x.amount === 'number' && x.amount > 0 && isMoneyAmount(x.amount)) && new Set((v as { bill: string }[]).map((x) => x.bill)).size === v.length; break
      case 'uuidlist': ok = Array.isArray(v) && v.length <= 500 && v.every(isUuid); break
    }
    if (!ok) return { ok: false, field: fd.key, message: fd.type === 'month' ? 'A month (YYYY-MM-01) is required.' : fd.type === 'enum' ? 'That value is not allowed.' : 'This value is not valid.' }
    if (fd.param.startsWith('$params.')) params[fd.param.slice(8)] = v
    else out[fd.param] = typeof v === 'string' && fd.type === 'text' ? v.trim() : v
  }
  if (op.fields.some((x) => x.param.startsWith('$params.'))) out.p_params = params
  const problem = op.check?.(b); if (problem) return { ok: false, field: problem.field, message: problem.message }
  return { ok: true, value: out }
}
