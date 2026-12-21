import { ArrowDownIcon, ArrowUpIcon } from 'lucide-react'
import { useMemo, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react'
import { cn } from '@/lib/utils'
import { SectionTitle } from '@/components/layout'
import { ReorderableTh } from '@/components/ReorderableColumns'
import { SeasonHistory } from '@/components/SeasonHistory'
import { Ability, AvgRating } from '@/components/ui'
import { dayIndex, nearestIndex, niceTicks } from '@/domain/chart'
import { progressOf, snapshotRating, type HistoryEntry } from '@/domain/history'
import type { RoleDefinition } from '@/domain/types'
import { useColumnWidths } from '@/lib/useColumnWidths'
import { useHiddenColumns } from '@/lib/useHiddenColumns'
import { useElementWidth } from '@/lib/useElementWidth'
import { useI18n } from '@/i18n'

/** Variation signée et colorée (« +3 », « −1 »), rien si elle est nulle ou inconnue. */
export function Delta({ value, digits = 0, className }: { value: number | null; digits?: number; className?: string }) {
  if (value === null || Math.abs(value) < (digits ? 0.05 : 0.5)) return <span className={cn('text-slate-600', className)}>–</span>
  const text = Math.abs(value).toFixed(digits)
  return (
    <span className={cn('tabular-nums', value > 0 ? 'text-emerald-300' : 'text-rose-300', className)}>
      {value > 0 ? '+' : '−'}{text}
    </span>
  )
}

type SeriesKey = 'ca' | 'pa' | 'rating' | 'value'
type SortKey = 'date' | 'age' | 'ca' | 'pa' | 'rating' | 'avgRating' | 'minutes' | 'value' | 'wage' | 'club'

const WIDTHS_KEY = 'history.columnWidths'
const HIDDEN_KEY = 'history.hiddenColumns'
const COLUMNS: readonly SortKey[] = ['date', 'age', 'ca', 'pa', 'rating', 'avgRating', 'minutes', 'value', 'wage', 'club']
interface Row { e: HistoryEntry; rating: number }
interface IndexedRow extends Row { origIdx: number }

/** Compare deux valeurs en plaçant toujours les valeurs nulles ou vides en dernier. */
function compareNullable(a: string | number | null | undefined, b: string | number | null | undefined, desc: boolean): number {
  const aEmpty = a === null || a === undefined || a === '' || (typeof a === 'number' && Number.isNaN(a))
  const bEmpty = b === null || b === undefined || b === '' || (typeof b === 'number' && Number.isNaN(b))
  if (aEmpty && bEmpty) return 0
  if (aEmpty) return 1
  if (bEmpty) return -1
  const cmp = typeof a === 'string' && typeof b === 'string'
    ? a.localeCompare(b)
    : Number(a) - Number(b)
  return desc ? -cmp : cmp
}

const SORT_VALUE: Record<SortKey, (r: IndexedRow) => string | number | null> = {
  date: (r) => r.e.gameDate,
  age: (r) => (r.e.data.age > 0 ? r.e.data.age : null),
  ca: (r) => r.e.data.ca,
  pa: (r) => r.e.data.pa,
  rating: (r) => (r.rating > 0 ? r.rating : null),
  avgRating: (r) => r.e.data.avgRating,
  minutes: (r) => r.e.data.minutes,
  value: (r) => r.e.data.value,
  wage: (r) => r.e.data.wage,
  club: (r) => r.e.data.club || null,
}

const SERIES_KEY = 'history.series'
const DEFAULT_SERIES: SeriesKey[] = ['ca', 'pa', 'rating']

function loadSeries(): Set<SeriesKey> {
  try {
    const raw = JSON.parse(localStorage.getItem(SERIES_KEY) ?? 'null') as unknown
    if (Array.isArray(raw)) return new Set(raw.filter((k): k is SeriesKey => ['ca', 'pa', 'rating', 'value'].includes(k)))
  } catch { /* ignoré */ }
  return new Set(DEFAULT_SERIES)
}

function saveSeries(s: Set<SeriesKey>) {
  try { localStorage.setItem(SERIES_KEY, JSON.stringify([...s])) } catch { /* ignoré */ }
}

const SERIES: { key: SeriesKey; stroke: string; fill: string; dash?: string; get: (r: Row) => number | null }[] = [
  { key: 'pa', stroke: 'stroke-sky-400/80', fill: 'fill-sky-400', dash: '4 3', get: (r) => r.e.data.pa },
  { key: 'ca', stroke: 'stroke-emerald-400', fill: 'fill-emerald-400', get: (r) => r.e.data.ca },
  { key: 'rating', stroke: 'stroke-amber-300', fill: 'fill-amber-300', get: (r) => (r.rating > 0 ? r.rating * 2 : null) },
  { key: 'value', stroke: 'stroke-fuchsia-400/80', fill: 'fill-fuchsia-400', dash: '1 3', get: (r) => r.e.data.value },
]

const PAD = { left: 30, right: 10, top: 10, bottom: 20 }

/**
 * Courbes CA / PA (1-200), meilleure note (0-100, ramenée sur 200) et valeur (axe de droite) au fil des instantanés,
 * dates à l'échelle du temps. Survol : repère vertical et détail de l'instantané le plus proche (partagé avec le tableau).
 */
function ProgressChart({ rows, hover, onHover, compact }: {
  rows: Row[]
  hover: number | null
  onHover: (i: number | null) => void
  compact: boolean
}) {
  const { t, money, date } = useI18n()
  const [ref, width] = useElementWidth()
  const [shown, setShown] = useState(loadSeries)
  const toggle = (key: SeriesKey) => setShown((prev) => {
    const next = new Set(prev)
    if (next.has(key)) next.delete(key)
    else next.add(key)
    saveSeries(next)
    return next
  })

  const height = compact ? 150 : 190
  const days = rows.map((r) => dayIndex(r.e.gameDate))
  const valueOn = shown.has('value') && rows.some((r) => (r.e.data.value ?? 0) > 0)
  const pad = { ...PAD, right: valueOn ? 46 : PAD.right }
  const plotW = Math.max(10, width - pad.left - pad.right)
  const plotH = height - pad.top - pad.bottom
  const first = days[0]
  const span = days[days.length - 1] - first
  const x = (i: number) => pad.left + (span > 0 ? ((days[i] - first) / span) * plotW : plotW / 2)

  const left = SERIES.filter((s) => s.key !== 'value' && shown.has(s.key))
  const leftValues = rows.flatMap((r) => left.map((s) => s.get(r))).filter((v): v is number => v !== null && v > 0)
  const leftAxis = niceTicks(leftValues.length ? Math.max(0, Math.min(...leftValues) - 5) : 0, leftValues.length ? Math.min(200, Math.max(...leftValues) + 5) : 200, 4)
  const values = rows.map((r) => r.e.data.value).filter((v): v is number => v !== null && v > 0)
  const rightAxis = niceTicks(0, values.length ? Math.max(...values) : 1, 4)
  const yOf = (axis: { lo: number; hi: number }) => (v: number) => pad.top + (1 - (v - axis.lo) / Math.max(1e-9, axis.hi - axis.lo)) * plotH
  const yLeft = yOf(leftAxis)
  const yRight = yOf(rightAxis)
  const active = SERIES.filter((s) => shown.has(s.key) && (s.key !== 'value' || valueOn))
  const yFor = (s: (typeof SERIES)[number]) => (s.key === 'value' ? yRight : yLeft)

  const path = (s: (typeof SERIES)[number]) => rows.map((r, i) => [i, s.get(r)] as const).filter(([, v]) => v !== null && v > 0)
    .map(([i, v], k) => `${k ? 'L' : 'M'}${x(i).toFixed(1)},${yFor(s)(v!).toFixed(1)}`).join(' ')

  const move = (ev: ReactPointerEvent<SVGRectElement>) => {
    const box = ev.currentTarget.getBoundingClientRect()
    const px = ev.clientX - box.left + pad.left
    onHover(nearestIndex(rows.map((_, i) => x(i)), px))
  }

  const h = hover !== null && hover < rows.length ? hover : null
  const hr = h !== null ? rows[h] : null
  const prev = h !== null && h > 0 ? rows[h - 1] : null
  const tipLeft = h !== null && x(h) > width / 2

  return (
    <div>
      <div ref={ref} className="relative w-full select-none" style={{ height }}>
        {width > 0 && (
          <svg width={width} height={height} className="block" role="img" aria-label={t.history.chart}>
            {leftAxis.ticks.map((v) => (
              <g key={`l${v}`}>
                <line x1={pad.left} x2={width - pad.right} y1={yLeft(v)} y2={yLeft(v)} className="stroke-border" strokeWidth={0.6} />
                <text x={pad.left - 5} y={yLeft(v) + 3} textAnchor="end" className="fill-muted-foreground text-[10px] tabular-nums">{v}</text>
              </g>
            ))}
            {valueOn && rightAxis.ticks.map((v) => (
              <text key={`r${v}`} x={width - pad.right + 5} y={yRight(v) + 3} className="fill-fuchsia-300/70 text-[10px] tabular-nums">{money(v)}</text>
            ))}
            {rows.map((r, i) => (
              <line key={r.e.gameDate} x1={x(i)} x2={x(i)} y1={height - pad.bottom} y2={height - pad.bottom + 3} className="stroke-muted-foreground/60" />
            ))}
            {rows.length > 1 && [0, rows.length - 1].map((i) => (
              <text key={i} x={x(i)} y={height - 5} textAnchor={i ? 'end' : 'start'} className="fill-muted-foreground text-[10px]">{date(rows[i].e.gameDate)}</text>
            ))}
            {h !== null && <line x1={x(h)} x2={x(h)} y1={pad.top} y2={height - pad.bottom} className="stroke-slate-400/60" strokeDasharray="3 3" />}
            {active.map((s) => (
              <path key={s.key} d={path(s)} fill="none" strokeWidth={1.8} strokeDasharray={s.dash} className={s.stroke} strokeLinejoin="round" strokeLinecap="round" />
            ))}
            {active.map((s) => rows.map((r, i) => {
              const v = s.get(r)
              if (v === null || v <= 0) return null
              const on = i === h
              return <circle key={`${s.key}${i}`} cx={x(i)} cy={yFor(s)(v)} r={on ? 4 : 2.4}
                className={cn(on ? s.fill : 'fill-background', s.stroke)} strokeWidth={1.4} />
            }))}
            <rect x={pad.left} y={0} width={plotW} height={height} fill="transparent" className="cursor-crosshair"
              onPointerMove={move} onPointerDown={move} onPointerLeave={() => onHover(null)} />
          </svg>
        )}
        {hr && h !== null && (
          <div className={cn('pointer-events-none absolute top-1 z-10 w-48 rounded-md border border-border bg-popover/95 px-2.5 py-2 text-[11px] shadow-lg shadow-black/40',
            tipLeft ? '-translate-x-[calc(100%+10px)]' : 'translate-x-[10px]')}
            style={{ left: x(h) }}>
            <div className="mb-1 flex items-baseline justify-between gap-2">
              <span className="font-semibold text-slate-100">{date(hr.e.gameDate)}</span>
              {hr.e.data.age > 0 && <span className="text-muted-foreground">{t.player.ageValue(hr.e.data.age)}</span>}
            </div>
            {hr.e.data.club && <div className="mb-1 truncate text-muted-foreground">{hr.e.data.club}</div>}
            <TipRow swatch="bg-emerald-400" label={t.squad.col.ca}>
              <Ability value={hr.e.data.ca} kind="ca" />
              <Delta value={prev && hr.e.data.ca !== null && prev.e.data.ca !== null ? hr.e.data.ca - prev.e.data.ca : null} className="w-8 text-right" />
            </TipRow>
            <TipRow swatch="bg-sky-400" label={t.squad.col.pa}>
              <Ability value={hr.e.data.pa} kind="pa" />
              <Delta value={prev && hr.e.data.pa !== null && prev.e.data.pa !== null ? hr.e.data.pa - prev.e.data.pa : null} className="w-8 text-right" />
            </TipRow>
            <TipRow swatch="bg-amber-300" label={t.history.bestRating}>
              <span className="tabular-nums text-slate-100">{hr.rating ? hr.rating.toFixed(1) : '–'}</span>
              <Delta value={prev ? hr.rating - prev.rating : null} digits={1} className="w-8 text-right" />
            </TipRow>
            <TipRow swatch="bg-fuchsia-400" label={t.player.value}>
              <span className="tabular-nums text-slate-100">{money(hr.e.data.value)}</span>
              <span className="w-8" />
            </TipRow>
            <TipRow label={t.rating.avg}>
              <AvgRating value={hr.e.data.avgRating} matches={hr.e.data.ratedMatches} />
              <span className="w-8" />
            </TipRow>
          </div>
        )}
      </div>
      <div className="mt-1.5 flex flex-wrap gap-1.5 text-[11px]">
        {SERIES.map((s) => {
          const on = shown.has(s.key)
          return (
            <button key={s.key} type="button" onClick={() => toggle(s.key)} aria-pressed={on} title={t.history.toggleSeries}
              className={cn('inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 transition-colors',
                on ? 'border-border bg-secondary/60 text-slate-200 hover:bg-secondary' : 'border-dashed border-border/70 text-slate-500 hover:text-slate-300')}>
              <svg width="14" height="4" aria-hidden className={on ? '' : 'opacity-40'}>
                <line x1="0" x2="14" y1="2" y2="2" strokeWidth="2" strokeDasharray={s.dash} className={s.stroke} />
              </svg>
              {s.key === 'rating' ? t.history.ratingX2 : s.key === 'value' ? t.player.value : s.key === 'ca' ? t.squad.col.ca : t.squad.col.pa}
            </button>
          )
        })}
      </div>
    </div>
  )
}

function TipRow({ swatch, label, children }: { swatch?: string; label: string; children: ReactNode }) {
  return (
    <div className="flex items-center gap-1.5 py-px">
      <span className={cn('size-1.5 shrink-0 rounded-full', swatch ?? 'bg-transparent')} />
      <span className="flex-1 text-muted-foreground">{label}</span>
      {children}
    </div>
  )
}

/** Historique d'un joueur : courbes, instantanés et attributs qui ont changé depuis le premier. */
export function HistoryPanel({ history, roles, compact = false }: { history: HistoryEntry[]; roles: RoleDefinition[]; compact?: boolean }) {
  const { t, money, date, lang } = useI18n()
  const rows = useMemo(() => history.map((e) => ({ e, rating: snapshotRating(e.data, roles) })), [history, roles])
  const indexed = useMemo(() => rows.map((row, origIdx) => ({ ...row, origIdx })), [rows])
  const progress = useMemo(() => progressOf(history, roles), [history, roles])
  const [hover, setHover] = useState<number | null>(null)
  const [sort, setSort] = useState<SortKey>('date')
  const [desc, setDesc] = useState(true)
  const colWidths = useColumnWidths(WIDTHS_KEY)
  // en mode compact, les colonnes wage et club ne sont pas affichées
  const renderedColumns = compact ? COLUMNS.filter((c) => c !== 'wage' && c !== 'club') : COLUMNS
  const fixedTable = colWidths.tableProps(renderedColumns)
  const { toggle, isHidden, hiddenList } = useHiddenColumns(HIDDEN_KEY, renderedColumns)

  // En mode compact, seules les 4 dernières dates chronologiques sont affichées (le graphique garde tout l'historique).
  const shown = useMemo(() => {
    const base = compact ? indexed.slice(Math.max(0, indexed.length - 4)) : indexed
    const get = SORT_VALUE[sort]
    return [...base].sort((a, b) => compareNullable(get(a), get(b), desc) || b.origIdx - a.origIdx)
  }, [indexed, compact, sort, desc])

  const sortBy = (key: SortKey) => {
    if (sort === key) setDesc((d) => !d)
    else {
      setSort(key)
      setDesc(key !== 'club')
    }
  }

  const labelOf = (id: string): string => ({
    date: t.history.date, age: t.squad.col.age, ca: t.squad.col.ca, pa: t.squad.col.pa, rating: t.history.bestRating,
    avgRating: t.rating.avg, minutes: t.squad.col.minutes, value: t.player.value, wage: t.player.wage, club: t.squad.col.club,
  })[id as SortKey]
  const hiddenColumns = hiddenList(labelOf)
  const shownCount = renderedColumns.filter((c) => !isHidden(c)).length
  const th = (key: SortKey, label: string, right = true, className?: string) => {
    const active = sort === key
    return (
      <ReorderableTh columnId={key} colWidths={colWidths} resizeOnly
        onHide={shownCount > 1 ? () => toggle(key, false) : undefined}
        hiddenColumns={hiddenColumns}
        onShow={(id) => toggle(id, true)}
        onClick={() => sortBy(key)} aria-sort={active ? (desc ? 'descending' : 'ascending') : 'none'}
        className={cn('cursor-pointer py-1 select-none hover:text-[#DEE4EA]', right ? 'pr-2 text-right' : 'pr-2', active && 'text-[#85B8FF]', className, isHidden(key) && 'hidden')}>
        <span className={cn('inline-flex items-center gap-1 font-normal', right && 'flex-row-reverse')}>
          {label}
          {active && (desc
            ? <ArrowDownIcon className="size-3 shrink-0 text-[#579DFF]" />
            : <ArrowUpIcon className="size-3 shrink-0 text-[#579DFF]" />)}
        </span>
      </ReorderableTh>
    )
  }
  const cellWidth = (id: SortKey) => cn(colWidths.widthOf(id) && 'overflow-hidden text-ellipsis', isHidden(id) && 'hidden')

  if (!history.length) return <p className="text-sm text-muted-foreground">{t.history.empty}</p>
  return (
    <div className="space-y-4">
      <SeasonHistory history={history} compact={compact} />
      {history.length > 1 && <ProgressChart rows={rows} hover={hover} onHover={setHover} compact={compact} />}
      {progress && (
        <div>
          <SectionTitle>{t.history.since(date(progress.first.gameDate))}</SectionTitle>
          <div className="flex flex-wrap gap-x-5 gap-y-1 text-[13px]">
            <span>{t.squad.col.ca} <Delta value={progress.ca} /></span>
            <span>{t.history.bestRating} <Delta value={progress.rating} digits={1} /></span>
            <span>{t.history.attributes} <Delta value={progress.attributes} /></span>
          </div>
          {progress.changes.length > 0 && (
            <div className="mt-2 flex flex-wrap gap-1">
              {progress.changes.map((c) => (
                <span key={c.attr} className={cn('rounded px-1.5 py-0.5 text-[11px] tabular-nums ring-1',
                  c.to > c.from ? 'bg-emerald-500/10 text-emerald-200 ring-emerald-500/30' : 'bg-rose-500/10 text-rose-200 ring-rose-500/30')}>
                  {t.attributes[c.attr]} {c.from}→{c.to}
                </span>
              ))}
            </div>
          )}
        </div>
      )}
      <div className="overflow-x-auto">
        <table {...fixedTable} className={cn('w-full text-xs', fixedTable.className)} onPointerLeave={() => setHover(null)}>
          <thead className="text-left text-[11px] text-muted-foreground">
            <tr>
              {th('date', t.history.date, false, 'pl-1')}
              {th('age', t.squad.col.age)}
              {th('ca', t.squad.col.ca)}
              {th('pa', t.squad.col.pa)}
              {th('rating', t.history.bestRating)}
              {th('avgRating', t.rating.avg)}
              {th('minutes', t.squad.col.minutes)}
              {th('value', t.player.value)}
              {!compact && th('wage', t.player.wage)}
              {!compact && th('club', t.squad.col.club, false, 'pr-0')}
            </tr>
          </thead>
          <tbody>
            {shown.map(({ e, rating, origIdx }) => {
              const prev = origIdx > 0 ? rows[origIdx - 1] : null
              return (
                <tr key={e.gameDate} onPointerEnter={() => setHover(origIdx)}
                  className={cn('border-t border-border/50 transition-colors', hover === origIdx && 'bg-secondary/60')}>
                  <td className={cn('py-1 pr-2 pl-1 text-slate-300', cellWidth('date'))}>{date(e.gameDate)}</td>
                  <td className={cn('py-1 pr-2 text-right tabular-nums', cellWidth('age'))}>{e.data.age || '–'}</td>
                  <td className={cn('py-1 pr-2 text-right', cellWidth('ca'))}><Ability value={e.data.ca} kind="ca" className="text-[11px]" /></td>
                  <td className={cn('py-1 pr-2 text-right', cellWidth('pa'))}><Ability value={e.data.pa} kind="pa" className="text-[11px]" /></td>
                  <td className={cn('py-1 pr-2 text-right tabular-nums', cellWidth('rating'))}>
                    {rating ? rating.toFixed(0) : '–'}
                    {prev && <Delta value={rating - prev.rating} digits={1} className="ml-1 text-[10px]" />}
                  </td>
                  <td className={cn('py-1 pr-2 text-right', cellWidth('avgRating'))}><AvgRating value={e.data.avgRating} matches={e.data.ratedMatches} className="text-[11px]" /></td>
                  <td className={cn('py-1 pr-2 text-right tabular-nums', cellWidth('minutes'))}>{e.data.minutes ? e.data.minutes.toLocaleString(lang) : '–'}</td>
                  <td className={cn('py-1 pr-2 text-right tabular-nums', cellWidth('value'))}>{money(e.data.value)}</td>
                  {!compact && <td className={cn('py-1 pr-2 text-right tabular-nums', cellWidth('wage'))}>{money(e.data.wage)}</td>}
                  {!compact && <td className={cn('max-w-40 truncate py-1 text-slate-400', cellWidth('club'))}>{e.data.club || '–'}</td>}
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      <p className="text-[11px] text-muted-foreground">{t.history.hint}</p>
    </div>
  )
}
