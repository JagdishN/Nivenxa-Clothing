/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file: CommonJS cannot use import syntax */
// DEFECT-DETECTION validation of the production read-only assessment scripts (P02..P11), on the ACTUAL STAGING schema with SYNTHETIC data.
// For every fixture group it inserts representative defects INSIDE ONE TRANSACTION that is ALWAYS ROLLED BACK (nothing persists; production is never touched),
// runs each script before and after, and requires the intended check to increase. A fixture the database itself REJECTS (constraint) is reported as such:
// that defect cannot exist in this schema, so the check cannot be validated by it (reported separately, never counted as a pass).
//   node scripts/ops/with-env.cjs .env.staging.local --purpose destructive -- node tests/staging/assessment-script-defect-detection.cjs [results.json]
const fs = require('fs')
const path = require('path')
const REPO = path.resolve(__dirname, '..', '..')
const { Client } = require(path.join(REPO, 'node_modules', 'pg'))
const { tlsOptions } = require(path.join(REPO, 'scripts', 'lib', 'conn-diagnostics.cjs'))
const e = process.env
if (e.NIVENXA_TARGET !== 'staging' || !String(e.SUPABASE_URL || '').includes('ynmqvpkkygbekowbodun')) { console.error('REFUSED: staging only'); process.exit(3) }
const DIR = process.env.NXP_SCRIPTS_DIR || 'D:/Nivenxa Clothing/Stage1-Reports/Living-Redesign-Assessment/Production-ReadOnly-Scripts'
const A = 'a0000000-0000-0000-0000-00000000000a'
const B = 'b0000000-0000-0000-0000-00000000000b'
const F = { a101: 'f1000000-0000-0000-0000-000000000101', a102: 'f1000000-0000-0000-0000-000000000102', a103: 'f1000000-0000-0000-0000-000000000103', b201: 'f2000000-0000-0000-0000-000000000201' }
const results = []
const rec = (script, check, status, detail) => { results.push({ script, check, status, detail }); console.log(`${status.padEnd(9)} ${script} ${check}${detail ? '  :: ' + detail : ''}`) }

async function runAll(c) {
  const out = {}
  for (const f of fs.readdirSync(DIR).filter((x) => /^P\d+.*\.sql$/.test(x)).sort()) {
    const sp = 'sp_' + Math.random().toString(36).slice(2)
    await c.query('savepoint ' + sp)
    try { const r = await c.query(fs.readFileSync(path.join(DIR, f), 'utf8')); out[f.split('_')[0]] = r.rows; await c.query('release savepoint ' + sp) } catch (err) { out[f.split('_')[0]] = { error: String(err.message).slice(0, 160) }; await c.query('rollback to savepoint ' + sp) }
  }
  return out
}
const n = (res, script, id) => { const rows = res[script]; if (!rows || rows.error) return null; const r = rows.find((x) => x.check_id === id); return r ? Number(r.n) : 0 }
const cls = (res, source, k) => { const rows = res.P11; if (!rows || rows.error) return null; const r = rows.find((x) => x.source === source && x.format_class === k); return r ? Number(r.n) : 0 }

;(async () => {
  const c = new Client({ host: e.SUPABASE_host, port: Number(e.SUPABASE_port), database: e.SUPABASE_database, user: e.SUPABASE_user, password: e.SUPABASE_DB_PASSWORD, ssl: tlsOptions(e, e.SUPABASE_host).ssl })
  await c.connect()
  await c.query('begin')
  try {
    const u = {}
    for (const h of ['chess.fresh', 'chess.adult', 'chess.parent', 'living.admin.a']) u[h] = (await c.query(`select id from auth.users where email = $1`, [h + '@nivenxa-staging.test'])).rows[0].id
    const ADMIN = u['living.admin.a']
    const mon = (await c.query('select id from public.living_maintenance_months where apartment_id = $1 order by month limit 1', [A])).rows[0].id
    const before = await runAll(c)
    for (const [k, v] of Object.entries(before)) if (v.error) console.log('BASELINE ERROR', k, v.error)
    const groups = []
    const group = (name, expect, fn) => groups.push({ name, expect, fn })
    const q = (sql, p) => c.query(sql, p)

    group('flats: normalised duplicate, self-merge, blank number, declared count mismatch, shared contact and name', [['P02', 'F01'], ['P02', 'F02'], ['P02', 'F03'], ['P02', 'F05'], ['P03', 'M07'], ['P03', 'M08']], async () => {
      const f1 = (await q(`insert into public.living_flats (apartment_id, flat_no, owner_name, owner_contact) values ($1,' 105','Fixture Owner','fixture-contact@example.test') returning id`, [A])).rows[0].id
      await q(`insert into public.living_flats (apartment_id, flat_no, owner_name, owner_contact) values ($1,'105','Fixture Owner','fixture-contact@example.test')`, [A])
      await q(`insert into public.living_flats (apartment_id, flat_no) values ($1,'   ')`, [A])
      await q(`update public.living_flats set merged_into_flat_id = id where id = $1`, [f1])
    })
    group('memberships: owner without flat; owner whose flat is in another apartment', [['P03', 'M01'], ['P03', 'M03']], async () => {
      await q(`insert into public.living_memberships (user_id, apartment_id, role, flat_id) values ($1,$2,'owner',null)`, [u['chess.fresh'], A])
      const fb = (await q(`insert into public.living_flats (apartment_id, flat_no) values ($1,'902') returning id`, [B])).rows[0].id
      await q(`insert into public.living_memberships (user_id, apartment_id, role, flat_id) values ($1,$2,'owner',$3)`, [u['chess.adult'], A, fb])
    })
    group('claims: pending for more than 30 days', [['P03', 'M09']], async () => {
      await q(`insert into public.living_flat_claims (apartment_id, flat_id, requested_by, status, requested_at) values ($1,$2,$3,'pending', now() - interval '45 days')`, [A, F.a103, u['chess.parent']])
    })
    group('categories: duplicate definitions, spelling variants, undefined category, system duplicate, no category', [['P04', 'C01'], ['P04', 'C02'], ['P04', 'C03'], ['P04', 'C04'], ['P04', 'C05']], async () => {
      await q(`insert into public.living_expense_categories (name, created_by, apartment_id) values ('Lift AMC',$1,$2),('lift  amc',$1,$2)`, [ADMIN, A])
      await q(`insert into public.living_expense_categories (name, created_by, apartment_id) values ('Lift AMC',$1,null)`, [ADMIN])
      for (const cat of ['Lift AMC', 'lift-amc', 'Zzz Unknown Category', null]) await q(`insert into public.living_expenses (apartment_id, maintenance_month_id, category, description, amount, recorded_by) values ($1,$2,$3,'fixture',100,$4)`, [A, mon, cat, ADMIN])
    })
    group('maintenance JSON and periods', [['P05', 'J01'], ['P05', 'J02'], ['P05', 'J03'], ['P05', 'J04'], ['P05', 'J05'], ['P05', 'J06'], ['P05', 'J08'], ['P05', 'J09'], ['P05', 'J10'], ['P05', 'J13']], async () => {
      const ins = (m, pe, li, st, pub) => q(`insert into public.living_maintenance_months (apartment_id, month, period_end, line_items, status, published_at, created_by) values ($1,$2,$3,$4::jsonb,$5,$6,$7) returning id`, [A, m, pe, li, st, pub, ADMIN])
      await ins('2027-03-01', '2027-03-31', JSON.stringify([{ description: 'dup', amount: '500' }, { description: 'dup', amount: 100 }, { description: '', amount: -5 }, 'not an object']), 'draft', null)
      await ins('2027-03-15', '2027-04-14', '[]', 'draft', null)
      await ins('2027-06-01', '2027-05-01', '[]', 'draft', null)
      await ins('2027-07-01', '2027-07-31', '{}', 'draft', null)
      await ins('2027-08-01', '2027-08-31', '[]', 'published', null)
    })
    group('maintenance month without period_end (J07)', [['P05', 'J07']], async () => {
      await q(`insert into public.living_maintenance_months (apartment_id, month, period_end, line_items, status, created_by) values ($1,'2027-12-01',null,'[]','draft',$2)`, [A, ADMIN])
    })
    group('payments and ledger: cross-apartment, duplicate, duplicate receipt, excluded flat, negative ledger', [['P06', 'B01'], ['P06', 'B04'], ['P06', 'B05'], ['P06', 'B07'], ['P06', 'B08']], async () => {
      for (let i = 0; i < 2; i++) await q(`insert into public.living_payments (apartment_id, maintenance_month_id, flat_id, amount, payment_date, method, reference_note, receipt_no, recorded_by) values ($1,$2,$3,500,'2027-01-10','upi','ref1','R-DUP',$4)`, [A, mon, F.a101, ADMIN])
      await q(`insert into public.living_payments (apartment_id, maintenance_month_id, flat_id, amount, recorded_by) values ($1,$2,$3,50,$4)`, [A, mon, F.b201, ADMIN])
      const ex = (await q(`insert into public.living_flats (apartment_id, flat_no, excluded_from_billing) values ($1,'107',true) returning id`, [A])).rows[0].id
      await q(`insert into public.living_payments (apartment_id, maintenance_month_id, flat_id, amount, recorded_by) values ($1,$2,$3,50,$4)`, [A, mon, ex, ADMIN])
      await q(`insert into public.living_flat_ledger (apartment_id, maintenance_month_id, flat_id, advance_payment) values ($1,$2,$3,-5)`, [A, mon, F.a103])
    })
    group('duplicate expenses', [['P06', 'B06']], async () => {
      for (let i = 0; i < 2; i++) await q(`insert into public.living_expenses (apartment_id, maintenance_month_id, expense_date, category, description, amount, paid_to, recorded_by) values ($1,$2,'2027-01-05','Plumbing','Same job',250,'Same payee',$3)`, [A, mon, ADMIN])
    })
    group('statement disagrees with payments (month balances script)', [['P06b', 'ROW']], async () => {
      const m = (await q(`insert into public.living_maintenance_months (apartment_id, month, period_end, line_items, status, created_by) values ($1,'2027-11-01','2027-11-30','[{"description":"x","amount":1000}]','published',$2) returning id`, [A, ADMIN])).rows[0].id
      await q(`insert into public.living_payments (apartment_id, maintenance_month_id, flat_id, amount, recorded_by) values ($1,$2,$3,100,$4)`, [A, m, F.a101, ADMIN])
      await q(`insert into public.living_financial_statements (apartment_id, maintenance_month_id, opening_balance, collections, expenses, closing_balance, outstanding_dues, published_by) values ($1,$2,0,999,0,999,0,$3)`, [A, m, ADMIN])
      globalThis.__stmtMonth = m
    })
    group('reimbursements, advances, recovery', [['P07', 'R01'], ['P07', 'R02'], ['P07', 'R03'], ['P07', 'A01'], ['P07', 'A03'], ['P07', 'E01']], async () => {
      const x1 = (await q(`insert into public.living_expenses (apartment_id, maintenance_month_id, description, amount, recorded_by, resident_flat_id) values ($1,$2,'resident paid',1000,$3,$4) returning id`, [A, mon, ADMIN, F.a101])).rows[0].id
      for (let i = 0; i < 2; i++) await q(`insert into public.living_reimbursement_settlements (apartment_id, expense_id, flat_id, settlement_type, amount, settled_by) values ($1,$2,$3,'cash',700,$4)`, [A, x1, F.a101, ADMIN])
      await q(`insert into public.living_reimbursement_settlements (apartment_id, expense_id, flat_id, settlement_type, amount, settled_by) values ($1,$2,$3,'cash',10,$4)`, [A, x1, F.a102, ADMIN])
      const x2 = (await q(`insert into public.living_expenses (apartment_id, maintenance_month_id, description, amount, recorded_by, resident_flat_id, voided_at, voided_by, void_reason) values ($1,$2,'voided',100,$3,$4,now(),$3,'fixture') returning id`, [A, mon, ADMIN, F.a101])).rows[0].id
      await q(`insert into public.living_reimbursement_settlements (apartment_id, expense_id, flat_id, settlement_type, amount, settled_by) values ($1,$2,$3,'cash',50,$4)`, [A, x2, F.a101, ADMIN])
      await q(`insert into public.living_advance_transfers (apartment_id, maintenance_month_id, from_flat_id, to_flat_id, amount) values ($1,$2,$3,$3,100),($1,$2,$3,$4,-1)`, [A, mon, F.a101, F.a102])
      await q(`insert into public.living_expenses (apartment_id, maintenance_month_id, description, amount, recorded_by, carry_forward_months, carry_forward_remaining) values ($1,$2,'recovery',20000,$3,4,9)`, [A, mon, ADMIN])
    })
    group('water: slab config without slabs, connection/amount disagreement, tanker without rate, reading anomalies, snapshot anomalies', [['P08', 'W02'], ['P08', 'W03'], ['P08', 'W04'], ['P08', 'W05'], ['P08', 'W06'], ['P08', 'W07'], ['P08', 'W08'], ['P08', 'W13'], ['P08', 'W14']], async () => {
      await q(`insert into public.living_slab_configs (apartment_id, effective_from, water_billing_method, slabs) values ($1,'2027-01-01','slab','[]')`, [A])
      await q(`insert into public.living_water_supply_costs (apartment_id, month, majeera_connection_count, majeera_amount) values ($1,'2027-03-01',0,100)`, [A])
      await q(`insert into public.living_water_supply_costs (apartment_id, month, small_tanker_count) values ($1,'2027-03-01',2)`, [B])
      await q(`insert into public.living_water_readings (apartment_id, flat_id, month, previous_reading, current_reading) values ($1,$2,'2027-09-01',10,20),($1,$3,'2027-09-01',10,5),($1,$4,'2027-09-01',1,2)`, [A, F.a101, F.a102, F.b201])
      await q(`insert into public.living_water_bill_snapshots (apartment_id, flat_id, month, base_rate_per_1000l, billing_method, computed_charge, manual_adjustment, final_charge) values ($1,$2,'2027-09-01',10,'standard',100,0,150),($1,$2,'2027-10-01',10,'standard',100,0,-5)`, [A, F.a101])
    })
    group('events: deficit, undated, collection from another apartment flat, event/child apartment mismatch', [['P09', 'V01'], ['P09', 'V02'], ['P09', 'V03'], ['P09', 'V04']], async () => {
      const ev = (await q(`insert into public.living_events (apartment_id, name, created_by) values ($1,'Fixture Fest',$2) returning id`, [A, ADMIN])).rows[0].id
      await q(`insert into public.living_event_expenses (apartment_id, event_id, amount, description, recorded_by) values ($1,$2,500,'x',$3)`, [A, ev, ADMIN])
      await q(`insert into public.living_event_collections (apartment_id, event_id, amount, flat_id, recorded_by) values ($1,$2,100,$3,$4)`, [A, ev, F.b201, ADMIN])
      await q(`insert into public.living_event_collections (apartment_id, event_id, amount, recorded_by) values ($1,$2,5,$3)`, [B, ev, ADMIN])
    })
    group('orphans and other modules', [['P10', 'O01'], ['P10', 'O03'], ['P10', 'O04'], ['P10', 'O05'], ['P10', 'O06']], async () => {
      const m2 = (await q(`select id from public.living_maintenance_months where apartment_id = $1 and month = '2027-03-15'`, [A])).rows[0]
      const mm = m2 ? m2.id : mon
      if (!m2) await q(`delete from public.living_financial_statements where maintenance_month_id = $1`, [mon])
      await q(`insert into public.living_financial_statements (apartment_id, maintenance_month_id, opening_balance, collections, expenses, closing_balance, outstanding_dues, published_by) values ($1,$2,0,0,0,0,0,$3)`, [B, mm, ADMIN])
      await q(`insert into public.living_bill_documents (apartment_id, month, label, file_path, uploaded_by) values ($1,'2027-01-01','a','   ',$2),($1,'2027-01-01','b','dup/path.pdf',$2),($1,'2027-01-01','c','dup/path.pdf',$2)`, [A, ADMIN])
      await q(`insert into public.living_apartments (name, address, admin_contact, join_code, created_by) values ('Fixture C','x','x','FIXC-0001',$1)`, [ADMIN])
      await q(`insert into public.living_service_providers (apartment_id, name, phone, service_type, created_by) values ($1,'p1','98765 43210','plumber',$2),($1,'p2','9876543210','plumber',$2)`, [A, ADMIN])
    })
    group('phone formats (P11)', [['P11', 'FORMAT']], async () => {
      let i = 200
      for (const v of ['+91 98765 43210', '9876543210', '+44 20 7946 0958', 'not a number', 'someone@example.test', '12345']) await q(`insert into public.living_flats (apartment_id, flat_no, owner_contact) values ($1,$2,$3)`, [A, 'X' + i++, v])
    })

    const rejected = new Set()
    for (const g of groups) {
      const sp = 'g' + Math.random().toString(36).slice(2)
      await c.query('savepoint ' + sp)
      try { await g.fn(); await c.query('release savepoint ' + sp) } catch (err) { await c.query('rollback to savepoint ' + sp); rejected.add(g.name); for (const [s, id] of g.expect) rec(s, id, 'NOT-VALID', 'fixture rejected by the database: ' + String(err.message).slice(0, 110)) }
    }
    const after = await runAll(c)
    for (const g of groups) {
      if (rejected.has(g.name)) continue
      for (const [s, id] of g.expect) {
        if (s === 'P06b') {
          const row = (after.P06b || []).find((x) => x.maintenance_month_id === undefined && globalThis.__stmtMonth && Number(x.statement_collections_minus_payments) === 899)
          rec(s, 'statement-vs-payments difference row (899.00 expected)', row ? 'DETECTED' : 'MISSED', row ? '' : 'no row with the intended difference')
        } else if (s === 'P11') {
          const want = [['living_flats.owner_contact', 'plus91_10digits'], ['living_flats.owner_contact', 'national_10_starting_6to9'], ['living_flats.owner_contact', 'plus_other_international'], ['living_flats.owner_contact', 'contains_letters_or_other'], ['living_flats.owner_contact', 'email_like'], ['living_flats.owner_contact', 'digits_other_length']]
          for (const [src, k] of want) { const d = cls(after, src, k) - cls(before, src, k); rec(s, `${k} (+1 expected)`, d >= 1 ? 'DETECTED' : 'MISSED', `delta ${d}`) }
        } else {
          const b = n(before, s, id); const a = n(after, s, id)
          rec(s, id, a !== null && b !== null && a > b ? 'DETECTED' : 'MISSED', `before ${b}, after ${a}`)
        }
      }
    }
  } finally {
    await c.query('rollback') // ALWAYS: no fixture persists
    const left = (await c.query(`select count(*)::int n from public.living_flats where flat_no in (' 105','105','107','X200')`)).rows[0].n
    console.log(`\nrolled back; fixture flats remaining in staging: ${left} (must be 0)`)
    await c.end()
  }
  const det = results.filter((r) => r.status === 'DETECTED').length
  const missed = results.filter((r) => r.status === 'MISSED')
  const nv = results.filter((r) => r.status === 'NOT-VALID')
  console.log(`\nDEFECT DETECTION: ${det} detected, ${missed.length} missed, ${nv.length} not validatable (database rejected the defect)`)
  if (process.argv[2]) fs.writeFileSync(process.argv[2], JSON.stringify({ at: new Date().toISOString(), target: 'actual staging schema, synthetic data, rolled-back transaction', detected: det, missed: missed.length, notValidatable: nv.length, results }, null, 2))
  process.exit(missed.length ? 1 : 0)
})().catch((err) => { console.error('ERROR ' + String(err && err.message).slice(0, 300)); process.exit(1) })
