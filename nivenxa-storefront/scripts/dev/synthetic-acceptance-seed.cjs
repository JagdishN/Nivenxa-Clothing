/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file */
// DEVELOPMENT ONLY. Builds the consolidated MANUAL ACCEPTANCE database (default `nivenxa_synthetic_accept`) on a LOCAL PostgreSQL with every proposed package (the canonical manifest order) and SYNTHETIC data:
//   Rosewood Villas      small (8 flats)   equal maintenance, no water billing (non-metered), 4 months of history
//   Lakeside Residency   medium (24 flats) area-based maintenance, metered water, a broken meter, 6 months of history, expenses, a reimbursement, vendor liabilities, advances, a bank statement part-matched
//   Grand Horizon Towers larger (48 flats) equal maintenance, metered water with some flats not metered, 3 months of history, a bank statement staged for review (with errors)
//   Clean Slate Residency  an EMPTY apartment (no flats) to test onboarding from the beginning
// It REFUSES to run when the database already exists (manual testing may have begun) unless ACCEPT_FORCE_RESEED=1. It never touches nivenxa_synthetic_ui (the owner's database) or any non-local database. Not Supabase.
//   NIVENXA_DB_SSL=0 NIVENXA_TEST_DATABASE_URL=postgres://postgres:...@localhost:PORT/postgres [SYNTH_DB_NAME=nivenxa_synthetic_accept] node scripts/dev/synthetic-acceptance-seed.cjs [sample-files-folder]
const fs = require('fs'), path = require('path')
const { Client } = require('pg')
const { createDb, run, MIGRATIONS, readMigration } = require('../../tests/db-real/lib/pg-caller-client.cjs')
const { assertTestDatabaseTarget } = require('../lib/target-guard.cjs')
const manifest = require('../lib/migration-manifest.cjs')
if (manifest.verify().length) { console.error('the migration manifest does not verify: ' + manifest.verify().join('; ')); process.exit(3) }
const BASE = process.env.NIVENXA_TEST_DATABASE_URL
if (!BASE || assertTestDatabaseTarget(BASE).kind !== 'local') { console.error('Local PostgreSQL only (NIVENXA_TEST_DATABASE_URL).'); process.exit(3) }
const DBNAME = process.env.SYNTH_DB_NAME || 'nivenxa_synthetic_accept'
if (!/^nivenxa_synthetic_[a-z0-9_]+$/.test(DBNAME) || DBNAME === 'nivenxa_synthetic_ui') { console.error('refusing this database name: ' + DBNAME); process.exit(3) }
const CONSENT_VERSION = '2026-10-22-terms'
const STUB = 'grant usage on schema storage to authenticated; grant select, insert, update, delete on storage.objects to authenticated; alter table storage.objects enable row level security'

const U = {
  rwAdmin: 'c1000000-0000-4000-8000-0000000000c1', rwTreas: 'c2000000-0000-4000-8000-0000000000c2', rwRes: 'c3000000-0000-4000-8000-0000000000c3',
  lkAdmin: 'd1000000-0000-4000-8000-0000000000d1', lkTreas: 'd2000000-0000-4000-8000-0000000000d2', lkRes101: 'd3000000-0000-4000-8000-0000000000d3', lkRes102: 'd4000000-0000-4000-8000-0000000000d4',
  ghAdmin: 'e1000000-0000-4000-8000-0000000000e1', ghTreas: 'e2000000-0000-4000-8000-0000000000e2', ghRes: 'e3000000-0000-4000-8000-0000000000e3',
  csAdmin: 'f1000000-0000-4000-8000-0000000000f1',
}
let seedN = 20261210; const rnd = () => (seedN = (seedN * 1664525 + 1013904223) % 4294967296) / 4294967296
const now = new Date(), todayDay = now.getUTCDate()
const mo = (k) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + k, 1)).toISOString().slice(0, 10)
const dd = (m, day) => m.slice(0, 8) + String(day).padStart(2, '0')
const payDay = (off) => dd(mo(off + 1), off + 1 === 0 ? Math.min(8, todayDay) : 8)   // a month is paid in the following month (never a future date)
const hex = (prefix, i) => `${prefix}000000-0000-4000-8000-${String(i).padStart(12, '0')}`

;(async () => {
  const admin = new Client({ connectionString: BASE }); await admin.connect()
  const exists = (await admin.query('select 1 from pg_database where datname = $1', [DBNAME])).rowCount > 0; await admin.end()
  if (exists && process.env.ACCEPT_FORCE_RESEED !== '1') { console.error(`The database ${DBNAME} already exists: it is NOT reseeded (manual testing may have begun). Set ACCEPT_FORCE_RESEED=1 to replace it deliberately.`); process.exit(4) }
  const c = await createDb(BASE, DBNAME)
  for (const [k, id] of Object.entries(U)) await c.query(`insert into auth.users (id, email) values ($1,$2)`, [id, `${k.toLowerCase()}@synthetic.invalid`])
  for (const m of MIGRATIONS) { /* packages 1 to 5 are applied after the apartments are inserted, as the base seed does */ void m }
  const apartments = [
    { key: 'rw', id: hex('a1', 1), name: 'Rosewood Villas', join: 'ROSE01', admin: U.rwAdmin, treas: U.rwTreas, res: [[U.rwRes, 0]], n: 8, nos: (i) => `V${i + 1}`, sqft: (i) => 1100 + (i % 3) * 100 },
    { key: 'lk', id: hex('a2', 1), name: 'Lakeside Residency', join: 'LAKE01', admin: U.lkAdmin, treas: U.lkTreas, res: [[U.lkRes101, 0], [U.lkRes102, 1]], n: 24, nos: (i) => String(101 + Math.floor(i / 4) * 100 + (i % 4)), sqft: (i) => [900, 1050, 1200, 1350][i % 4] },
    { key: 'gh', id: hex('a3', 1), name: 'Grand Horizon Towers', join: 'HORZ01', admin: U.ghAdmin, treas: U.ghTreas, res: [[U.ghRes, 0]], n: 48, nos: (i) => `${i < 24 ? 'A' : 'B'}-${101 + Math.floor((i % 24) / 4) * 100 + (i % 4)}`, sqft: (i) => [850, 1000, 1250, 1500][i % 4] },
    { key: 'cs', id: hex('a4', 1), name: 'Clean Slate Residency', join: 'CLEAN1', admin: U.csAdmin, treas: null, res: [], n: 0, nos: () => '', sqft: () => 0 },
  ]
  for (const a of apartments) {
    await c.query(`insert into public.living_apartments (id, name, address, admin_contact, join_code, created_by) values ($1,$2,'Synthetic Lane, Synthetic City','admin@synthetic.invalid',$3,$4)`, [a.id, a.name, a.join, a.admin])
    a.ids = []; for (let i = 0; i < a.n; i++) { const fid = hex(`b${apartments.indexOf(a) + 1}`, i + 1); a.ids.push(fid); await c.query(`insert into public.living_flats (id, apartment_id, flat_no, sq_ft) values ($1,$2,$3,$4)`, [fid, a.id, a.nos(i), a.sqft(i)]) }
    const mem = [[a.admin, 'admin', null], ...(a.treas ? [[a.treas, 'treasurer', null]] : []), ...a.res.map(([u, fi]) => [u, 'owner', a.ids[fi]])]
    for (const [u, role, flat] of mem) await c.query(`insert into public.living_memberships (user_id, apartment_id, role, flat_id, consent_at, consent_policy_version) values ($1,$2,$3,$4,now(),$5)`, [u, a.id, role, flat, CONSENT_VERSION])
  }
  for (const m of MIGRATIONS) await c.query(readMigration(m))
  for (const p of manifest.ordered()) { if (['1', '2', '3', '4', '5'].includes(p.key)) continue; if (p.key === '6b') await c.query(STUB); await c.query(readMigration(p.file)) }
  const as = async (user, sql, p) => (await run(c, user, () => c.query(sql, p), true)).rows[0]
  for (const a of apartments) await run(c, a.admin, async () => { await c.query('select public.fnd_backfill_from_legacy($1)', [a.id]); await c.query(`select public.fnd_apply_regional_template($1,'IN','2026-01-01')`, [a.id]); await c.query('select public.fnd_init_apartment($1)', [a.id]) }, true)

  // configuration changes only through a change request: propose, approve and apply as the administrator
  const change = async (ADM, sql, p) => { const id = (await ADM(`select ${sql} as r`, p)).r; await ADM(`select public.biz_decide_change($1,true,'Approved (synthetic acceptance data)',true)`, [id]); const x = (await ADM(`select public.biz_apply_change($1,true) as r`, [id])).r; if (!x.applied) throw new Error(x.why) }
  const notes = []
  async function populate(a, cfg) {
    const T = (sql, p) => as(a.treas, sql, p), AD = (sql, p) => as(a.admin, sql, p)
    const val = async (sql, p) => Object.values(await T(`select ${sql} as r`, p))[0]
    const A = a.id, ids = a.ids
    let srcM = null, srcT = null; const meters = [], open = [], mcommon = { id: null, open: 400 }
    if (cfg.water) {
      srcM = await val(`public.biz_water_add_source($1,'municipal','Municipal connection',null,null,$2)`, [A, 'CONN-' + a.key.toUpperCase()])
      srcT = await val(`public.biz_water_add_source($1,'private_tanker','Private tanker 10 kL',10000)`, [A])
      await change(AD, `public.biz_propose_water_rule($1,'2026-01-01','rate',${cfg.rate},'pro_rata','Rate agreed by the committee (synthetic acceptance data)')`, [A])
      for (let i = 0; i < ids.length; i++) { if (cfg.nonMetered.includes(i)) { meters.push(null); open.push(0); continue } meters.push(await val(`public.biz_water_add_meter($1,'flat',$2,null,$3,'2026-01-01')`, [A, ids[i], 'M-' + a.nos(i)])); open.push(100 + i * 7) }
      mcommon.id = await val(`public.biz_water_add_meter($1,'common',null,null,$2,'2026-01-01')`, [A, 'M-COMMON-' + a.key.toUpperCase()])
      for (const i of cfg.nonMetered) await change(AD, `public.biz_propose_flat_water_mode($1,'2026-01-01','non_metered','no meter fitted in this flat')`, [ids[i]])
      if (cfg.tariff) { await change(AD, `public.biz_propose_water_basis($1,'2026-01-01','tariff',null,'Tariff basis from the first month (synthetic acceptance data)')`, [A]); const tid = (await AD(`select public.biz_propose_water_tariff($1,'2026-01-01','rate','absorb',$2,null,null,'equal','fixed',$3,null,null,null,null,'tariff',null,null,null,'consolidated','Tariff agreed by the committee (synthetic acceptance data)') as r`, [A, cfg.rate, cfg.fixed])).r; await AD(`select public.biz_decide_change($1,true,'Approved (synthetic acceptance data)',true)`, [tid]); await AD(`select public.biz_apply_change($1,true)`, [tid]) }
    }
    const party = await val(`public.fnd_add_party($1,$2)`, [A, cfg.vendor])
    const mk = (desc, amount, cat, date, funding, o = {}) => val(`public.biz_create_expense($1,$2,$3,$4,$5,$6,$7,$7,'operating',$8,$9)`, [A, cat, o.party || null, o.vendorName || cfg.vendor, desc, amount, date, funding, o.flat || null])
    const recognise = async (e, decision = 'none') => { await T(`select public.biz_submit_expense($1)`, [e]); await AD(`select public.biz_decide_recovery($1,$2)`, [e, decision]); await AD(`select public.biz_approve_expense($1)`, [e]); await AD(`select public.biz_recognise_expense($1)`, [e]) }
    const bank = (await T(`select id from public.fnd_money_accounts where apartment_id = $1 and kind = 'bank'`, [A])).id
    let payN = 0; const payments = []
    for (let off = -cfg.months; off <= -1; off++) {
      const m = mo(off), last = off === -1
      // recurring expenses of the month (recognised; the association bears them)
      for (const [desc, cat, base] of cfg.recurring) await recognise(await mk(`${desc} (${m.slice(0, 7)})`, Math.round(base * (0.9 + rnd() * 0.25)), cat, dd(m, 3 + Math.floor(rnd() * 20)), 'bank'))
      const pm = await val(`public.biz_create_period($1,$2)`, [A, m])
      await T(`select public.biz_set_period_charge($1,'General maintenance',$2,$3,'{}')`, [pm, cfg.method, cfg.total]); await T(`select public.biz_calculate_period($1)`, [pm]); await T(`select public.biz_publish_period($1,$2)`, [pm, `seed-${a.key}-${m}-m`])
      if (cfg.water) {
        const pw = await val(`public.biz_create_water_period($1,$2)`, [A, m]); let tot = 0
        for (let i = 0; i < ids.length; i++) { if (!meters[i]) continue; const used = 8 + Math.floor(rnd() * 30); tot += used; await T(`select public.biz_water_enter_reading($1,$2,$3,$4,$5)`, [meters[i], m, open[i] + used, dd(m, 28), open[i]]); open[i] += used }
        const cu = 20 + Math.floor(rnd() * 25); await T(`select public.biz_water_enter_reading($1,$2,$3,$4,$5)`, [mcommon.id, m, mcommon.open + cu, dd(m, 28), mcommon.open]); mcommon.open += cu
        await T(`select public.biz_water_add_supply($1,$2,$3,$4,$5)`, [A, m, srcM, (tot + cu) * 1000, Math.round((tot + cu) * 30)]); await T(`select public.biz_water_add_supply($1,$2,$3,$4,$5,null,'tanker loads in the dry weeks')`, [A, m, srcT, 20000, 4000 + Math.floor(rnd() * 2000)])
        await T(`select public.biz_water_prepare_period($1)`, [pw]); await T(`select public.biz_publish_period($1,$2)`, [pw, `seed-${a.key}-${m}-w`])
      }
      // payments for the month: most pay in full, some part, some nothing, one overpays (an advance)
      const bills = (await run(c, a.treas, () => c.query(`select flat_id, net_payable::numeric np from public.biz_v_billing_consolidated where apartment_id = $1 and month = $2`, [A, m]), true)).rows
      for (const b of bills) {
        const np = Number(b.np); if (np <= 0) continue; const r = rnd(), fi = ids.indexOf(b.flat_id)
        let amt = 0; if (fi === 0 && cfg.advanceFlat0 && last) amt = np + 1500; else if (r < 0.62) amt = np; else if (r < 0.80) amt = Math.round(np * 0.5); else if (r < 0.88) amt = np + 400; else amt = 0
        if (fi === 1 && cfg.partFlat1 && last) amt = Math.round(np * 0.4)
        if (amt <= 0) continue
        payN++; const key = `seed-${a.key}-pay-${payN}`, ref = `UTR-${a.key.toUpperCase()}-${String(payN).padStart(4, '0')}`
        const r2 = await T(`select public.biz_record_resident_payment_v2($1,$2,$3,$4,$5,'BANK','bank_transfer','manager_confirmed_bank_statement',$6) as r`, [A, key, payDay(off), b.flat_id, amt, ref]); payments.push({ flat: b.flat_id, amt, ref, date: payDay(off), id: r2.r.payment_id, last })
      }
    }
    // vendor liabilities, a part-paid invoice, a resident-funded claim (a reimbursement due, part applied to the bill), one rejected and one draft expense
    const DEC = mo(0)
    if (cfg.rich) {
      const pump = await mk('Water pump replacement (recognised; invoice unpaid, part paid)', 12500, 'MAINTENANCE_REPAIR', dd(DEC, 2), 'payable', { party }); await recognise(pump, 'recover'); await AD(`select public.biz_pay_expense($1,$2,$3,5000,'BANK')`, [pump, `seed-${a.key}-pump-part`, dd(DEC, Math.min(7, todayDay))])
      await recognise(await mk('Lift AMC invoice (recognised; unpaid vendor liability)', 18000, 'LIFT', dd(DEC, 3), 'payable', { party }))
      const claim = await mk('Emergency plumber paid by the owner of flat 101 (resident-funded)', 2100, 'MAINTENANCE_REPAIR', dd(DEC, 4), 'resident', { flat: ids[0] }); await recognise(claim)
      await AD(`select public.biz_apply_reimbursement_to_bill($1,$2,$3,800)`, [claim, `seed-${a.key}-reimb`, dd(DEC, Math.min(8, todayDay))]).catch((e) => notes.push('reimbursement application skipped: ' + e.message))
      const rej = await mk('Festival decoration (rejected)', 4000, 'EVENT', dd(DEC, 2), 'bank'); await T(`select public.biz_submit_expense($1)`, [rej]); await AD(`select public.biz_reject_expense($1,'Not approved by the committee this quarter')`, [rej])
      await mk('Plumbing repair, block B (draft, not yet submitted)', 3200, 'MAINTENANCE_REPAIR', dd(DEC, 5), 'bank')
      const sub = await mk('Security staff salary (submitted, awaiting approval)', 18000, 'SECURITY', dd(DEC, 1), 'bank'); await T(`select public.biz_submit_expense($1)`, [sub])
    }
    // December (the current month): maintenance calculated but not published; water readings partly entered (some missing, one estimated)
    const pd = await val(`public.biz_create_period($1,$2)`, [A, DEC]); await T(`select public.biz_set_period_charge($1,'General maintenance',$2,$3,'{}')`, [pd, cfg.method, cfg.total]); await T(`select public.biz_calculate_period($1)`, [pd])
    if (cfg.water) {
      await val(`public.biz_create_water_period($1,$2)`, [A, DEC])
      for (let i = 0; i < ids.length; i++) { if (!meters[i] || i % 5 === 3) continue; await T(`select public.biz_water_enter_reading($1,$2,$3,$4)`, [meters[i], DEC, open[i] + 10 + Math.floor(rnd() * 25), dd(DEC, Math.min(7, todayDay))]) }
    }
    return { bank, payments, meters, mcommon }
  }

  const result = {}
  result.rw = await populate(apartments[0], { months: 4, method: 'equal', total: 24000, water: false, vendor: 'Rosewood Services', recurring: [['Security guard', 'SECURITY', 9000], ['Common electricity', 'ELECTRICITY', 2600], ['Garden upkeep', 'GARDEN', 1800]], rich: false, advanceFlat0: true, partFlat1: true })
  result.lk = await populate(apartments[1], { months: 6, method: 'area', total: 90000, water: true, rate: 100, nonMetered: [], vendor: 'Lakeside Facility Services', recurring: [['Security guards', 'SECURITY', 32000], ['Common electricity', 'ELECTRICITY', 9500], ['Housekeeping', 'HOUSEKEEPING', 14000], ['Garden upkeep', 'GARDEN', 5200]], rich: true, advanceFlat0: true, partFlat1: true })
  result.gh = await populate(apartments[2], { months: 3, method: 'equal', total: 220000, water: true, tariff: true, rate: 90, fixed: 250, nonMetered: [5, 11, 17, 29, 35], vendor: 'Horizon Property Services', recurring: [['Security guards', 'SECURITY', 78000], ['Common electricity', 'ELECTRICITY', 26000], ['Housekeeping', 'HOUSEKEEPING', 41000]], rich: false, advanceFlat0: false, partFlat1: false })

  // a broken meter at Lakeside: reported through the real function (a fault, not a reading)
  const lk = apartments[1]; const LT = (sql, p) => as(lk.treas, sql, p), LA = (sql, p) => as(lk.admin, sql, p)
  try { await LT(`select public.biz_meter_fault_report($1,$2,'Display cracked; reading cannot be taken (synthetic scenario)')`, [result.lk.meters[3], dd(mo(0), Math.min(6, todayDay))]) } catch (e) { notes.push('meter fault not reported: ' + e.message) }
  // effective-dated flat history at Lakeside: flat 105 extended (area 1050 to 1250) from the current month; the earlier months keep their own area
  try { await change(LA, `public.biz_propose_flat_config($1,$2,1250,true,'3BHK','Extension completed; chargeable area re-measured (synthetic scenario)')`, [lk.ids[4], mo(0)]) } catch (e) { notes.push('flat config not set: ' + e.message) }

  // bank statements. Lakeside: a December statement part-matched (some payments matched, a combined deposit, an unknown deposit, a duplicate pair, bank charges). Grand Horizon: a statement staged for review with errors.
  const lkp = result.lk.payments.filter((p) => p.last).slice(0, 6), seenRefs = lkp.map((p) => p.ref)
  const rows = [
    ...lkp.slice(0, 4).map((p, i) => ({ date: p.date, credit: String(p.amt), reference: p.ref, description: `UPI/${p.ref}/resident ${i + 1}` })),
    ...(lkp.length >= 6 ? [{ date: lkp[4].date, credit: String(lkp[4].amt + lkp[5].amt), reference: 'NEFT-COMBINED-7', description: 'NEFT combined deposit of two flats' }] : []),
    { date: dd(mo(0), Math.min(5, todayDay)), credit: '2500', reference: 'UTR-UNKNOWN-1', description: 'UPI from an unknown payer' },
    { date: dd(mo(0), Math.min(5, todayDay)), credit: '1000', reference: 'UTR-DUP-9', description: 'UPI duplicate test' }, { date: dd(mo(0), Math.min(5, todayDay)), credit: '1000', reference: 'UTR-DUP-9', description: 'UPI duplicate test' },
    { date: dd(mo(0), Math.min(6, todayDay)), debit: '354', description: 'Bank charges' },
  ]
  const acct = result.lk.bank
  const st = (await LT(`select public.biz_bank_stage($1,$2,$3::jsonb,'lakeside-statement.csv') as r`, [lk.id, acct, JSON.stringify(rows)])).r
  await LT(`select public.biz_bank_import_confirm($1,'seed-lk-import-1')`, [st.statement_id])
  const lines = (await run(c, lk.treas, () => c.query(`select line_id as id, reference, amount from public.biz_v_bank_lines where apartment_id = $1`, [lk.id]), true)).rows
  for (const p of lkp.slice(0, 2)) { const line = lines.find((l) => l.reference === p.ref); const txn = (await c.query(`select txn_id from public.biz_resident_payments where id = $1`, [p.id])).rows[0].txn_id; if (line) await LT(`select public.biz_bank_match($1,$2::jsonb,$3)`, [line.id, JSON.stringify([{ txn, amount: p.amt }]), `seed-lk-match-${p.ref}`]).catch((e) => notes.push('match skipped: ' + e.message)) }
  const gh = apartments[2]; const GT = (sql, p) => as(gh.treas, sql, p)
  await GT(`select public.biz_bank_stage($1,$2,$3::jsonb,'horizon-statement.csv') as r`, [gh.id, result.gh.bank, JSON.stringify([{ date: dd(mo(0), 2), credit: '15000', reference: 'UTR-GH-1', description: 'UPI/UTR-GH-1' }, { date: 'not-a-date', credit: '500', description: 'bad date row' }, { date: dd(mo(0), 3), credit: '0', description: 'zero amount row' }, { date: dd(mo(0), 4), debit: '1200', description: 'Bank charges' }])]).catch((e) => notes.push('horizon statement not staged: ' + e.message))

  // sample import files for the onboarding scenario (Clean Slate)
  const out = process.argv[2]
  if (out) {
    fs.mkdirSync(out, { recursive: true })
    const flats = ['flat_no,block,chargeable_area,flat_type,eligible']; const resid = ['flat_no,email,name,relationship,responsible']
    for (let i = 0; i < 30; i++) { const no = `${i < 15 ? 'A' : 'B'}-${101 + Math.floor((i % 15) / 3) * 100 + (i % 3)}`; flats.push(`${no},${i < 15 ? 'Block A' : 'Block B'},${[950, 1100, 1300][i % 3]},${['2BHK', '3BHK', '3BHK'][i % 3]},${i === 29 ? 'no' : 'yes'}`); if (i < 12) resid.push(`${no},owner${i + 1}@synthetic.invalid,Synthetic Owner ${i + 1},owner,yes`) }
    fs.writeFileSync(path.join(out, 'clean-slate-flats.csv'), flats.join('\n') + '\n'); fs.writeFileSync(path.join(out, 'clean-slate-residents.csv'), resid.join('\n') + '\n')
    fs.writeFileSync(path.join(out, 'clean-slate-flats-with-errors.csv'), ['flat_no,block,chargeable_area,flat_type,eligible', 'A-101,Block A,950,2BHK,yes', 'A-101,Block A,950,2BHK,yes', ',Block A,1000,2BHK,yes', 'A-103,Block A,abc,2BHK,yes'].join('\n') + '\n')
    const bankCsv = ['Date,Narration,Chq/Ref No,Withdrawal Amt,Deposit Amt,Closing Balance']; const lp = result.lk.payments.filter((p) => p.last).slice(6, 12)
    lp.forEach((p) => bankCsv.push(`${p.date},UPI/${p.ref}/resident,${p.ref},,${p.amt},`)); bankCsv.push(`${dd(mo(0), Math.min(6, todayDay))},Bank charges,,120,,`); bankCsv.push(`${dd(mo(0), Math.min(6, todayDay))},UPI from stranger,UTR-STRANGER-5,,1750,`)
    fs.writeFileSync(path.join(out, 'lakeside-second-statement.csv'), bankCsv.join('\n') + '\n')
    fs.writeFileSync(path.join(out, 'lakeside-first-statement-again.csv'), ['Date,Narration,Chq/Ref No,Withdrawal Amt,Deposit Amt', ...rows.map((r) => `${r.date},${r.description},${r.reference || ''},${r.debit || ''},${r.credit || ''}`)].join('\n') + '\n')
  }
  const counts = (await c.query(`select (select count(*) from public.living_apartments) apts, (select count(*) from public.living_flats) flats, (select count(*) from public.biz_resident_payments) pays, (select count(*) from public.biz_expenses) exps, (select count(*) from public.biz_bank_lines) lines`)).rows[0]
  console.log(`acceptance database ready: ${DBNAME} ${JSON.stringify(counts)}`); for (const n of notes) console.log('NOTE ' + n)
  void seenRefs; await c.end()
})().catch((e) => { console.error('SEED FAILED', e); process.exit(2) })
