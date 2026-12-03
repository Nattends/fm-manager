import { useMemo } from 'react'
import { cn } from '@/lib/utils'
import { SectionTitle } from '@/components/layout'
import { Ability, AvgRating } from '@/components/ui'
import { progressOf, snapshotRating, type HistoryEntry } from '@/domain/history'
import type { RoleDefinition } from '@/domain/types'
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

const CHART_W = 320
const CHART_H = 110
const PAD = { left: 26, right: 8, top: 8, bottom: 16 }

/** Courbes CA / PA (1-200) et meilleure note (0-100, ramenée sur 200) au fil des instantanés. */
function ProgressChart({ points }: { points: { date: string; ca: number | null; pa: number | null; rating: number }[] }) {
  const { t } = useI18n()
  const x = (i: number) => PAD.left + (points.length === 1 ? 0 : (i / (points.length - 1)) * (CHART_W - PAD.left - PAD.right))
  const values = points.flatMap((p) => [p.ca, p.pa, p.rating * 2]).filter((v): v is number => v !== null && v > 0)
  const lo = Math.max(0, Math.floor((Math.min(...values) - 10) / 20) * 20)
  const hi = Math.min(200, Math.ceil((Math.max(...values) + 10) / 20) * 20)
  const y = (v: number) => PAD.top + (1 - (v - lo) / Math.max(1, hi - lo)) * (CHART_H - PAD.top - PAD.bottom)
  const line = (get: (p: (typeof points)[number]) => number | null) =>
    points.map((p, i) => [i, get(p)] as const).filter(([, v]) => v !== null && v > 0)
      .map(([i, v], k) => `${k ? 'L' : 'M'}${x(i).toFixed(1)},${y(v!).toFixed(1)}`).join(' ')
  const series = [
    { key: 'pa', label: t.squad.col.pa, cls: 'stroke-sky-400/70', dash: '4 3', get: (p: (typeof points)[number]) => p.pa },
    { key: 'ca', label: t.squad.col.ca, cls: 'stroke-emerald-400', dash: undefined, get: (p: (typeof points)[number]) => p.ca },
    { key: 'rating', label: t.history.ratingX2, cls: 'stroke-amber-300', dash: undefined, get: (p: (typeof points)[number]) => p.rating * 2 },
  ]
  return (
    <div>
      <svg viewBox={`0 0 ${CHART_W} ${CHART_H}`} className="h-auto w-full max-w-xl" role="img" aria-label={t.history.chart}>
        {[lo, (lo + hi) / 2, hi].map((v) => (
          <g key={v}>
            <line x1={PAD.left} x2={CHART_W - PAD.right} y1={y(v)} y2={y(v)} className="stroke-border" strokeWidth={0.5} />
            <text x={PAD.left - 4} y={y(v) + 3} textAnchor="end" className="fill-muted-foreground text-[8px]">{v}</text>
          </g>
        ))}
        {series.map((s) => (
          <path key={s.key} d={line(s.get)} fill="none" strokeWidth={1.6} strokeDasharray={s.dash} className={s.cls} strokeLinejoin="round" />
        ))}
        {points.map((p, i) => series.map((s) => {
          const v = s.get(p)
          return v !== null && v > 0 ? <circle key={`${s.key}${i}`} cx={x(i)} cy={y(v)} r={2} className={cn('fill-background', s.cls)} strokeWidth={1.2} /> : null
        }))}
        {points.length > 1 && [0, points.length - 1].map((i) => (
          <text key={i} x={x(i)} y={CHART_H - 3} textAnchor={i ? 'end' : 'start'} className="fill-muted-foreground text-[8px]">{points[i].date}</text>
        ))}
      </svg>
      <div className="mt-1 flex flex-wrap gap-3 text-[11px] text-muted-foreground">
        {series.map((s) => (
          <span key={s.key} className="inline-flex items-center gap-1.5">
            <svg width="14" height="4" aria-hidden><line x1="0" x2="14" y1="2" y2="2" strokeWidth="2" strokeDasharray={s.dash} className={s.cls} /></svg>
            {s.label}
          </span>
        ))}
      </div>
    </div>
  )
}

/** Historique d'un joueur : courbes, instantanés et attributs qui ont changé depuis le premier. */
export function HistoryPanel({ history, roles, compact = false }: { history: HistoryEntry[]; roles: RoleDefinition[]; compact?: boolean }) {
  const { t, money, date } = useI18n()
  const rows = useMemo(() => history.map((e) => ({ e, rating: snapshotRating(e.data, roles) })), [history, roles])
  const progress = useMemo(() => progressOf(history, roles), [history, roles])
  if (!history.length) return <p className="text-sm text-muted-foreground">{t.history.empty}</p>
  const shown = compact ? rows.slice(-4) : rows
  return (
    <div className="space-y-4">
      {history.length > 1 && (
        <ProgressChart points={rows.map(({ e, rating }) => ({ date: e.gameDate, ca: e.data.ca, pa: e.data.pa, rating }))} />
      )}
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
        <table className="w-full text-xs">
          <thead className="text-left text-[11px] text-muted-foreground">
            <tr>
              <th className="py-1 pr-2 font-normal">{t.history.date}</th>
              <th className="py-1 pr-2 text-right font-normal">{t.squad.col.age}</th>
              <th className="py-1 pr-2 text-right font-normal">{t.squad.col.ca}</th>
              <th className="py-1 pr-2 text-right font-normal">{t.squad.col.pa}</th>
              <th className="py-1 pr-2 text-right font-normal">{t.history.bestRating}</th>
              <th className="py-1 pr-2 text-right font-normal">{t.rating.avg}</th>
              <th className="py-1 pr-2 text-right font-normal">{t.player.value}</th>
              {!compact && <th className="py-1 pr-2 text-right font-normal">{t.player.wage}</th>}
              {!compact && <th className="py-1 font-normal">{t.squad.col.club}</th>}
            </tr>
          </thead>
          <tbody>
            {shown.map(({ e, rating }, i) => {
              const prev = i > 0 ? shown[i - 1] : null
              return (
                <tr key={e.gameDate} className="border-t border-border/50">
                  <td className="py-1 pr-2 text-slate-300">{date(e.gameDate)}</td>
                  <td className="py-1 pr-2 text-right tabular-nums">{e.data.age || '–'}</td>
                  <td className="py-1 pr-2 text-right"><Ability value={e.data.ca} kind="ca" className="text-[11px]" /></td>
                  <td className="py-1 pr-2 text-right"><Ability value={e.data.pa} kind="pa" className="text-[11px]" /></td>
                  <td className="py-1 pr-2 text-right tabular-nums">
                    {rating ? rating.toFixed(0) : '–'}
                    {prev && <Delta value={rating - prev.rating} digits={1} className="ml-1 text-[10px]" />}
                  </td>
                  <td className="py-1 pr-2 text-right"><AvgRating value={e.data.avgRating} matches={e.data.ratedMatches} className="text-[11px]" /></td>
                  <td className="py-1 pr-2 text-right tabular-nums">{money(e.data.value)}</td>
                  {!compact && <td className="py-1 pr-2 text-right tabular-nums">{money(e.data.wage)}</td>}
                  {!compact && <td className="max-w-40 truncate py-1 text-slate-400">{e.data.club || '–'}</td>}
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
