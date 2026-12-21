import { useDroppable } from '@dnd-kit/core'
import { Undo2Icon } from 'lucide-react'
import { cn } from '@/lib/utils'
import { useI18n } from '@/i18n'
import { Button } from '@/components/ui/button'
import { AvgRating, RatingBadge } from '@/components/ui'
import { POSITIONS } from '@/domain/positions'
import { bestRole } from '@/domain/rating'
import { isAvailable } from '@/domain/lineup'
import type { Player, RoleDefinition } from '@/domain/types'
import { BENCH_ID } from '../types'
import { DraggablePlayer } from './DraggablePlayer'

export function SquadList({ players, roles, excludedIds, starterIds, dropActive, twoColumns = false, onOpen, onRestore }: {
  players: Player[]
  roles: RoleDefinition[]
  excludedIds: number[]
  starterIds: Set<number>
  dropActive: boolean
  twoColumns?: boolean
  onOpen: (id: number) => void
  onRestore: (id: number) => void
}) {
  const { t, roleName } = useI18n()
  const { setNodeRef, isOver } = useDroppable({ id: BENCH_ID })
  const excluded = new Set(excludedIds)
  const pool = players
    .map((p) => ({ player: p, best: bestRole(p, roles) }))
    .sort((a, b) => (b.best?.rating.score ?? 0) - (a.best?.rating.score ?? 0))

  return (
    <div ref={setNodeRef}
      className={cn('min-h-full p-2 transition-colors', dropActive && 'bg-amber-500/5 outline-2 -outline-offset-4 outline-dashed outline-amber-500/50', dropActive && isOver && 'bg-amber-500/10 outline-amber-400')}>
      <p className="mb-2 px-1 text-[11px] leading-snug text-muted-foreground">{t.tactic.squadHint}</p>
      <ul className={cn(twoColumns ? 'grid grid-cols-1 gap-1.5 md:grid-cols-2' : 'space-y-1')}>
        {pool.map(({ player, best }) => {
          const available = isAvailable(player)
          const isStarter = starterIds.has(player.id)
          const row = (
            <div onClick={() => onOpen(player.id)}
              role="button" tabIndex={0}
              onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onOpen(player.id) } }}
              className={cn(
                'flex items-center gap-2 rounded-md border border-border/60 bg-surface-sunken/65 px-2 py-1.5 transition-colors hover:border-border-strong hover:bg-secondary',
                isStarter && 'border-l-[3px] border-l-success bg-success-soft/20 hover:bg-success-soft/35',
                available ? 'cursor-grab' : 'cursor-not-allowed opacity-40',
              )}>
              <span className="min-w-0 flex-1">
                <span className="flex items-center gap-1.5">
                  <span className="truncate text-[13px] font-medium text-foreground">{player.name}</span>
                  {isStarter && <span className="rounded-[3px] bg-success-soft px-1 py-0 text-[9px] font-bold tracking-wide text-success-text">{t.tactic.inXi}</span>}
                  {excluded.has(player.id) && <span className="rounded-[3px] bg-warning-faint px-1 py-0 text-[9px] font-semibold text-warning">{t.tactic.dropped}</span>}
                  {!available && <span className="rounded-[3px] bg-danger-faint px-1 py-0 text-[9px] font-semibold text-danger-text">{t.tactic.unavailable}</span>}
                </span>
                <span className="block truncate text-[11px] text-muted-foreground">
                  {t.player.ageValue(player.age)} · {POSITIONS.filter((p) => (player.positions[p] ?? 0) >= 17).map((p) => t.positions[p]).join(' / ')}
                  {best?.rating.rated && <> · {roleName(best.role)}</>}
                </span>
              </span>
              {excluded.has(player.id) && (
                <Button variant="ghost" size="icon-xs" title={t.tactic.restore} aria-label={t.tactic.restore}
                  className="text-warning hover:text-warning"
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={(e) => { e.stopPropagation(); onRestore(player.id) }}>
                  <Undo2Icon />
                </Button>
              )}
              <AvgRating value={player.avgRating} matches={player.ratedMatches} className="text-[11px]" />
              {best && <RatingBadge rating={best.rating} size="sm" />}
            </div>
          )
          return (
            <li key={player.id}>
              {available ? <DraggablePlayer id={`pool-${player.id}`} playerId={player.id}>{row}</DraggablePlayer> : row}
            </li>
          )
        })}
      </ul>
    </div>
  )
}
