import { useEffect, useRef, useState } from 'react'
import { cn } from '@/lib/utils'
import type { Lineup, LineupSlot } from '@/domain/lineup'
import type { Phase, RoleDefinition, TacticSlot } from '@/domain/types'
import { PITCH_RATIO } from '../types'
import { PitchLines } from './PitchLines'
import { OopShape } from './OopShape'
import { CellGrid } from './CellGrid'
import { SlotCard } from './SlotCard'

/** Un terrain (une phase de jeu) : marquages, cartes de poste et cases de dépôt pendant un déplacement. */
export function PitchView({ phase, lineup, oop, view, roles, starterIds, big, label, movingId, acceptsPlayers, onRole, onPin, onRemove, onInstructions, onOpen }: {
  phase: Phase
  lineup: Lineup
  /** Vue combinée : composition sans ballon, superposée (flèches vers les places sans ballon). */
  oop: Lineup | null
  /** Postes vus dans cette phase. */
  view: TacticSlot[]
  roles: RoleDefinition[]
  /** Titulaires (pour distinguer échange et remplacement au survol). */
  starterIds: Set<number>
  big: boolean
  label: string | null
  /** Carte de cette phase en cours de déplacement. */
  movingId: string | null
  acceptsPlayers: boolean
  onRole: (slotId: string, roleId: string) => void
  onPin: (slotId: string, pinned: boolean) => void
  onRemove: (slot: LineupSlot) => void
  onInstructions: (slotId: string) => void
  onOpen: (playerId: number) => void
}) {
  // Taille de la zone du terrain : le terrain prend toute sa hauteur, et sa largeur jusqu'à PITCH_RATIO.
  const areaRef = useRef<HTMLDivElement>(null)
  const [area, setArea] = useState<{ w: number; h: number } | null>(null)
  useEffect(() => {
    const el = areaRef.current
    if (!el) return
    const ro = new ResizeObserver(([entry]) => setArea({ w: entry.contentRect.width, h: entry.contentRect.height }))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  const ratio = area && area.h > 0 ? Math.min(PITCH_RATIO, area.w / area.h) : PITCH_RATIO
  const isIp = phase === 'ip'
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-2">
      {label && (
        <div className={cn('shrink-0 self-center rounded-full px-3 py-0.5 text-xs font-semibold ring-1',
          isIp ? 'bg-success-soft text-success-text ring-success-line' : 'bg-teal-soft text-teal-text ring-teal-line')}>
          {label}
        </div>
      )}
      {/* Terrain vertical sur toute la hauteur de sa zone. */}
      <div ref={areaRef} className="flex min-h-0 min-w-0 flex-1 items-center justify-center" style={{ containerType: 'size' }}>
        <div className={cn('relative overflow-hidden rounded-xl shadow-2xl shadow-black/50 ring-1', isIp ? 'ring-success-line' : 'ring-teal-line')}
          style={{
            height: '100cqh',
            width: `min(100cqw, ${PITCH_RATIO * 100}cqh)`,
            background: isIp
              ? 'radial-gradient(ellipse at center, rgba(126, 226, 184, 0.05) 0%, rgba(0, 0, 0, 0.38) 100%), repeating-linear-gradient(180deg, #163529 0 10%, #193C2E 10% 20%)'
              : 'radial-gradient(ellipse at center, rgba(157, 217, 238, 0.05) 0%, rgba(0, 0, 0, 0.40) 100%), repeating-linear-gradient(180deg, #152E38 0 10%, #183642 10% 20%)',
          }}>
          <PitchLines ratio={ratio} />
          {oop && !movingId && <OopShape ip={lineup} oop={oop} />}
          {movingId && <CellGrid phase={phase} slots={view} movingId={movingId} />}
          {lineup.slots.map((s) => (
            <SlotCard key={s.slot.id} phase={phase} slot={s} cells={view} roles={roles} starterIds={starterIds} big={big}
              oopRole={oop?.slots.find((o) => o.slot.id === s.slot.id)?.role}
              acceptsPlayers={acceptsPlayers}
              onRole={(roleId) => onRole(s.slot.id, roleId)}
              onPin={() => onPin(s.slot.id, !s.tacticSlot.pinned)}
              onRemove={() => onRemove(s)}
              onInstructions={() => onInstructions(s.slot.id)}
              onOpen={onOpen} />
          ))}
        </div>
      </div>
    </div>
  )
}
