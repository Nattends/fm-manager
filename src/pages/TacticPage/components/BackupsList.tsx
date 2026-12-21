import { cn } from '@/lib/utils'
import { PositionChip } from '@/components/chips'
import { RatingBadge } from '@/components/ui'
import type { Lineup } from '@/domain/lineup'
import { DraggablePlayer } from './DraggablePlayer'

export function BackupsList({ lineup, twoColumns = false, onOpen }: { lineup: Lineup; twoColumns?: boolean; onOpen: (id: number) => void }) {
  return (
    <div className={cn(twoColumns ? 'grid grid-cols-1 gap-1.5 md:grid-cols-2' : 'space-y-1')}>
      {lineup.slots.map((s) => (
        <div key={s.slot.id} className="grid grid-cols-[2.5rem_minmax(0,1fr)_minmax(0,1fr)] items-center gap-1.5 rounded-md border border-border/60 bg-surface-sunken/65 px-1.5 py-1">
          <PositionChip position={s.slot.position} className="justify-center" />
          {s.backups.length === 0 && <span className="col-span-2 text-xs text-subtlest">—</span>}
          {s.backups.map((b) => (
            <DraggablePlayer key={b.player.id} id={`backup-${s.slot.id}-${b.player.id}`} playerId={b.player.id}>
              <button onClick={() => onOpen(b.player.id)} title={b.player.name}
                className="flex w-full min-w-0 items-center gap-1.5 rounded px-1 py-0.5 text-left transition-colors hover:bg-secondary">
                <span className="min-w-0 flex-1 truncate text-xs text-foreground">{b.player.name}</span>
                <RatingBadge rating={b.rating} size="sm" />
              </button>
            </DraggablePlayer>
          ))}
        </div>
      ))}
    </div>
  )
}
