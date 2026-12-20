import { cn } from '@/lib/utils'
import { useI18n } from '@/i18n'
import { StatTile } from '@/components/layout'
import { LINE_COLORS, scoreText } from '@/components/styles'
import type { LineupSummary, PitchLine } from '@/domain/lineup'

const LINES: PitchLine[] = ['defence', 'midfield', 'attack']
const SUMMARY_BAR_LINES: PitchLine[] = ['attack', 'midfield', 'defence']

/** Accent de bordure gauche Atlassian selon la note moyenne du XI. */
function xiAccentBorder(score: number): string {
  if (score >= 88) return 'border-l-[#6CC3E0]'
  if (score >= 75) return 'border-l-[#4BCE97]'
  if (score >= 60) return 'border-l-[#7EE2B8]'
  if (score >= 45) return 'border-l-[#F5CD47]'
  return 'border-l-[#F87168]'
}

/** Barre horizontale colorée Atlassian pour chaque ligne (ATT / MID / DEF). */
const LINE_BAR_FILL: Record<PitchLine, string> = {
  attack: 'bg-[#F87168]',
  midfield: 'bg-[#4BCE97]',
  defence: 'bg-[#579DFF]',
}

export function SummaryPanel({ summary, compact = false }: { summary: LineupSummary; compact?: boolean }) {
  const { t } = useI18n()
  const accentLeft = xiAccentBorder(summary.average)

  if (compact) {
    return (
      <section className="flex shrink-0 items-stretch gap-2 rounded-lg border border-border bg-card p-2">
        <div className={cn(
          'flex shrink-0 items-center justify-center gap-2 rounded-md border border-border border-l-[3px] bg-[#161A1D] px-3 py-1',
          accentLeft,
        )}>
          <span className={cn('text-xl leading-none font-bold tabular-nums', scoreText(summary.average))}>{summary.average.toFixed(0)}</span>
          <span className="flex flex-col">
            <span className="text-[10px] tracking-wide text-[#9FADBC] uppercase">{t.tactic.xiRating.replace(':', '')}</span>
            <span className="text-[9px] leading-tight text-[#738496]">
              {t.tactic.phaseRatings(Math.round(summary.phases.ip), Math.round(summary.phases.oop))}
            </span>
          </span>
        </div>
        <div className="grid flex-1 grid-cols-6 gap-1.5">
          {LINES.map((line) => {
            const v = summary.lines[line]
            return (
              <StatTile key={line} label={t.tactic.lines[line]} value={v === null ? '—' : v.toFixed(0)}
                className={cn('border-border/70 border-t-2 bg-[#161A1D]', LINE_COLORS[line].accent)}
                valueClassName={v === null ? 'text-[#738496]' : scoreText(v)} />
            )
          })}
          <StatTile label={t.tactic.avgAge} value={summary.averageAge === null ? '—' : summary.averageAge.toFixed(1)}
            className="border-border/70 bg-[#161A1D]" />
          <StatTile label={t.tactic.outOfPosition} value={summary.outOfPosition} title={t.tactic.outOfPositionTitle}
            className="border-border/70 bg-[#161A1D]"
            valueClassName={summary.outOfPosition > 0 ? 'text-[#F5CD47]' : undefined} />
          <StatTile label={t.tactic.emptySlots} value={summary.emptySlots}
            className="border-border/70 bg-[#161A1D]"
            valueClassName={summary.emptySlots > 0 ? 'text-[#F5CD47]' : undefined} />
        </div>
      </section>
    )
  }

  return (
    <section className="flex shrink-0 flex-col gap-2 rounded-lg border border-border bg-card p-2.5">
      <div className="flex items-stretch gap-2.5">
        {/* Bloc note du XI avec accent gauche 3px */}
        <div className={cn(
          'flex w-24 shrink-0 flex-col items-center justify-center rounded-md border border-border border-l-[3px] bg-[#161A1D] py-1.5',
          accentLeft,
        )}>
          <span className={cn('text-2xl leading-none font-bold tabular-nums', scoreText(summary.average))}>{summary.average.toFixed(0)}</span>
          <span className="mt-1 text-[10px] font-medium tracking-wide text-[#9FADBC] uppercase">{t.tactic.xiRating.replace(':', '')}</span>
          <span className="mt-0.5 px-1 text-center text-[9px] leading-tight text-[#738496]">
            {t.tactic.phaseRatings(Math.round(summary.phases.ip), Math.round(summary.phases.oop))}
          </span>
        </div>

        {/* Barres horizontales ATT / MID / DEF */}
        <div className="flex min-w-0 flex-1 flex-col justify-center gap-1.5">
          {SUMMARY_BAR_LINES.map((line) => {
            const v = summary.lines[line]
            const pct = v === null ? 0 : Math.max(0, Math.min(100, v))
            return (
              <div key={line} className="grid grid-cols-[3.6rem_minmax(0,1fr)_1.8rem] items-center gap-2 text-[11px]">
                <span className="truncate font-medium text-[#9FADBC]">{t.tactic.lines[line]}</span>
                <div className="h-2 overflow-hidden rounded-full border border-border/50 bg-[#161A1D]">
                  <div className={cn('h-full rounded-full transition-[width]', LINE_BAR_FILL[line])} style={{ width: `${pct}%` }} />
                </div>
                <span className={cn('text-right font-semibold tabular-nums', v === null ? 'text-[#738496]' : scoreText(v))}>
                  {v === null ? '—' : v.toFixed(0)}
                </span>
              </div>
            )
          })}
        </div>
      </div>

      {/* Ligne méta compacte : Âge moy. · Hors poste · Postes vides */}
      <div className="grid grid-cols-3 gap-1.5 border-t border-border/70 pt-2 text-[11px]">
        <div className="flex items-center justify-between gap-1 rounded border border-border/60 bg-[#161A1D]/70 px-2 py-1">
          <span className="truncate text-[#9FADBC]">{t.tactic.avgAge}</span>
          <span className="font-semibold tabular-nums text-[#DEE4EA]">{summary.averageAge === null ? '—' : summary.averageAge.toFixed(1)}</span>
        </div>
        <div className="flex items-center justify-between gap-1 rounded border border-border/60 bg-[#161A1D]/70 px-2 py-1" title={t.tactic.outOfPositionTitle}>
          <span className="truncate text-[#9FADBC]">{t.tactic.outOfPosition}</span>
          <span className={cn('font-semibold tabular-nums', summary.outOfPosition > 0 ? 'text-[#F5CD47]' : 'text-[#DEE4EA]')}>{summary.outOfPosition}</span>
        </div>
        <div className="flex items-center justify-between gap-1 rounded border border-border/60 bg-[#161A1D]/70 px-2 py-1">
          <span className="truncate text-[#9FADBC]">{t.tactic.emptySlots}</span>
          <span className={cn('font-semibold tabular-nums', summary.emptySlots > 0 ? 'text-[#F5CD47]' : 'text-[#DEE4EA]')}>{summary.emptySlots}</span>
        </div>
      </div>
    </section>
  )
}
