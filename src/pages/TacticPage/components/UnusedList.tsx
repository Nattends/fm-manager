import { cn } from '@/lib/utils'
import { useI18n } from '@/i18n'
import { AvgRating, RatingBadge } from '@/components/ui'
import { POSITIONS, type Position } from '@/domain/positions'
import { bestRole } from '@/domain/rating'
import { isAvailable } from '@/domain/lineup'
import type { Player } from '@/domain/types'
import { DraggablePlayer } from './DraggablePlayer'

/** Joueurs ni titulaires ni doublures (indisponibles et écartés compris), du meilleur au moins bon. */
export function UnusedList({ unused, excludedIds, twoColumns = false, onOpen }: {
  unused: { player: Player; best: ReturnType<typeof bestRole>; backupOf: Position | null }[]
  excludedIds: number[]
  twoColumns?: boolean
  onOpen: (id: number) => void
}) {
  const { t, roleName } = useI18n()
  const excluded = new Set(excludedIds)
  if (unused.length === 0) return <p className="px-1 py-2 text-xs text-muted-foreground">{t.tactic.unusedEmpty}</p>
  return (
    <div>
      <p className="mb-2 px-1 text-[11px] leading-snug text-[#9FADBC]">{t.tactic.unusedHint}</p>
      <ul className={cn(twoColumns ? 'grid grid-cols-1 gap-1.5 md:grid-cols-2' : 'space-y-1')}>
        {unused.map(({ player, best, backupOf }) => {
          const available = isAvailable(player)
          const row = (
            <div onClick={() => onOpen(player.id)}
              role="button" tabIndex={0}
              onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onOpen(player.id) } }}
              className={cn('flex items-center gap-2 rounded-md border border-border/60 bg-[#161A1D]/65 px-2 py-1.5 transition-colors hover:border-[#38414A] hover:bg-[#2C333A]', available ? 'cursor-grab' : 'cursor-not-allowed opacity-40')}>
              <span className="min-w-0 flex-1">
                <span className="flex items-center gap-1.5">
                  <span className="truncate text-[13px] font-medium text-[#DEE4EA]">{player.name}</span>
                  {excluded.has(player.id) && <span className="rounded-[3px] bg-[#332E1B] px-1 py-0 text-[9px] font-semibold text-[#F5CD47]">{t.tactic.dropped}</span>}
                  {!available && <span className="rounded-[3px] bg-[#42221F] px-1 py-0 text-[9px] font-semibold text-[#FD9891]">{t.tactic.unavailable}</span>}
                  {backupOf && <span className="rounded-[3px] bg-[#164555] px-1 py-0 text-[9px] font-semibold text-[#9DD9EE]">{t.tactic.laterBackup(t.positions[backupOf])}</span>}
                </span>
                <span className="block truncate text-[11px] text-[#9FADBC]">
                  {t.player.ageValue(player.age)} · {POSITIONS.filter((p) => (player.positions[p] ?? 0) >= 17).map((p) => t.positions[p]).join(' / ')}
                  {best?.rating.rated && <> · {roleName(best.role)}</>}
                </span>
              </span>
              <AvgRating value={player.avgRating} matches={player.ratedMatches} className="text-[11px]" />
              {best && <RatingBadge rating={best.rating} size="sm" />}
            </div>
          )
          return (
            <li key={player.id}>
              {available ? <DraggablePlayer id={`unused-${player.id}`} playerId={player.id}>{row}</DraggablePlayer> : row}
            </li>
          )
        })}
      </ul>
    </div>
  )
}
