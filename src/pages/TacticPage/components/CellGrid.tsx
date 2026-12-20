import { useDroppable } from '@dnd-kit/core'
import { cn } from '@/lib/utils'
import { useI18n } from '@/i18n'
import { canPlace } from '@/domain/lineup'
import { PITCH_COLS, PITCH_ROWS, cellCenter, positionAt } from '@/domain/pitch'
import type { Phase, TacticSlot } from '@/domain/types'
import { CELL_PREFIX, pitchPoint } from '../types'

/**
 * Cases de dépôt affichées pendant le déplacement d'une carte de poste : 5 par ligne
 * (défense, milieu défensif, milieu, milieu offensif) et 3 en attaque, comme dans FM.
 */
export function CellGrid({ phase, slots, movingId }: { phase: Phase; slots: TacticSlot[]; movingId: string }) {
  const cells: { row: number; col: number }[] = []
  for (let row = 0; row < PITCH_ROWS; row++) {
    for (let col = 0; col < PITCH_COLS; col++) if (canPlace(slots, movingId, row, col)) cells.push({ row, col })
  }
  return (
    <>
      {cells.map(({ row, col }) => {
        const occupant = slots.find((s) => s.row === row && s.col === col)
        return <DropCell key={`${row}:${col}`} phase={phase} row={row} col={col} occupied={!!occupant && occupant.slotId !== movingId} />
      })}
    </>
  )
}

function DropCell({ phase, row, col, occupied }: { phase: Phase; row: number; col: number; occupied: boolean }) {
  const { t } = useI18n()
  const { setNodeRef, isOver } = useDroppable({ id: `${CELL_PREFIX}${phase}:${row}:${col}` })
  const { x, y } = cellCenter(row, col)
  return (
    <div ref={setNodeRef} style={pitchPoint(x, y)}
      className={cn(
        'absolute z-20 flex h-[14%] w-[18.5%] -translate-x-1/2 -translate-y-1/2 flex-col items-center justify-start rounded-lg border-2 border-dashed pt-1 text-[10px] leading-tight font-bold transition',
        isOver ? 'z-30 border-sky-300 bg-sky-400/25 text-sky-100' : 'border-white/20 bg-white/5 text-white/50',
      )}>
      {t.positions[positionAt(row, col)!]}
      {isOver && occupied && <span className="font-normal">{t.tactic.swap}</span>}
    </div>
  )
}
