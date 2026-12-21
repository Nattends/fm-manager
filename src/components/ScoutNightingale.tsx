import { Loader2Icon } from 'lucide-react'
import { useId, useMemo, useState, type ReactNode } from 'react'
import { SectionTitle } from '@/components/layout'
import { percentileFill } from '@/components/styles'
import { cn } from '@/lib/utils'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { clubLeague, leagueLabel, leagueLevels } from '@/domain/leagues'
import { clubLevels, type OutputGroup } from '@/domain/moneyball'
import { nightingaleAxes, nightingaleWedge, polarPoint } from '@/domain/nightingale'
import type { ScoutDb, ScoutPlayer } from '@/domain/scouting'
import { formatStat } from '@/domain/seasonStats'
import {
  comparisonLeagues, PERCENTILE_MIN_MINUTES, PERCENTILE_MIN_SAMPLE, type StatComparisonScope,
} from '@/domain/statPercentiles'
import { useI18n } from '@/i18n'
import { useBestScoresReady } from '@/lib/fastRating'
import { clubScores } from '@/lib/moneyballCache'
import { useMoneyballSettings } from '@/lib/scoringParams'
import { useElementWidth } from '@/lib/useElementWidth'
import { useStore } from '@/store'

const HEIGHT = 300
const GAP = 1.5

/** Profil de complétion : secteurs égaux dont le rayon est le percentile dans le périmètre choisi. */
export function ScoutNightingale({ db, player: p, group }: { db: ScoutDb; player: ScoutPlayer; group: OutputGroup | null }) {
  const { t, lang } = useI18n()
  const { roles } = useStore()
  const params = useMoneyballSettings()
  const [scope, setScope] = useState<StatComparisonScope>('league')
  const id = useId()
  const [ref, width] = useElementWidth()
  const ownLeague = clubLeague(db, p.club)
  const bestRoles = useMemo(() => roles.filter((r) => r.phase !== 'oop'), [roles])
  const ready = useBestScoresReady(scope === 'nearby' ? db : null, bestRoles)
  const levels = useMemo(() => {
    if (scope !== 'nearby' || !ready) return null
    const scores = clubScores(db, bestRoles).scores
    return leagueLevels(db, clubLevels(db, scores, params.clubTop, params.clubMinPlayers))
  }, [db, scope, ready, bestRoles, params.clubTop, params.clubMinPlayers])
  const leagues = useMemo(
    () => (group ? comparisonLeagues(db, p, scope, levels) : null),
    [db, p, group, scope, levels],
  )
  const axes = useMemo(() => nightingaleAxes(db, p, group, leagues), [db, p, group, leagues])
  const scopeLabel = scope === 'all'
    ? t.scouting.scopeAll
    : scope === 'league'
      ? leagueLabel(db.leagues[ownLeague]) || t.scouting.scopeLeague
      : t.scouting.scopeNearbyCount(leagues?.size ?? 0)
  const needsRefresh = group !== 'gk' && !!p.stats && p.stats.npXg === undefined

  const chart = (): ReactNode => {
    const cx = width / 2
    const cy = HEIGHT / 2
    const radius = Math.max(58, Math.min(108, width / 2 - 72))
    const sector = 360 / axes.length
    return (
      <div className="overflow-x-auto">
        <div ref={ref} className="mx-auto w-full min-w-[19rem] max-w-[30rem]" style={{ height: HEIGHT }}>
          {width > 0 && (
            <svg width={width} height={HEIGHT} className="block" role="img" aria-label={t.scouting.nightingaleTitle}>
              {axes.map((axis, i) => {
                const from = i * sector + GAP
                const to = (i + 1) * sector - GAP
                const middle = (from + to) / 2
                const outer = polarPoint(cx, cy, radius, middle)
                const label = polarPoint(cx, cy, radius + 18, middle)
                const anchor = label.x > cx + 1 ? 'start' : label.x < cx - 1 ? 'end' : 'middle'
                const value = formatStat(axis.stat, axis.value, lang)
                const percentile = t.scouting.nightingalePercentile(axis.percentile)
                const r = axis.percentile === null ? 0 : Math.round(radius * axis.percentile) / 100
                return (
                  <g key={axis.stat}>
                    <title>{t.scouting.nightingaleAxis(t.scouting.nightingaleLabel[axis.stat], value, percentile, axis.sample)}</title>
                    {axis.percentile === null && (
                      <line x1={cx} y1={cy} x2={outer.x} y2={outer.y} className="stroke-muted-foreground" strokeWidth={0.8} strokeDasharray="3 3" />
                    )}
                    <path d={nightingaleWedge(cx, cy, r, from, to)} fill={axis.percentile === null ? '#38414A' : percentileFill(axis.percentile)}
                      fillOpacity={axis.percentile === null ? 0.25 : 0.78} className="stroke-background" strokeWidth={0.7} />
                    <text x={label.x} y={label.y} textAnchor={anchor}
                      className={axis.percentile === null ? 'fill-muted-foreground text-[10px] font-medium' : 'fill-slate-300 text-[10px] font-medium'}>
                      {t.scouting.nightingaleLabel[axis.stat]}
                    </text>
                  </g>
                )
              })}
              {([0.2, 0.4, 0.6, 0.8, 1] as const).map((f) => (
                <g key={f} pointerEvents="none">
                  <circle cx={cx} cy={cy} r={radius * f} fill="none"
                    className={f === 1 ? 'stroke-border' : 'stroke-border-hover'} strokeOpacity={f === 1 ? 0.9 : 0.65}
                    strokeWidth={f === 1 ? 1 : 0.6} strokeDasharray={f === 1 ? undefined : '2 3'} />
                  {f < 1 && (
                    <text x={cx + 3} y={cy - radius * f + 9} className="fill-muted-foreground text-[8px] tabular-nums">
                      {t.scouting.nightingalePercentile(f * 100)}
                    </text>
                  )}
                </g>
              ))}
            </svg>
          )}
        </div>
      </div>
    )
  }

  const values = (): ReactNode => (
    <div className="min-w-0">
      <SectionTitle className="mb-1.5">{t.scouting.nightingaleValues}</SectionTitle>
      <div className="grid grid-cols-2 gap-x-3 gap-y-1.5 @[48rem]:grid-cols-1">
        {axes.map((axis) => {
          const value = formatStat(axis.stat, axis.value, lang)
          const percentile = t.scouting.nightingalePercentile(axis.percentile)
          const label = t.scouting.nightingaleLabel[axis.stat]
          const color = axis.percentile === null ? '#38414A' : percentileFill(axis.percentile)
          return (
            <div key={axis.stat} className="flex min-w-0 items-center gap-1.5 text-xs"
              title={t.scouting.nightingaleAxis(label, value, percentile, axis.sample)}>
              <span className="size-2 shrink-0 rounded-full" style={{ backgroundColor: color }} />
              <span className={cn('min-w-0 flex-1 truncate', axis.percentile === null ? 'text-muted-foreground' : 'text-slate-300')}>{label}</span>
              <span className="shrink-0 text-right tabular-nums">
                <span className={axis.percentile === null ? 'text-muted-foreground' : 'text-slate-100'}>{value}</span>
                <span className="ml-1.5 text-[10px] text-muted-foreground">{percentile}</span>
              </span>
            </div>
          )
        })}
      </div>
    </div>
  )

  const content = (): ReactNode => {
    if (!group) return <p className="text-sm text-muted-foreground">{t.scouting.comparisonNoGroup}</p>
    if (scope === 'nearby' && !ready) {
      return <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2Icon className="size-4 animate-spin" />{t.common.loading}</p>
    }
    if (scope === 'league' && ownLeague < 0) return <p className="text-sm text-muted-foreground">{t.scouting.comparisonNoLeague}</p>
    if (scope === 'nearby' && leagues?.size === 0) return <p className="text-sm text-muted-foreground">{t.scouting.comparisonNoNearby}</p>
    if (axes.every((a) => a.value === null)) return <p className="text-sm text-muted-foreground">{t.scouting.comparisonNoStats}</p>
    return (
      <>
        <div className="grid items-center gap-4 @[48rem]:grid-cols-[minmax(0,1fr)_13rem]">
          {chart()}
          {values()}
        </div>
        <p className="text-[11px] leading-relaxed text-muted-foreground">
          {t.scouting.nightingaleHint(t.scouting.groupName[group], PERCENTILE_MIN_MINUTES, PERCENTILE_MIN_SAMPLE, scopeLabel)}
        </p>
        {needsRefresh && <p className="text-[11px] leading-relaxed text-muted-foreground">{t.scouting.nightingaleRefresh}</p>}
      </>
    )
  }

  return (
    <section className="@container space-y-3 rounded-lg border border-border bg-card p-3.5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <SectionTitle className="mb-0">{t.scouting.nightingaleTitle}</SectionTitle>
        <div>
          <Label htmlFor={`${id}-scope`} className="text-[11px] text-muted-foreground">{t.scouting.comparisonScope}</Label>
          <Select value={scope} onValueChange={(v) => setScope(v as StatComparisonScope)}>
            <SelectTrigger id={`${id}-scope`} size="sm" className="w-52"><SelectValue /></SelectTrigger>
            <SelectContent position="popper">
              <SelectItem value="league" className="text-xs">{t.scouting.scopeLeague}</SelectItem>
              <SelectItem value="nearby" className="text-xs">{t.scouting.scopeNearby}</SelectItem>
              <SelectItem value="all" className="text-xs">{t.scouting.scopeAll}</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </div>
      {content()}
    </section>
  )
}
