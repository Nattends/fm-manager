import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'

const FLOAT_GAP = 12
const FLOAT_MARGIN = 8

/**
 * Panneau flottant placé à côté de la carte de poste `anchor` (attribut data-slot) :
 * à droite s'il y a la place, sinon à gauche, et décalé pour rester entièrement visible.
 */
export function FloatingNextTo({ anchor, children }: { anchor: string; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null)
  useLayoutEffect(() => {
    const target = document.querySelector(`[data-slot="${anchor}"]`)
    const el = ref.current
    if (!target || !el) return
    const r = target.getBoundingClientRect()
    const w = el.offsetWidth
    const h = el.offsetHeight
    const vw = window.innerWidth
    const vh = window.innerHeight
    const clamp = (v: number, max: number) => Math.max(FLOAT_MARGIN, Math.min(v, max - FLOAT_MARGIN))
    const right = r.right + FLOAT_GAP
    const left = right + w <= vw - FLOAT_MARGIN ? right : r.left - FLOAT_GAP - w
    setPos({ left: clamp(left, vw - w), top: clamp(r.top + r.height / 2 - h / 2, vh - h) })
  }, [anchor])
  return createPortal(
    <div ref={ref} className="pointer-events-none fixed z-[60]"
      style={pos ? { left: pos.left, top: pos.top } : { left: 0, top: 0, visibility: 'hidden' }}>
      {children}
    </div>,
    document.body,
  )
}
