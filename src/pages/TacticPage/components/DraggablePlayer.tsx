import type { ReactNode } from 'react'
import { useDraggable } from '@dnd-kit/core'
import { cn } from '@/lib/utils'
import type { DragData } from '../types'

export function DraggablePlayer({ id, playerId, children }: { id: string; playerId: number; children: ReactNode }) {
  const { setNodeRef, listeners, attributes, isDragging } = useDraggable({ id, data: { kind: 'player', playerId } satisfies DragData })
  return (
    <div ref={setNodeRef} {...listeners} {...attributes} className={cn('min-w-0 touch-none', isDragging && 'opacity-30')}>
      {children}
    </div>
  )
}
