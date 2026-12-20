import {
  DndContext, DragOverlay, PointerSensor, pointerWithin, useDraggable, useDroppable, useSensor, useSensors,
} from '@dnd-kit/core'
import { useCallback, useEffect, useRef, useState, type ComponentProps, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { useI18n } from '@/i18n/context'
import type { ColumnWidths } from '@/lib/useColumnWidths'
import { cn } from '@/lib/utils'

function widthsSnapshot(th: HTMLTableCellElement): Record<string, number> {
  const snapshot: Record<string, number> = {}
  th.parentElement?.querySelectorAll<HTMLElement>('th[data-col]').forEach((el) => {
    if (el.dataset.col && el.offsetWidth > 0) snapshot[el.dataset.col] = el.offsetWidth
  })
  return snapshot
}

/** Mesure les largeurs naturelles des colonnes visibles dans une copie hors écran, sans les limiter à leur largeur actuelle. */
function measureAutoWidths(th: HTMLTableCellElement): Record<string, number> {
  const table = th.closest('table')
  const headers = table
    ? Array.from(table.querySelectorAll<HTMLTableCellElement>('th[data-col]'))
    : [th]
  if (!table) return th.dataset.col && th.offsetWidth > 0 ? { [th.dataset.col]: th.offsetWidth } : {}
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
      const width = cloneHeaders[index]?.offsetWidth ?? header.offsetWidth
      if (id && width > 0) widths[id] = width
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
export function ReorderableTh({ columnId, className, children, colWidths, resizeOnly = false, ...props }: {
  columnId: string
  colWidths?: ColumnWidths
  /** Conserve le redimensionnement et le menu, sans activer le glisser-déposer. */
  resizeOnly?: boolean
} & ComponentProps<'th'>) {
  const { t } = useI18n()
  const drag = useDraggable({ id: columnId, disabled: resizeOnly })
  const drop = useDroppable({ id: columnId, disabled: resizeOnly })
  const { setNodeRef: setDrag } = drag
  const { setNodeRef: setDrop } = drop
  const thRef = useRef<HTMLTableCellElement | null>(null)
  const menuRef = useRef<HTMLDivElement | null>(null)
  const [menuPosition, setMenuPosition] = useState<{ x: number; y: number } | null>(null)
  useEffect(() => {
    if (!menuPosition) return
    const close = () => setMenuPosition(null)
    const isOutside = (target: EventTarget | null) => !(target instanceof Node && menuRef.current?.contains(target))
    const onPointerDown = (event: PointerEvent) => {
      if (event.button === 0 && isOutside(event.target)) close()
    }
    const onContextMenu = (event: MouseEvent) => {
      if (isOutside(event.target)) close()
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') close()
    }
    window.addEventListener('pointerdown', onPointerDown)
    window.addEventListener('contextmenu', onContextMenu, true)
    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('resize', close)
    document.addEventListener('scroll', close, true)
    return () => {
      window.removeEventListener('pointerdown', onPointerDown)
      window.removeEventListener('contextmenu', onContextMenu, true)
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('resize', close)
      document.removeEventListener('scroll', close, true)
    }
  }, [menuPosition])
  const ref = useCallback((el: HTMLTableCellElement | null) => {
    thRef.current = el
    if (!resizeOnly) {
      setDrag(el)
      setDrop(el)
    }
  }, [setDrag, setDrop, resizeOnly])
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
  const openMenu = (e: ReactMouseEvent<HTMLTableCellElement>) => {
    if (!colWidths) return
    e.preventDefault()
    e.stopPropagation()
    const margin = 8
    const maxX = Math.max(margin, window.innerWidth - 224 - margin)
    const maxY = Math.max(margin, window.innerHeight - 176 - margin)
    setMenuPosition({
      x: Math.max(margin, Math.min(e.clientX, maxX)),
      y: Math.max(margin, Math.min(e.clientY, maxY)),
    })
  }
  const runMenuAction = (action: () => void) => {
    action()
    setMenuPosition(null)
  }
  const startResize = (e: ReactPointerEvent<HTMLSpanElement>) => {
    if (!colWidths) return
    e.stopPropagation()
    // Le clic droit est réservé au menu contextuel de l'en-tête.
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
    <>
      <th ref={ref} data-col={columnId} {...(resizeOnly ? {} : drag.listeners)} {...props} onContextMenu={openMenu}
        style={width ? { ...props.style, width } : props.style}
        className={cn(
          'relative touch-none select-none',
          width && 'overflow-hidden text-ellipsis',
          !resizeOnly && drag.isDragging && 'opacity-40',
          !resizeOnly && drop.isOver && !drag.isDragging && 'bg-[#1C2B41]/80 shadow-[inset_2px_0_0_#579DFF]',
          className,
        )}>
        {children}
        {colWidths && (
          <span onPointerDown={startResize} onClick={(e) => e.stopPropagation()}
            title={t.columns.resizeHint} role="separator" aria-orientation="vertical" aria-label={t.columns.resizeHint}
            className="group absolute inset-y-0 right-0 z-10 block w-3 cursor-col-resize">
            <span className="absolute inset-y-0 right-0 w-0.5 rounded-full bg-[#DEE4EA]/60 transition-colors group-hover:bg-[#DEE4EA]" />
          </span>
        )}
      </th>
      {colWidths && menuPosition && createPortal(
        <div ref={menuRef} role="menu" aria-label={t.columns.menuLabel}
          className="fixed z-50 min-w-52 max-w-[calc(100vw-1rem)] max-h-[calc(100vh-1rem)] overflow-y-auto rounded-lg border border-border bg-popover p-1 text-sm text-popover-foreground shadow-md ring-1 ring-foreground/10"
          style={{ left: menuPosition.x, top: menuPosition.y }}
          onPointerDown={(e) => e.stopPropagation()} onClick={(e) => e.stopPropagation()}
          onContextMenu={(e) => { e.preventDefault(); e.stopPropagation() }}>
          <button type="button" role="menuitem" onClick={() => runMenuAction(fitCurrentColumn)}
            className="flex w-full cursor-default items-center rounded-md px-2 py-1.5 text-left outline-none hover:bg-accent focus:bg-accent focus:text-accent-foreground">
            {t.columns.autoFit}
          </button>
          <button type="button" role="menuitem" onClick={() => runMenuAction(fitAllColumns)}
            className="flex w-full cursor-default items-center rounded-md px-2 py-1.5 text-left outline-none hover:bg-accent focus:bg-accent focus:text-accent-foreground">
            {t.columns.autoFitAll}
          </button>
          <button type="button" role="menuitem" onClick={() => runMenuAction(() => colWidths?.reset(columnId))}
            className="flex w-full cursor-default items-center rounded-md px-2 py-1.5 text-left outline-none hover:bg-accent focus:bg-accent focus:text-accent-foreground">
            {t.columns.resetWidth}
          </button>
          <div role="separator" className="my-1 h-px bg-border" />
          <button type="button" role="menuitem" onClick={() => runMenuAction(() => colWidths?.reset())}
            className="flex w-full cursor-default items-center rounded-md px-2 py-1.5 text-left outline-none hover:bg-accent focus:bg-accent focus:text-accent-foreground">
            {t.columns.resetWidths}
          </button>
        </div>,
        document.body,
      )}
    </>
  )
}
