'use client'
import { useId, useRef, useState, useSyncExternalStore, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react'
import SubjectIcon, { type Subject } from '@/app/living/_ui/SubjectIcon'
import type { IconName } from '@/app/living/_ui/Icon'
import s from '@/app/living/_ui/ui.module.scss'
import c from './reports.module.scss'

// Charts for the financial reports. They draw figures the database already worked out; they add nothing up except where a caller passes totals.
// Colours (docs/living-ui-rules.md, Charts): Deep Jamun, Peacock and grey, in fixed order, never cycled. Each series also has its own line style or fill pattern, in the legend
// and the tooltip as well, so that colour alone never tells two series apart.
// Every chart has a legend for two or more series, a tooltip on hover and on keyboard focus (arrow keys), and a table view with the same numbers.
export const SERIES = ['var(--nx-chart-1)', 'var(--nx-chart-2)', 'var(--nx-chart-3)'] as const
const DASH = [undefined, '7 5', '2 5'] as const
type Pal = readonly string[]
/** A sample of the series as it is drawn: solid, striped or dotted. `pal`: the colours of a chart that uses the money colours (bank and cash held green, owed red) instead of the series colours. */
const swatch = (i: number, pal: Pal = SERIES) => ({ background: i === 0 ? pal[0] : i === 1 ? `repeating-linear-gradient(45deg, ${pal[1]} 0 3px, var(--nx-surface) 3px 5px)` : `radial-gradient(circle, ${pal[2]} 1.4px, var(--nx-surface) 1.7px) 0 0 / 4px 4px` })
/** The look shared by every chart card: `icon` starts its heading with the 40 px icon square, `action` sits on the right of the heading (a link such as Detailed reports),
 *  `height` sets the plot's height (a page that fits the window), `bare` leaves out the card's own frame (a chart inside another card). */
interface Look { icon?: [Subject, IconName]; action?: ReactNode; height?: number; bare?: boolean; /** the card around the chart shows the title in the shared card header: the caption is for screen readers only */ titled?: boolean; /** the least room a period name needs (short month names need less) */ labelRoom?: number }
function Caption({ title, note, icon, action, titled }: { title: string; note?: string } & Look) {
  if (titled) return <figcaption className={s.sr}>{title}{note ? `. ${note}` : ''}</figcaption>
  if (!icon && !action) return <figcaption><strong>{title}</strong>{note ? <span className={s.sub}>{note}</span> : null}</figcaption>
  // the link sits on the line under the title, after the note, so the title keeps one line in a narrow card
  return <figcaption className={c.head}>{icon ? <SubjectIcon head subject={icon[0]} name={icon[1]} /> : null}<span className={c.names}><strong>{title}</strong>{note || action ? <span className={c.line}>{note ? <span>{note}</span> : null}{action ? <span className={c.action}>{action}</span> : null}</span> : null}</span></figcaption>
}
export interface Series { name: string; values: number[] }
/** A column series may have gaps: null is drawn as no column and read out as the chart's missing text (for example a month with no approved budget), never as zero. */
export interface ColumnSeries { name: string; values: (number | null)[] }
interface Fmt { locale: string; currency: string }

const money = (f: Fmt, n: number) => { try { return new Intl.NumberFormat(f.locale, { style: 'currency', currency: f.currency, maximumFractionDigits: 0 }).format(n) } catch { return String(Math.round(n)) } }
const tick = (f: Fmt, n: number) => { try { return new Intl.NumberFormat(f.locale, { notation: Math.abs(n) >= 10000 ? 'compact' : 'standard', maximumFractionDigits: 1 }).format(n) } catch { return String(n) } }
/** Clean axis steps (1, 2, 2.5, 5 × 10^n) covering min..max, always including zero. */
function niceTicks(min: number, max: number, count = 4): number[] {
  const lo = Math.min(0, min), hi = Math.max(0, max)
  if (hi === lo) return [0, 1]
  const raw = (hi - lo) / count, mag = 10 ** Math.floor(Math.log10(raw)), step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((x) => x >= raw) ?? 10 * mag
  const out: number[] = []; for (let v = Math.floor(lo / step) * step; v <= hi + step * 0.001; v += step) out.push(Math.round(v * 100) / 100)
  if (out[out.length - 1] < hi) out.push(out[out.length - 1] + step)
  return out
}

/** The width the chart's box has on screen (so text keeps its real size on a phone). 640 before the page is measured. */
function useWidth() {
  const ref = useRef<HTMLDivElement>(null)
  const width = useSyncExternalStore(
    (notify) => { const el = ref.current; if (!el || typeof ResizeObserver === 'undefined') return () => {}; const ro = new ResizeObserver(notify); ro.observe(el); return () => ro.disconnect() },
    () => Math.max(280, Math.round(ref.current?.clientWidth ?? 640)),
    () => 640,
  )
  return { ref, width }
}

function Legend({ names, pal = SERIES }: { names: string[]; pal?: Pal }) {
  if (names.length < 2) return null
  return <ul className={c.legend}>{names.map((n, i) => <li key={n}><span className={c.swatch} style={{ ...swatch(i, pal), border: `1px solid ${pal[i]}` }} aria-hidden="true" />{n}</li>)}</ul>
}
/** The chart's numbers as a table for screen readers only (owner review of 10a, 23 Dec: no "Show as a table" on the cards; the Figures view shows the tables). `label` is kept for the callers. */
function TableView({ caption, head, rows }: { caption: string; head: string[]; rows: (string | number)[][]; label: string }) {
  return (
    <div className={s.sr}><table><caption>{caption}</caption>
      <thead><tr>{head.map((h, i) => <th key={i} scope="col">{h}</th>)}</tr></thead>
      <tbody>{rows.map((r, i) => <tr key={i}>{r.map((v, j) => j === 0 ? <th key={j} scope="row">{v}</th> : <td key={j}>{v}</td>)}</tr>)}</tbody>
    </table></div>
  )
}
/** A bar or column with a 4px rounded data end and a square end at the baseline (y0). Vertical: x is the left edge; horizontal: the roles swap. */
function barPath(x: number, w: number, y0: number, y1: number, horizontal = false) {
  const len = Math.abs(y1 - y0); if (len < 0.5) return ''
  const r = Math.min(4, len, w / 2), dir = y1 < y0 ? -1 : 1
  if (!horizontal) {
    const e = y1, b = y0
    return `M${x},${b} L${x},${e - dir * r} Q${x},${e} ${x + r},${e} L${x + w - r},${e} Q${x + w},${e} ${x + w},${e - dir * r} L${x + w},${b} Z`
  }
  const e = y1, b = y0
  return `M${b},${x} L${e - dir * r},${x} Q${e},${x} ${e},${x + r} L${e},${x + w - r} Q${e},${x + w} ${e - dir * r},${x + w} L${b},${x + w} Z`
}

function Tip({ x, y, width, title, lines, f, missing = '—', pal = SERIES }: { x: number; y: number; width: number; title: string; lines: { name: string; value: number | null; i: number }[]; f: Fmt; missing?: string; pal?: Pal }) {
  const left = Math.max(8, Math.min(x + 12, width - 264))
  return <div className={c.tip} style={{ left, top: Math.max(0, y - 8) }} role="presentation"><strong>{title}</strong>{lines.map((l) => <span key={l.name}><i style={{ ...swatch(l.i, pal), border: `1px solid ${pal[l.i]}` }} aria-hidden="true" />{l.name}: <b>{l.value == null ? missing : money(f, l.value)}</b></span>)}</div>
}

/** Paired columns per period (for example billed and collected). */
export function ColumnChart({ title, note, labels, series, fmt, tableLabel, periodLabel, missing = '—', icon, action, height, bare, children, labelRoom = 64, titled }: { title: string; note?: string; labels: string[]; series: ColumnSeries[]; fmt: Fmt; tableLabel: string; periodLabel: string; missing?: string; children?: ReactNode } & Look) {
  const { ref, width } = useWidth(); const [hot, setHot] = useState<number | null>(null); const pid = useId().replace(/[^a-zA-Z0-9]/g, '')
  const H = height ?? 240, L = 52, R = 8, T = 12, B = height ? 28 : 44
  const all = series.flatMap((x) => x.values.filter((v): v is number => v != null)), ticks = niceTicks(Math.min(...all, 0), Math.max(...all, 0)), lo = ticks[0], hi = ticks[ticks.length - 1]
  const show = (v: number | null | undefined) => v == null ? missing : money(fmt, v)
  const y = (v: number) => T + (H - T - B) * (1 - (v - lo) / (hi - lo || 1)), band = (width - L - R) / Math.max(1, labels.length)
  const bw = Math.min(24, Math.max(4, (band * 0.7 - 2 * (series.length - 1)) / series.length)), group = bw * series.length + 2 * (series.length - 1)
  const every = Math.ceil(labels.length / Math.max(1, Math.floor((width - L - R) / labelRoom)))
  const summary = labels.map((l, i) => `${l}: ${series.map((x) => `${x.name} ${show(x.values[i])}`).join(', ')}`).join('; ')
  const pick = (e: PointerEvent<SVGSVGElement>) => { const r = e.currentTarget.getBoundingClientRect(); const i = Math.floor((e.clientX - r.left - L) / band); setHot(i >= 0 && i < labels.length ? i : null) }
  const key = (e: KeyboardEvent<SVGSVGElement>) => { if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') { e.preventDefault(); setHot((h) => Math.min(labels.length - 1, Math.max(0, (h ?? -1) + (e.key === 'ArrowRight' ? 1 : -1)))) } else if (e.key === 'Escape') setHot(null) }
  return (
    <figure className={bare ? c.bare : c.figure}>
      <Caption title={title} note={note} icon={icon} action={action} titled={titled} />
      <Legend names={series.map((x) => x.name)} />
      <div ref={ref} className={c.plot}>
        <svg width={width} height={H} role="img" aria-label={`${title}. ${summary}`} tabIndex={0} onPointerMove={pick} onPointerLeave={() => setHot(null)} onKeyDown={key} onBlur={() => setHot(null)}>
          <defs>
            <pattern id={`${pid}-1`} width={5} height={5} patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width={5} height={5} fill="var(--nx-surface)" /><rect width={3} height={5} fill={SERIES[1]} /></pattern>
            <pattern id={`${pid}-2`} width={4} height={4} patternUnits="userSpaceOnUse"><rect width={4} height={4} fill="var(--nx-surface)" /><circle cx={2} cy={2} r={1.4} fill={SERIES[2]} /></pattern>
          </defs>
          {ticks.map((v) => <g key={v}><line x1={L} x2={width - R} y1={y(v)} y2={y(v)} className={v === 0 ? c.base : c.grid} /><text x={L - 6} y={y(v) + 4} textAnchor="end" className={c.tick}>{tick(fmt, v)}</text></g>)}
          {labels.map((l, i) => {
            const x0 = L + band * i + (band - group) / 2
            return <g key={i}>
              {hot === i ? <rect x={L + band * i} y={T} width={band} height={H - T - B} className={c.hot} /> : null}
              {series.map((sr, k) => sr.values[i] == null ? null : <path key={k} d={barPath(x0 + k * (bw + 2), bw, y(0), y(sr.values[i] ?? 0))} fill={k === 0 ? SERIES[0] : `url(#${pid}-${k})`} stroke={SERIES[k]} strokeWidth={1} />)}
              {i % every === 0 ? <text x={L + band * i + band / 2} y={H - B + 16} textAnchor="middle" className={c.tick}>{l}</text> : null}
            </g>
          })}
        </svg>
        {hot != null ? <Tip x={L + band * hot + band / 2} y={T} width={width} title={labels[hot]} lines={series.map((x, i) => ({ name: x.name, value: x.values[hot] ?? null, i }))} f={fmt} missing={missing} /> : null}
      </div>
      {children}
      <TableView caption={title} label={tableLabel} head={[periodLabel, ...series.map((x) => x.name)]} rows={labels.map((l, i) => [l, ...series.map((x) => show(x.values[i]))])} />
    </figure>
  )
}

/** Lines of the same unit across periods (money held and money owed at each period's end). */
export function LineChart({ title, note, labels, series, fmt, tableLabel, periodLabel, colors, icon, action, height, bare, titled }: { title: string; note?: string; labels: string[]; series: Series[]; fmt: Fmt; tableLabel: string; periodLabel: string; /** money colours in place of the series colours, in the order of `series` */ colors?: Pal } & Look) {
  const { ref, width } = useWidth(); const [hot, setHot] = useState<number | null>(null); const pal = colors ?? SERIES
  const H = height ?? 240, L = 52, R = 12, T = 12, B = height ? 28 : 44
  const all = series.flatMap((x) => x.values), ticks = niceTicks(Math.min(...all, 0), Math.max(...all, 0)), lo = ticks[0], hi = ticks[ticks.length - 1]
  const y = (v: number) => T + (H - T - B) * (1 - (v - lo) / (hi - lo || 1))
  const IN = 32   // room for the first and last period names
  const step = labels.length > 1 ? (width - L - R - 2 * IN) / (labels.length - 1) : 0, x = (i: number) => labels.length > 1 ? L + IN + step * i : (L + width - R) / 2
  const every = Math.ceil(labels.length / Math.max(1, Math.floor((width - L - R) / 64)))
  const summary = labels.map((l, i) => `${l}: ${series.map((sr) => `${sr.name} ${money(fmt, sr.values[i] ?? 0)}`).join(', ')}`).join('; ')
  const pick = (e: PointerEvent<SVGSVGElement>) => { const r = e.currentTarget.getBoundingClientRect(); const i = step ? Math.round((e.clientX - r.left - L - IN) / step) : 0; setHot(i >= 0 && i < labels.length ? i : null) }
  const key = (e: KeyboardEvent<SVGSVGElement>) => { if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') { e.preventDefault(); setHot((h) => Math.min(labels.length - 1, Math.max(0, (h ?? -1) + (e.key === 'ArrowRight' ? 1 : -1)))) } else if (e.key === 'Escape') setHot(null) }
  return (
    <figure className={bare ? c.bare : c.figure}>
      <Caption title={title} note={note} icon={icon} action={action} titled={titled} />
      <Legend names={series.map((sr) => sr.name)} pal={pal} />
      <div ref={ref} className={c.plot}>
        <svg width={width} height={H} role="img" aria-label={`${title}. ${summary}`} tabIndex={0} onPointerMove={pick} onPointerLeave={() => setHot(null)} onKeyDown={key} onBlur={() => setHot(null)}>
          {ticks.map((v) => <g key={v}><line x1={L} x2={width - R} y1={y(v)} y2={y(v)} className={v === 0 ? c.base : c.grid} /><text x={L - 6} y={y(v) + 4} textAnchor="end" className={c.tick}>{tick(fmt, v)}</text></g>)}
          {labels.map((l, i) => i % every === 0 ? <text key={i} x={x(i)} y={H - B + 16} textAnchor="middle" className={c.tick}>{l}</text> : null)}
          {hot != null ? <line x1={x(hot)} x2={x(hot)} y1={T} y2={H - B} className={c.cross} /> : null}
          {series.map((sr, k) => <g key={k}>
            {labels.length > 1 ? <polyline points={sr.values.map((v, i) => `${x(i)},${y(v)}`).join(' ')} fill="none" stroke={pal[k]} strokeWidth={2} strokeDasharray={DASH[k]} strokeLinejoin="round" strokeLinecap="round" /> : null}
            {sr.values.map((v, i) => (i === sr.values.length - 1 || hot === i || labels.length === 1) ? <circle key={i} cx={x(i)} cy={y(v)} r={4} fill={pal[k]} stroke="var(--nx-surface)" strokeWidth={2} /> : null)}
          </g>)}
        </svg>
        {hot != null ? <Tip x={x(hot)} y={T} width={width} title={labels[hot]} lines={series.map((sr, i) => ({ name: sr.name, value: sr.values[hot] ?? 0, i }))} f={fmt} pal={pal} /> : null}
      </div>
      <TableView caption={title} label={tableLabel} head={[periodLabel, ...series.map((sr) => sr.name)]} rows={labels.map((l, i) => [l, ...series.map((sr) => money(fmt, sr.values[i] ?? 0))])} />
    </figure>
  )
}

/** One series as horizontal bars, largest first (spending by heading). Each row is named on the left and its amount sits at the bar's end. */
export function BarList({ title, note, rows, fmt, tableLabel, nameLabel, valueLabel, countLabel, icon, action, bare, rowHeight, amountRight, titled }: { title: string; note?: string; rows: { name: string; value: number; count?: number }[]; fmt: Fmt; tableLabel: string; nameLabel: string; valueLabel: string; countLabel?: string
  /** a smaller row (a page that fits the window) */ rowHeight?: number; /** each amount in full on the right edge, the bars between the names and the amounts */ amountRight?: boolean } & Look) {
  const { ref, width } = useWidth(); const [hot, setHot] = useState<number | null>(null)
  const shown = rows.filter((r) => r.value > 0), rowH = rowHeight ?? 32, bh = Math.min(20, rowH - 10), nameW = Math.min(180, Math.round(width * (amountRight ? 0.46 : 0.38))), valW = amountRight ? Math.min(110, Math.round(width * 0.3)) : 84
  const H = Math.max(rowH, shown.length * rowH), max = Math.max(...shown.map((r) => r.value), 1), len = (v: number) => (width - nameW - valW - 8) * (v / max)
  const summary = shown.map((r) => `${r.name} ${money(fmt, r.value)}`).join('; ')
  const key = (e: KeyboardEvent<SVGSVGElement>) => { if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); setHot((h) => Math.min(shown.length - 1, Math.max(0, (h ?? -1) + (e.key === 'ArrowDown' ? 1 : -1)))) } else if (e.key === 'Escape') setHot(null) }
  return (
    <figure className={bare ? c.bare : c.figure}>
      <Caption title={title} note={note} icon={icon} action={action} titled={titled} />
      <div ref={ref} className={c.plot}>
        <svg width={width} height={H} role="img" aria-label={`${title}. ${summary}`} tabIndex={0} onKeyDown={key} onBlur={() => setHot(null)} onPointerLeave={() => setHot(null)}>
          {shown.map((r, i) => <g key={r.name} onPointerEnter={() => setHot(i)}>
            {hot === i ? <rect x={0} y={i * rowH} width={width} height={rowH} className={c.hot} /> : null}
            <text x={0} y={i * rowH + rowH / 2 + 4} className={c.name}>{r.name.length > nameW / 7 ? r.name.slice(0, Math.floor(nameW / 7) - 1) + '…' : r.name}</text>
            <path d={barPath(i * rowH + (rowH - bh) / 2, bh, nameW, nameW + Math.max(1, len(r.value)), true)} fill={SERIES[0]} />
            {amountRight ? <text x={width - 2} y={i * rowH + rowH / 2 + 4} textAnchor="end" className={c.value}>{money(fmt, r.value)}</text>
              : <text x={nameW + len(r.value) + 6} y={i * rowH + rowH / 2 + 4} className={c.value}>{tick(fmt, r.value)}</text>}
          </g>)}
        </svg>
        {hot != null && shown[hot] ? <Tip x={nameW + len(shown[hot].value)} y={hot * rowH} width={width} title={shown[hot].name} lines={[{ name: valueLabel, value: shown[hot].value, i: 0 }]} f={fmt} /> : null}
      </div>
      <TableView caption={title} label={tableLabel} head={[nameLabel, valueLabel, ...(countLabel ? [countLabel] : [])]} rows={rows.map((r) => [r.name, money(fmt, r.value), ...(countLabel ? [String(r.count ?? '')] : [])])} />
    </figure>
  )
}
