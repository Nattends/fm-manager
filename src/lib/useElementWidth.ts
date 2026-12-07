import { useCallback, useState } from 'react'

/** Largeur (px) d'un élément, suivie par un ResizeObserver : à brancher sur `ref` (callback ref). */
export function useElementWidth(initial = 0): [(el: HTMLElement | null) => void, number] {
  const [width, setWidth] = useState(initial)
  const ref = useCallback((el: HTMLElement | null) => {
    if (!el) return
    setWidth(el.clientWidth)
    const ro = new ResizeObserver(([entry]) => setWidth(Math.round(entry.contentRect.width)))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  return [ref, width]
}
