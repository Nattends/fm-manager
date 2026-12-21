import { useMemo } from 'react'
import { cn } from '@/lib/utils'
import { SectionTitle } from '@/components/layout'
import { AvgRating } from '@/components/ui'
import { careerSeasons } from '@/domain/career'
import type { HistoryEntry } from '@/domain/history'
import { useI18n } from '@/i18n'

/**
 * Carrière saison par saison : club(s) et stats cumulées de chaque saison (1er juillet → 30 juin), de la plus récente
 * à la plus ancienne. Les chiffres sont lus sur le dernier instantané de la saison qui les connaît (survol : date exacte).
 */
export function SeasonHistory({ history, compact = false }: { history: HistoryEntry[]; compact?: boolean }) {
  const { t, date, lang } = useI18n()
  const seasons = useMemo(() => careerSeasons(history), [history])
  if (!seasons.length) return null
  const num = (v: number | null | undefined) => (v === null || v === undefined ? '–' : v.toLocaleString(lang))
  const dec = (v: number | null | undefined) => (v === null || v === undefined ? '–' : v.toFixed(1))
  const th = (label: string, title: string | undefined, right = true) => (
    <th className={cn('py-1 pr-2 font-normal', right ? 'text-right' : 'text-left')} title={title}>{label}</th>
  )
  return (
    <div>
      <SectionTitle>{t.history.seasons}</SectionTitle>
      <div className="overflow-x-auto">
        <table className="w-full text-xs">
          <thead className="text-left text-[11px] text-muted-foreground">
            <tr>
              {th(t.history.season, undefined, false)}
              {th(t.history.clubs, undefined, false)}
              {th(t.scouting.stat.apps.short, t.scouting.stat.apps.long)}
              {th(t.scouting.stat.minutes.short, t.scouting.stat.minutes.long)}
              {th(t.scouting.stat.goals.short, t.scouting.stat.goals.long)}
              {th(t.scouting.stat.assists.short, t.scouting.stat.assists.long)}
              {th(t.rating.avg, undefined)}
              {!compact && th('xG', t.history.xgTotal)}
              {!compact && th('xA', t.history.xaTotal)}
            </tr>
          </thead>
          <tbody>
            {seasons.map((s, i) => {
              const st = s.stats
              // ligues sans suivi : passes et tirs à 0, des xG / xA affichés seraient des zéros trompeurs
              const detailed = st !== null && (st.passes > 0 || st.shots > 0)
              const apps = st ? st.starts + st.subs : null
              const minutes = st?.minutes ?? s.ref.data.minutes
              const goals = st?.goals ?? s.ref.data.goals
              const assists = st?.assists ?? s.ref.data.assists
              return (
                <tr key={s.start} className="border-t border-border/50"
                  title={s.ref.gameDate !== s.last.gameDate ? t.history.asOf(date(s.ref.gameDate)) : undefined}>
                  <td className="py-1 pr-2 pl-1 whitespace-nowrap text-slate-300">
                    {s.label}
                    {i === 0 && <span className="ml-1.5 inline-block size-1.5 rounded-full bg-emerald-400 align-middle" title={t.history.inProgress} />}
                  </td>
                  <td className="max-w-44 truncate py-1 pr-2 text-slate-400" title={s.clubs.join(' → ')}>{s.clubs.join(' → ') || '–'}</td>
                  <td className="py-1 pr-2 text-right tabular-nums">{num(apps)}</td>
                  <td className="py-1 pr-2 text-right tabular-nums">{num(minutes)}</td>
                  <td className="py-1 pr-2 text-right tabular-nums">{num(goals)}</td>
                  <td className="py-1 pr-2 text-right tabular-nums">{num(assists)}</td>
                  <td className="py-1 pr-2 text-right"><AvgRating value={s.ref.data.avgRating} matches={s.ref.data.ratedMatches} className="text-[11px]" /></td>
                  {!compact && <td className="py-1 pr-2 text-right tabular-nums">{detailed ? dec(st?.xg) : '–'}</td>}
                  {!compact && <td className="py-1 pr-2 text-right tabular-nums">{detailed ? dec(st?.xa) : '–'}</td>}
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      <p className="mt-1 text-[11px] text-muted-foreground">{t.history.seasonsHint}</p>
    </div>
  )
}
