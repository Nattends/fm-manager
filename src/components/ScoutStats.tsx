import { ChevronDownIcon } from 'lucide-react'
import { useMemo, useState } from 'react'
import { cn } from '@/lib/utils'
import { SectionTitle } from '@/components/layout'
import { ScoutNightingale } from '@/components/ScoutNightingale'
import { percentileColor } from '@/components/styles'
import { binOf, histogram, quantile } from '@/domain/chart'
import type { OutputGroup } from '@/domain/moneyball'
import type { ScoutDb, ScoutPlayer } from '@/domain/scouting'
import { formatStat, seasonStat, STAT_DEFS, type SeasonStat } from '@/domain/seasonStats'
import { PERCENTILE_MIN_MINUTES, sampleSize, statComparisonGroup, statGroupOf, statPercentile, statSample } from '@/domain/statPercentiles'
import { useElementWidth } from '@/lib/useElementWidth'
import { useI18n } from '@/i18n'

const TOTALS: SeasonStat[] = ['apps', 'minutes', 'goals', 'assists', 'pom']
const GK_TOTALS: SeasonStat[] = ['apps', 'minutes', 'saves', 'conceded', 'shotsFaced']
const GROUPS: { id: 'goalkeeping' | 'attack' | 'creation' | 'defence' | 'discipline'; stats: SeasonStat[] }[] = [
  { id: 'goalkeeping', stats: ['saves90', 'shotsFaced90', 'savePct', 'conceded90'] },
  { id: 'attack', stats: ['goals90', 'xg90', 'xgDiff', 'shots90', 'shotsOnTarget90', 'shotAccuracy', 'conversion', 'xgPerShot'] },
  { id: 'creation', stats: ['assists90', 'xa90', 'passes90', 'passPct', 'dribbles90', 'crosses90', 'crossPct'] },
  { id: 'defence', stats: ['tacklesWon90', 'tackleWinPct', 'aerialsWon90', 'aerialWinPct'] },
  { id: 'discipline', stats: ['fouls90', 'fouled90', 'offsides90'] },
]

const BINS = 28
const DIST_H = 64

/** Répartition d'une stat parmi les joueurs du même poste : histogramme, médiane et classe du joueur (survol = détail d'une classe). */
function StatDistribution({ sorted, value, stat, pct, group }: {
  sorted: Float64Array
  value: number
  stat: SeasonStat
  pct: number
  group: OutputGroup
}) {
  const { t, lang } = useI18n()
  const [ref, width] = useElementWidth()
  const [hover, setHover] = useState<number | null>(null)
  const hist = useMemo(() => histogram(sorted, BINS), [sorted])
  const median = quantile(sorted, 0.5)
  const max = Math.max(...hist.counts)
  const own = binOf(value, hist.lo, hist.width, BINS)
  const barW = width / BINS
  const xOf = (v: number) => Math.min(width, Math.max(0, ((v - hist.lo) / (hist.hi - hist.lo)) * width))
  const fmt = (v: number) => formatStat(stat, v, lang)
  const lowerBetter = STAT_DEFS[stat].lowerBetter
  return (
    <div className="mx-1.5 mt-1 mb-2 rounded-md border border-border/60 bg-secondary/20 px-2.5 pt-2 pb-1.5">
      <div ref={ref} className="relative w-full" style={{ height: DIST_H }} onPointerLeave={() => setHover(null)}>
        {width > 0 && (
          <svg width={width} height={DIST_H} className="block">
            {hist.counts.map((n, i) => {
              const h = max ? Math.max(n ? 2 : 0, (n / max) * (DIST_H - 14)) : 0
              // les meilleures classes à droite, sauf pour une stat où moins vaut mieux
              const better = lowerBetter ? i < own : i > own
              return (
                <g key={i} onPointerEnter={() => setHover(i)}>
                  <rect x={i * barW} y={0} width={barW} height={DIST_H - 12} fill="transparent" />
                  <rect x={i * barW + 0.5} y={DIST_H - 12 - h} width={Math.max(1, barW - 1)} height={h} rx={1}
                    className={cn(i === own ? 'fill-emerald-400' : hover === i ? 'fill-slate-300' : better ? 'fill-slate-600' : 'fill-slate-500/70')} />
                </g>
              )
            })}
            <line x1={xOf(median)} x2={xOf(median)} y1={0} y2={DIST_H - 12} className="stroke-amber-300/80" strokeDasharray="2 2" />
            <text x={0} y={DIST_H - 1} className="fill-muted-foreground text-[9px] tabular-nums">{fmt(hist.lo)}</text>
            <text x={width} y={DIST_H - 1} textAnchor="end" className="fill-muted-foreground text-[9px] tabular-nums">{fmt(hist.hi)}</text>
            <text x={xOf(median)} y={DIST_H - 1} textAnchor="middle" className="fill-amber-300/80 text-[9px] tabular-nums">{fmt(median)}</text>
          </svg>
        )}
      </div>
      <p className="mt-1 text-[11px] text-muted-foreground">
        {hover !== null
          ? <span className="text-slate-200">{t.scouting.distributionBin(fmt(hist.lo + hover * hist.width), fmt(hist.lo + (hover + 1) * hist.width), hist.counts[hover])}</span>
          : t.scouting.distribution(fmt(median), pct, sorted.length, t.scouting.groupName[group])}
      </p>
    </div>
  )
}

/** Stats de la saison d'un joueur de la base : totaux, puis chaque stat avec son percentile parmi les joueurs du même poste (clic = répartition). */
export function ScoutStats({ db, player: p }: { db: ScoutDb; player: ScoutPlayer }) {
  const { t, lang } = useI18n()
  const group = useMemo(() => statGroupOf(p), [p])
  const sample = useMemo(() => (group ? sampleSize(db, group) : 0), [db, group])
  const [open, setOpen] = useState<SeasonStat | null>(null)
  const s = p.stats
  const isGoalkeeper = group === 'gk'
  const detailed = !!s && (s.passes > 0 || s.shots > 0 || (isGoalkeeper && s.extended && (s.saves > 0 || s.conceded > 0)))
  const totals = isGoalkeeper ? GK_TOTALS : TOTALS
  const visibleGroups = GROUPS.filter((g) => g.id !== 'goalkeeping' || isGoalkeeper)

  return (
    <div>
      <SectionTitle>{t.scouting.stats}</SectionTitle>
      {!s?.minutes ? (
        <p className="text-[13px] text-muted-foreground">{t.scouting.statsNone}</p>
      ) : (
        <div className="space-y-3">
          <div className="grid grid-cols-5 gap-1.5">
            {totals.map((stat) => (
              <div key={stat} className="rounded-md bg-secondary/40 px-2 py-1.5 text-center" title={t.scouting.stat[stat].long}>
                <div className="text-[11px] text-muted-foreground">{t.scouting.stat[stat].short}</div>
                <div className="text-sm font-semibold tabular-nums text-slate-100">{formatStat(stat, seasonStat(p, stat), lang)}</div>
              </div>
            ))}
          </div>
          <ScoutNightingale db={db} player={p} group={group} />
          {!detailed && <p className="text-[13px] text-muted-foreground">{t.scouting.statsBasic}</p>}
          {detailed && !s.extended && <p className="text-[13px] text-muted-foreground">{t.scouting.statsOld}</p>}
          <div className="grid grid-cols-1 gap-x-6 gap-y-3 @[42rem]:grid-cols-2 @[66rem]:grid-cols-3">
            {visibleGroups.map((g) => {
              const rows = g.stats.map((stat) => ({ stat, v: seasonStat(p, stat) })).filter((r) => r.v !== null)
              if (!rows.length) return null
              return (
                <div key={g.id}>
                  <div className="mb-1 text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">{t.scouting.statsGroup[g.id]}</div>
                  <div className="space-y-0.5">
                    {rows.map(({ stat, v }) => {
                      const comparisonGroup = statComparisonGroup(p, stat, group)
                      const pct = statPercentile(db, p, stat, comparisonGroup)
                      const sorted = pct !== null ? statSample(db, stat, comparisonGroup) : null
                      const isOpen = open === stat && sorted !== null && comparisonGroup !== null
                      return (
                        <div key={stat} className="rounded odd:bg-secondary/30">
                          <button type="button" disabled={!sorted} onClick={() => setOpen(isOpen ? null : stat)}
                            title={`${t.scouting.stat[stat].long}${sorted ? `\n${t.scouting.statOpen}` : ''}`}
                            className={cn('grid w-full grid-cols-[1fr_4rem_6rem_0.75rem] items-center gap-2 rounded px-1.5 py-0.5 text-left text-[13px]',
                              sorted && 'cursor-pointer hover:bg-secondary/60', isOpen && 'bg-secondary/60')}>
                            <span className="truncate text-slate-300">
                              {t.scouting.stat[stat].label}
                              {STAT_DEFS[stat].kind === 'per90' && <span className="text-muted-foreground"> /90</span>}
                            </span>
                            <span className="text-right font-semibold tabular-nums text-slate-100">{formatStat(stat, v, lang)}</span>
                            {pct === null ? <span /> : (
                              <span className="flex items-center gap-1.5">
                                <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-secondary">
                                  <span className={cn('block h-full rounded-full', percentileColor(pct))} style={{ width: `${Math.max(pct, 3)}%` }} />
                                </span>
                                <span className="w-6 text-right text-[11px] tabular-nums text-muted-foreground">{pct}</span>
                              </span>
                            )}
                            {sorted ? <ChevronDownIcon className={cn('size-3 text-muted-foreground transition-transform', isOpen && 'rotate-180')} /> : <span />}
                          </button>
                          {isOpen && comparisonGroup && <StatDistribution sorted={sorted} value={v!} stat={stat} pct={pct!} group={comparisonGroup} />}
                        </div>
                      )
                    })}
                  </div>
                </div>
              )
            })}
          </div>
          {group && detailed && sample > 0 && (
            <p className="text-[11px] leading-relaxed text-muted-foreground">
              {t.scouting.percentileHint(t.scouting.groupName[group], sample, PERCENTILE_MIN_MINUTES)}
            </p>
          )}
        </div>
      )}
    </div>
  )
}
