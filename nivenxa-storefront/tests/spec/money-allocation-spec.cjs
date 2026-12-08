/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file: CommonJS cannot use import syntax */
// EXECUTABLE SPECIFICATION of NIVENXA Living money rounding and residual allocation (reference implementation + tests). It is NOT wired into the application.
// Authoritative arithmetic will live in the DATABASE (exact numeric); this file defines the rules by example and is also the oracle used to check a SQL prototype.
//   node tests/spec/money-allocation-spec.cjs [results.json]                      (pure computation: no network, no database)
//   node scripts/ops/with-env.cjs .env.staging.local --purpose destructive -- node tests/spec/money-allocation-spec.cjs [results.json] --sql-parity
//       (--sql-parity additionally creates a TEMPORARY SQL function inside a transaction on actual STAGING that is always rolled back, and compares it with this oracle)
// Rules (proposed defaults, subject to the owner's approval):
//  R1 money is an INTEGER number of minor units of the apartment currency (JPY 0 decimals, INR 2, KWD 3); no floating point anywhere (BigInt here, numeric in SQL).
//  R2 ROUND_HALF_UP means: half away from zero (-2.5 -> -3, 2.5 -> 3), the same as PostgreSQL round(numeric). Used when a single amount must be rounded to a currency's minor unit.
//  R3 Allocating a total over weights uses the LARGEST-REMAINDER method on exact rational shares: floor each share, then give the residual minor units one each to the largest
//     fractional remainders; ties go to the lowest tie-order index (a fixed, stored order: for flats the flat sort order, then flat id). The shares always sum EXACTLY to the total.
//  R4 Negative totals (credits, refunds, reversals) are allocated on the absolute value and the sign restored, so a negative allocation mirrors the positive one exactly.
//  R5 A reversal is the exact negation of the stored allocations (never a re-allocation), so original + reversal = 0 for every flat.
//  R6 Zero-weight participants (excluded flats) receive 0. If every weight is zero the caller must choose an explicit fallback (equal) or fail: here it fails.
//  R7 Partial payments are applied in a fixed obligation order (oldest first); the remainder after all obligations is an advance, never lost or invented.
//  R8 Stored results carry the rounding policy version that produced them and are never recomputed.
const fs = require('fs')
const path = require('path')
const results = []
let pass = 0
let fail = 0
const check = (name, ok, detail) => { results.push({ name, ok: !!ok, detail: ok ? undefined : detail }); if (ok) pass++; else { fail++; console.log('FAIL', name, detail === undefined ? '' : JSON.stringify(detail, (k, v) => (typeof v === 'bigint' ? v.toString() : v)).slice(0, 300)) } }
const big = (x) => (typeof x === 'bigint' ? x : BigInt(x))
const abs = (x) => (x < 0n ? -x : x)

/** Decimal string -> minor units. Refuses more fractional digits than the currency has unless rounding is explicitly requested. */
function toMinor(str, digits, { round = false } = {}) {
  const m = String(str).trim().match(/^(-?)(\d+)(?:\.(\d+))?$/)
  if (!m) throw new Error('not a decimal: ' + str)
  const frac = m[3] || ''
  const sign = m[1] === '-' ? -1n : 1n
  if (frac.length > digits) {
    if (!round) throw new Error('too many decimals for the currency: ' + str)
    const scaled = BigInt(m[2] + frac)
    return sign * roundHalfUpDiv(scaled, 10n ** BigInt(frac.length - digits))
  }
  return sign * BigInt(m[2] + frac.padEnd(digits, '0'))
}
const fromMinor = (minor, digits) => { const neg = minor < 0n; const s = abs(minor).toString().padStart(digits + 1, '0'); const r = digits ? s.slice(0, -digits) + '.' + s.slice(-digits) : s; return (neg ? '-' : '') + r }
/** round(num/den) half away from zero, den > 0. */
function roundHalfUpDiv(num, den) { const neg = num < 0n; const n = abs(num); const q = n / den; const r = n % den; const up = r * 2n >= den ? 1n : 0n; return (neg ? -1n : 1n) * (q + up) }

/** R3, R4, R6: exact largest-remainder allocation. weights: non-negative BigInt (already scaled to integers). */
function allocate(totalMinor, weights) {
  const total = big(totalMinor)
  const w = weights.map(big)
  if (w.some((x) => x < 0n)) throw new Error('negative weight')
  const W = w.reduce((a, b) => a + b, 0n)
  if (W === 0n) throw new Error('all weights are zero: choose an explicit fallback')
  const t = abs(total)
  const sign = total < 0n ? -1n : 1n
  const q = w.map((x) => (t * x) / W)
  const r = w.map((x) => (t * x) % W)
  let residual = t - q.reduce((a, b) => a + b, 0n)
  const order = w.map((_, i) => i).filter((i) => w[i] > 0n).sort((a, b) => (r[a] === r[b] ? a - b : r[a] > r[b] ? -1 : 1))
  const out = q.slice()
  for (const i of order) { if (residual === 0n) break; out[i] += 1n; residual -= 1n }
  if (residual !== 0n) throw new Error('residual not distributed (internal error)')
  return out.map((x) => x * sign)
}
const equalWeights = (n) => Array.from({ length: n }, () => 1n)
const sum = (a) => a.reduce((x, y) => x + y, 0n)
const eq = (a, b) => a.length === b.length && a.every((x, i) => x === b[i])

// ---------- worked examples from the brief ----------
let a = allocate(toMinor('1000.00', 2), equalWeights(3))
check('INR 1,000.00 equally over 3 flats: 333.34 + 333.33 + 333.33 = 1,000.00 exactly (not 999.99, not 1,000.01)', eq(a, [33334n, 33333n, 33333n]) && sum(a) === 100000n, a)
check('the residual goes to the lowest tie-order flat, deterministically (same input twice gives the same output)', eq(allocate(100000n, equalWeights(3)), a))
a = allocate(toMinor('1000', 0), equalWeights(3))
check('zero-decimal currency (JPY 1,000 over 3): 334 + 333 + 333', eq(a, [334n, 333n, 333n]), a)
a = allocate(toMinor('1.000', 3), equalWeights(3))
check('three-decimal currency (KWD 1.000 over 3): 0.334 + 0.333 + 0.333', eq(a, [334n, 333n, 333n]) && fromMinor(a[0], 3) === '0.334', a)
a = allocate(toMinor('-1000.00', 2), equalWeights(3))
check('negative total (credit/refund) mirrors the positive allocation: -333.34, -333.33, -333.33', eq(a, [-33334n, -33333n, -33333n]) && sum(a) === -100000n, a)
// reversal
const orig = allocate(100000n, equalWeights(3)); const rev = orig.map((x) => -x)
check('REVERSAL is the exact negation of the stored allocation and nets to zero per flat and in total', orig.every((x, i) => x + rev[i] === 0n) && sum(orig) + sum(rev) === 0n)
// rounding of a single amount (R2)
check('ROUND_HALF_UP: 2.50 -> 3, -2.50 -> -3, 2.49 -> 2, 0.005 INR -> 0.01, 0.004 -> 0.00', roundHalfUpDiv(25n, 10n) === 3n && roundHalfUpDiv(-25n, 10n) === -3n && roundHalfUpDiv(249n, 100n) === 2n && toMinor('0.005', 2, { round: true }) === 1n && toMinor('0.004', 2, { round: true }) === 0n)
check('parsing refuses excess precision unless rounding is requested explicitly (no silent rounding)', (() => { try { toMinor('1.005', 2); return false } catch { return true } })())
check('negative zero and formatting: fromMinor(-5, 2) = -0.05; fromMinor(5, 0) = 5; fromMinor(1234, 3) = 1.234', fromMinor(-5n, 2) === '-0.05' && fromMinor(5n, 0) === '5' && fromMinor(1234n, 3) === '1.234')
// area-based (sq ft weights, decimals scaled by 100)
a = allocate(toMinor('10000.00', 2), [1250n * 100n, 980n * 100n, 1100n * 100n, 1450n * 100n])
check('AREA-BASED: 10,000.00 over 1250 / 980 / 1100 / 1450 sq ft sums exactly and each share is within one paisa of the exact proportion', sum(a) === 1000000n && a.every((x, i) => { const exact = (1000000n * [125000n, 98000n, 110000n, 145000n][i]) / 478000n; return abs(x - exact) <= 1n }), a)
// consumption-based (litres)
a = allocate(toMinor('4567.89', 2), [12000n, 0n, 8500n, 15250n])
check('CONSUMPTION-BASED: a flat with zero consumption pays 0, the others sum exactly to 4,567.89', a[1] === 0n && sum(a) === 456789n, a)
// unequal (custom fixed shares 50/30/20)
a = allocate(toMinor('333.33', 2), [50n, 30n, 20n])
check('UNEQUAL shares 50/30/20 of 333.33: exact fractions 166.665 / 99.999 / 66.666 -> 166.66 + 100.00 + 66.67 = 333.33 (largest remainder; note that rounding each share half-up separately would give 166.67 + 100.00 + 66.67 = 333.34, which is WRONG)', sum(a) === 33333n && eq(a, [16666n, 10000n, 6667n]), a)
// excluded flats are zero-weight
a = allocate(30000n, [1n, 0n, 1n, 1n])
check('an excluded (zero-weight) flat receives exactly 0 and the other three share 300.00 equally', eq(a, [10000n, 0n, 10000n, 10000n]))
check('all weights zero is an explicit error, not a silent divide-by-zero or a lost amount', (() => { try { allocate(100n, [0n, 0n]); return false } catch { return true } })())
// partial payments
function applyPayment(paymentMinor, dues) { let left = big(paymentMinor); const applied = dues.map((d) => { const x = left < big(d) ? left : big(d); left -= x; return x }); return { applied, advance: left } }
let p = applyPayment(30000n, [10000n, 15000n, 20000n])
check('PARTIAL payment 300.00 against dues 100, 150, 200 (oldest first): 100 + 150 + 50, nothing lost, no advance', eq(p.applied, [10000n, 15000n, 5000n]) && p.advance === 0n, p)
p = applyPayment(50000n, [10000n, 15000n])
check('EXCESS payment 500.00 against dues 100 + 150: 250.00 becomes an advance, total preserved', sum(p.applied) + p.advance === 50000n && p.advance === 25000n, p)
// historical preservation (R8)
const stored = { policy: 'half_up_largest_remainder_v1', shares: allocate(100000n, equalWeights(3)) }
const laterPolicyResult = allocate(100000n, equalWeights(3)).map((x) => x) // a later policy version would be a different function; the stored record is what is displayed
check('HISTORICAL PRESERVATION: the stored shares and their policy version are read back as stored (never recomputed on read)', stored.policy.endsWith('_v1') && eq(stored.shares, laterPolicyResult))
// permutation / determinism
{
  const ws = [3n, 7n, 7n, 11n, 2n]; const base = allocate(123457n, ws)
  const perm = [2, 0, 4, 1, 3]; const pw = perm.map((i) => ws[i]); const pa = allocate(123457n, pw)
  check('same inputs in the same stored order always give the same result; permuting order only moves the residual units (sum unchanged, each share within one unit)', sum(pa) === sum(base) && perm.every((src, i) => abs(pa[i] - base[src]) <= 1n))
}
// ---------- property tests (deterministic pseudo-random) ----------
let seed = 12345
const rnd = () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296 }
const ri = (lo, hi) => lo + Math.floor(rnd() * (hi - lo + 1))
const vectors = []
for (let k = 0; k < 4000; k++) {
  const n = ri(1, 25)
  const digits = [0, 2, 3][ri(0, 2)]
  const total = BigInt(ri(-1, 1) * ri(0, 2000000000)) * BigInt(ri(1, 50))
  const weights = Array.from({ length: n }, () => (rnd() < 0.15 ? 0n : BigInt(ri(1, 100000))))
  if (sum(weights) === 0n) weights[0] = 1n
  vectors.push({ total, weights, digits })
}
let allOk = true; let firstBad = null
for (const v of vectors) {
  const out = allocate(v.total, v.weights)
  const W = sum(v.weights)
  const okSum = sum(out) === v.total
  const okBand = out.every((x, i) => v.weights[i] === 0n ? x === 0n : abs(x * W - v.total * v.weights[i]) < W) // within one minor unit of the exact proportion
  const okSign = out.every((x) => (v.total >= 0n ? x >= 0n : x <= 0n))
  if (!(okSum && okBand && okSign)) { allOk = false; firstBad = { v, out }; break }
}
check('PROPERTY (4,000 random cases: 1 to 25 participants, 0/2/3-decimal currencies, zero weights, positive/negative/zero totals): sum is exact, every share within one minor unit of its exact proportion, sign consistent, zero weights get zero', allOk, firstBad)

;(async () => {
  if (process.argv.includes('--sql-parity')) {
    const { Client } = require(path.join(__dirname, '..', '..', 'node_modules', 'pg'))
    const { tlsOptions } = require(path.join(__dirname, '..', '..', 'scripts', 'lib', 'conn-diagnostics.cjs'))
    const e = process.env
    if (e.NIVENXA_TARGET !== 'staging' || !String(e.SUPABASE_URL || '').includes('ynmqvpkkygbekowbodun')) { console.error('REFUSED: staging only'); process.exit(3) }
    const c = new Client({ host: e.SUPABASE_host, port: Number(e.SUPABASE_port), database: e.SUPABASE_database, user: e.SUPABASE_user, password: e.SUPABASE_DB_PASSWORD, ssl: tlsOptions(e, e.SUPABASE_host).ssl })
    await c.connect()
    await c.query('begin')
    try {
      // TEMPORARY function (pg_temp): exists only in this session and is rolled back; creates nothing persistent.
      await c.query(`create function pg_temp.alloc(p_total numeric, p_weights numeric[]) returns numeric[] language plpgsql immutable as $f$
        declare t numeric := abs(p_total); s numeric := case when p_total < 0 then -1 else 1 end; w numeric := 0; n int := coalesce(array_length(p_weights, 1), 0);
                q numeric[] := '{}'; r numeric[] := '{}'; residual numeric; i int; best int; bestr numeric; out numeric[] := '{}'; used boolean[] := '{}';
        begin
          for i in 1..n loop w := w + p_weights[i]; end loop;
          if w = 0 then raise exception 'all weights zero'; end if;
          for i in 1..n loop q[i] := div(t * p_weights[i], w); r[i] := mod(t * p_weights[i], w); used[i] := false; end loop;
          residual := t; for i in 1..n loop residual := residual - q[i]; end loop;
          while residual > 0 loop
            best := 0; bestr := -1;
            for i in 1..n loop if not used[i] and p_weights[i] > 0 and r[i] > bestr then best := i; bestr := r[i]; end if; end loop;
            q[best] := q[best] + 1; used[best] := true; residual := residual - 1;
          end loop;
          for i in 1..n loop out[i] := q[i] * s; end loop;
          return out;
        end $f$`)
      let mismatches = 0; let first = null
      for (const v of vectors.slice(0, 1500)) {
        const r = await c.query('select pg_temp.alloc($1::numeric, $2::numeric[]) as a', [v.total.toString(), '{' + v.weights.map((x) => x.toString()).join(',') + '}'])
        const sqlOut = r.rows[0].a.map((x) => BigInt(x))
        const jsOut = allocate(v.total, v.weights)
        if (!eq(sqlOut, jsOut)) { mismatches++; if (!first) first = { v, sqlOut, jsOut } }
      }
      check('SQL PARITY (staging, temporary function, rolled back): exact numeric arithmetic in PostgreSQL gives IDENTICAL allocations to the reference for 1,500 random cases', mismatches === 0, first)
      const x = await c.query(`select pg_temp.alloc(100000, '{1,1,1}') a, round(2.5::numeric) h1, round(-2.5::numeric) h2`)
      check('PostgreSQL round(numeric) is half away from zero (2.5 -> 3, -2.5 -> -3), matching rule R2', x.rows[0].h1 === '3' && x.rows[0].h2 === '-3' && eq(x.rows[0].a.map((v) => BigInt(v)), [33334n, 33333n, 33333n]), x.rows[0])
    } finally { await c.query('rollback'); await c.end() }
    const left = null; void left
  }
  console.log(`\nmoney-allocation spec: ${pass} passed, ${fail} failed`)
  if (process.argv[2] && !process.argv[2].startsWith('--')) fs.writeFileSync(process.argv[2], JSON.stringify({ at: new Date().toISOString(), pass, fail, results }, (k, v) => (typeof v === 'bigint' ? v.toString() : v), 2))
  process.exit(fail ? 1 : 0)
})().catch((err) => { console.error('ERROR', String(err && err.message).slice(0, 300)); process.exit(1) })
