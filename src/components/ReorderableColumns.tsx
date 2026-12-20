import {
  DndContext, DragOverlay, PointerSensor, pointerWithin, useDraggable, useDroppable, useSensor, useSensors,
} from '@dnd-kit/core'
import { useCallback, useRef, useState, type ComponentProps, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react'
import { ContextMenu as ContextMenuPrimitive } from 'radix-ui'
import { useI18n } from '@/i18n/context'
import type { ColumnWidths } from '@/lib/useColumnWidths'
import { cn } from '@/lib/utils'

function widthsSnapshot(th: HTMLTableCellElement): Record<string, number> {
  const snapshot: Record<string, number> = {}
  th.parentElement?.querySelectorAll<HTMLElement>('th[data-col]').forEach((el) => {
    if (el.dataset.col) snapshot[el.dataset.col] = el.offsetWidth
  })
  return snapshot
}

/** Mesure les largeurs naturelles des colonnes visibles dans une copie hors écran, sans les limiter à leur largeur actuelle. */
function measureAutoWidths(th: HTMLTableCellElement): Record<string, number> {
  const table = th.closest('table')
  const headers = table
    ? Array.from(table.querySelectorAll<HTMLTableCellElement>('th[data-col]'))
    : [th]
  if (!table) return th.dataset.col ? { [th.dataset.col]: th.offsetWidth } : {}
  const clone = table.cloneNode(true) as HTMLTableElement
  clone.querySelectorAll('[id]').forEach((el) => el.removeAttribute('id'))
  clone.style.cssText = [
    'position: absolute',
    'left: -100000px',
    'top: -100000px',
    'visibility: hidden',
    'pointer-events: none',
    'width: max-content',
    'min-width: 0',
    'max-width: none',
    'table-layout: auto',
  ].join(';')
  clone.querySelectorAll<HTMLTableCellElement>('th, td').forEach((cell) => {
    cell.style.width = 'auto'
    cell.style.minWidth = '0'
    cell.style.maxWidth = 'none'
  })
  document.body.appendChild(clone)
  try {
    const cloneHeaders = clone.querySelectorAll<HTMLTableCellElement>('th[data-col]')
    const widths: Record<string, number> = {}
    headers.forEach((header, index) => {
      const id = header.dataset.col
      if (id) widths[id] = cloneHeaders[index]?.offsetWidth ?? header.offsetWidth
    })
    return widths
  } finally {
    clone.remove()
  }
}

/**
 * Glisser-déposer des en-têtes d'un tableau pour réorganiser ses colonnes. À placer autour du tableau ;
 * chaque en-tête réorganisable est un `ReorderableTh`. Un simple clic reste un clic (tri) : le déplacement ne
 * démarre qu'après quelques pixels de glissement.
 */
export function ColumnDnd({ onMove, labelOf, children }: {
  /** La colonne `from` est lâchée sur la colonne `to`. */
  onMove: (from: string, to: string) => void
  /** Libellé de la colonne glissée, affiché sous le pointeur. */
  labelOf: (id: string) => ReactNode
  children: ReactNode
}) {
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }))
  const [active, setActive] = useState<string | null>(null)
  return (
    <DndContext sensors={sensors} collisionDetection={pointerWithin}
      onDragStart={(e) => setActive(String(e.active.id))}
      onDragCancel={() => setActive(null)}
      onDragEnd={(e) => {
        setActive(null)
        const to = e.over?.id
        if (to !== undefined && to !== e.active.id) onMove(String(e.active.id), String(to))
      }}>
      {children}
      <DragOverlay dropAnimation={null}>
        {active !== null && (
          <div className="pointer-events-none w-max rounded-md border border-[#579DFF]/80 bg-popover px-2.5 py-1 text-xs font-semibold shadow-2xl">
            {labelOf(active)}
          </div>
        )}
      </DragOverlay>
    </DndContext>
  )
}

/** En-tête de colonne qu'on peut glisser sur une autre pour changer l'ordre, et redimensionner par son bord droit. */
export function ReorderableTh({ columnId, className, children, colWidths, ...props }: {
  columnId: string
  colWidths?: ColumnWidths
} & ComponentProps<'th'>) {
  const { t } = useI18n()
  const drag = useDraggable({ id: columnId })
  const drop = useDroppable({ id: columnId })
  const { setNodeRef: setDrag } = drag
  const { setNodeRef: setDrop } = drop
  const thRef = useRef<HTMLTableCellElement | null>(null)
  const ref = useCallback((el: HTMLTableCellElement | null) => {
    thRef.current = el
    setDrag(el)
    setDrop(el)
  }, [setDrag, setDrop])
  const autoFit = (th: HTMLTableCellElement) => {
    if (!colWidths) return
    // Figer les autres colonnes à leur largeur affichée avant de passer en disposition fixe.
    const widths = measureAutoWidths(th)
    colWidths.set(columnId, widths[columnId] ?? th.offsetWidth, widthsSnapshot(th))
  }
  const fitCurrentColumn = () => {
    const th = thRef.current
    if (th) autoFit(th)
  }
  const fitAllColumns = () => {
    const th = thRef.current
    if (!th || !colWidths) return
    // Une seule mesure et une seule écriture pour toutes les colonnes visibles.
    colWidths.setMany(measureAutoWidths(th), widthsSnapshot(th))
  }
  const startResize = (e: ReactPointerEvent<HTMLSpanElement>) => {
    if (!colWidths) return
    e.stopPropagation()
    // Le clic droit est réservé au menu contextuel Radix.
    if (e.button !== 0) return
    e.preventDefault()
    const th = e.currentTarget.parentElement as HTMLTableCellElement
    const table = th.closest('table')
    const originalTableStyle = table?.style.cssText
    // largeurs affichées de toutes les colonnes, figées au premier redimensionnement
    const snapshot = widthsSnapshot(th)
    const startX = e.clientX
    const startW = th.offsetWidth
    // Aligner le bord sur le pointeur même si le clic a eu lieu dans la zone élargie de la poignée.
    const pointerOffset = e.clientX - th.getBoundingClientRect().right
    // Pendant le geste, max-content évite que w-full répartisse l'espace excédentaire entre les colonnes.
    if (table) {
      table.style.width = 'max-content'
      table.style.minWidth = '0'
      table.style.maxWidth = 'none'
      table.style.tableLayout = 'fixed'
    }
    // Figer les largeurs réellement affichées avant le premier déplacement.
    colWidths.set(columnId, startW, snapshot)
    let moved = false
    const move = (ev: PointerEvent) => {
      if (Math.abs(ev.clientX - startX) > 3) moved = true
      colWidths.set(columnId, startW + ev.clientX - startX + pointerOffset, snapshot)
    }
    const stop = (ev: PointerEvent) => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', stop)
      window.removeEventListener('pointercancel', stop)
      // Restaurer w-full après le geste ; le clic simple mesure ensuite le contenu dans la disposition restaurée.
      if (table) {
        if (originalTableStyle) table.style.cssText = originalTableStyle
        else table.removeAttribute('style')
      }
      // Un simple clic ajuste la colonne ; un glisser-déposer conserve la largeur choisie.
      if (ev.type === 'pointerup' && !moved && ev.button === 0) autoFit(th)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', stop)
    window.addEventListener('pointercancel', stop)
  }
  const width = colWidths?.widthOf(columnId)
  return (
    <th ref={ref} data-col={columnId} {...drag.listeners} {...props} style={width ? { ...props.style, width } : props.style}
      className={cn(
        'relative touch-none select-none',
        width && 'overflow-hidden text-ellipsis',
        drag.isDragging && 'opacity-40',
        drop.isOver && !drag.isDragging && 'bg-[#1C2B41]/80 shadow-[inset_2px_0_0_#579DFF]',
        className,
      )}>
      {children}
      {colWidths && (
        <ContextMenuPrimitive.Root>
          <ContextMenuPrimitive.Trigger asChild>
            <span onPointerDown={startResize} onClick={(e) => e.stopPropagation()}
              title={t.columns.resizeHint} role="separator" aria-orientation="vertical" aria-label={t.columns.resizeHint}
              className="group absolute inset-y-0 right-0 z-10 block w-3 cursor-col-resize">
              <span className="absolute inset-y-0 right-0 w-0.5 rounded-full bg-[#DEE4EA]/60 transition-colors group-hover:bg-[#DEE4EA]" />
            </span>
          </ContextMenuPrimitive.Trigger>
          <ContextMenuPrimitive.Portal>
            <ContextMenuPrimitive.Content className="z-50 min-w-52 rounded-lg border border-border bg-popover p-1 text-sm text-popover-foreground shadow-md ring-1 ring-foreground/10 outline-none">
              <ContextMenuPrimitive.Item onSelect={fitCurrentColumn}
                className="relative flex cursor-default items-center rounded-md px-2 py-1.5 outline-none select-none focus:bg-accent focus:text-accent-foreground">
                {t.columns.autoFit}
              </ContextMenuPrimitive.Item>
              <ContextMenuPrimitive.Item onSelect={fitAllColumns}
                className="relative flex cursor-default items-center rounded-md px-2 py-1.5 outline-none select-none focus:bg-accent focus:text-accent-foreground">
                {t.columns.autoFitAll}
              </ContextMenuPrimitive.Item>
              <ContextMenuPrimitive.Item onSelect={() => colWidths?.reset(columnId)}
                className="relative flex cursor-default items-center rounded-md px-2 py-1.5 outline-none select-none focus:bg-accent focus:text-accent-foreground">
                {t.columns.resetWidth}
              </ContextMenuPrimitive.Item>
              <ContextMenuPrimitive.Separator className="my-1 h-px bg-border" />
              <ContextMenuPrimitive.Item onSelect={() => colWidths?.reset()}
                className="relative flex cursor-default items-center rounded-md px-2 py-1.5 outline-none select-none focus:bg-accent focus:text-accent-foreground">
                {t.columns.resetWidths}
              </ContextMenuPrimitive.Item>
            </ContextMenuPrimitive.Content>
          </ContextMenuPrimitive.Portal>
        </ContextMenuPrimitive.Root>
      )}
    </th>
  )
}
