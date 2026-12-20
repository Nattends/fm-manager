import { PhysicalPosition, PhysicalSize, availableMonitors, getCurrentWindow } from '@tauri-apps/api/window'
import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type PointerEvent as ReactPointerEvent } from 'react'
import { isReachable, parseGeometry, type WindowGeometry } from '@/domain/windowGeometry'

/**
 * Fenêtre libre : redimensionnable sur n'importe quel écran (la mise en page s'adapte à sa taille),
 * avec sa position et sa taille retenues d'une session à l'autre.
 */
const GEOMETRY_KEY = 'window.geometry'

function saveGeometry(g: WindowGeometry) {
  try { localStorage.setItem(GEOMETRY_KEY, JSON.stringify(g)) } catch { /* ignoré */ }
}

/** Remet la fenêtre où elle était à la dernière session, si cet endroit est encore sur un écran. */
export async function restoreWindow(): Promise<void> {
  let raw: string | null = null
  try { raw = localStorage.getItem(GEOMETRY_KEY) } catch { /* ignoré */ }
  const g = parseGeometry(raw)
  if (!g) return
  const screens = (await availableMonitors()).map((m) => ({
    x: m.workArea.position.x, y: m.workArea.position.y, width: m.workArea.size.width, height: m.workArea.size.height,
  }))
  if (!isReachable(g, screens)) return
  const win = getCurrentWindow()
  // position d'abord : la fenêtre prend le facteur d'échelle de l'écran visé avant d'être redimensionnée
  await win.setPosition(new PhysicalPosition(g.x, g.y))
  await win.setSize(new PhysicalSize(g.width, g.height))
  await win.setPosition(new PhysicalPosition(g.x, g.y))
  if (g.maximized) await win.maximize()
}

/** Enregistre la position et la taille à chaque déplacement ou redimensionnement ; renvoie la fonction d'arrêt. */
export async function trackWindow(): Promise<() => void> {
  const win = getCurrentWindow()
  let timer: ReturnType<typeof setTimeout> | undefined
  const save = () => {
    clearTimeout(timer)
    timer = setTimeout(async () => {
      try {
        const [pos, size, maximized, minimized] = await Promise.all([win.outerPosition(), win.innerSize(), win.isMaximized(), win.isMinimized()])
        if (minimized) return
        // fenêtre agrandie : on garde la taille normale enregistrée avant, seul l'état change
        if (maximized) {
          const prev = parseGeometry(localStorage.getItem(GEOMETRY_KEY))
          saveGeometry({ ...(prev ?? { x: pos.x, y: pos.y, width: size.width, height: size.height }), maximized: true })
        } else {
          saveGeometry({ x: pos.x, y: pos.y, width: size.width, height: size.height, maximized: false })
        }
      } catch { /* fenêtre en cours de fermeture */ }
    }, 400)
  }
  const stops = await Promise.all([win.onMoved(save), win.onResized(save)])
  return () => {
    clearTimeout(timer)
    for (const stop of stops) stop()
  }
}

function subscribe(onChange: () => void) {
  const mq = window.matchMedia('(orientation: portrait)')
  mq.addEventListener('change', onChange)
  return () => mq.removeEventListener('change', onChange)
}

/** Vrai quand la fenêtre est plus haute que large. */
export function useIsPortrait(): boolean {
  return useSyncExternalStore(subscribe, () => window.matchMedia('(orientation: portrait)').matches)
}

/** Vrai sous le seuil desktop large (`< 1280 px`, aligné avec Tailwind `max-xl` : inclut 1080p vertical plein écran et demi-écran). */
export function useIsCompactWidth(): boolean {
  return useMediaQuery('(max-width: 1279px)')
}

/** Mode adaptatif de la barre latérale : complète (≥ 1440 px), rail d'icônes (900–1439 px), tiroir (< 900 px). */
export type SidebarMode = 'full' | 'rail' | 'drawer'

/** Détermine le mode de la barre latérale selon la largeur de la fenêtre. */
export function useSidebarMode(): SidebarMode {
  const isFull = useMediaQuery('(min-width: 1440px)')
  const isRail = useMediaQuery('(min-width: 900px)')
  if (isFull) return 'full'
  if (isRail) return 'rail'
  return 'drawer'
}

/** Vrai quand la requête média est satisfaite (largeur de la fenêtre, par exemple). */
export function useMediaQuery(query: string): boolean {
  return useSyncExternalStore(
    (onChange) => {
      const mq = window.matchMedia(query)
      mq.addEventListener('change', onChange)
      return () => mq.removeEventListener('change', onChange)
    },
    () => window.matchMedia(query).matches,
  )
}

/** État d'ouverture d'une `FilterBar` : repliée par défaut en demi-écran vertical (`compact && !portrait`), ouverte sinon. */
export function useFilterBar(): [boolean, () => void] {
  const compact = useIsCompactWidth()
  const portrait = useIsPortrait()
  const defaultOpen = !(compact && !portrait)
  const [override, setOverride] = useState<boolean | null>(null)
  const open = override ?? defaultOpen
  const toggle = useCallback(() => setOverride((prev) => !(prev ?? defaultOpen)), [defaultOpen])
  return [open, toggle]
}

/** Hauteur (en fraction 0..1) d'un volet inférieur redimensionnable, mémorisée en localStorage. */
export function useVerticalSplit(storageKey: string, defaultRatio = 0.44, minRatio = 0.22, maxRatio = 0.72) {
  const [ratio, setRatio] = useState(() => {
    try {
      const n = Number(localStorage.getItem(storageKey))
      if (Number.isFinite(n) && n >= minRatio && n <= maxRatio) return n
    } catch { /* ignoré */ }
    return defaultRatio
  })
  const ratioRef = useRef(ratio)
  useEffect(() => { ratioRef.current = ratio }, [ratio])

  const startResize = useCallback((e: ReactPointerEvent<HTMLDivElement>) => {
    const handle = e.currentTarget
    const pane = handle.parentElement
    const container = pane?.parentElement
    if (!container) return
    e.preventDefault()
    const rect = container.getBoundingClientRect()
    if (rect.height <= 0) return

    const onMove = (ev: PointerEvent) => {
      const next = (rect.bottom - ev.clientY) / rect.height
      const clamped = Math.min(maxRatio, Math.max(minRatio, Math.round(next * 1000) / 1000))
      setRatio(clamped)
    }
    const onUp = () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      try { localStorage.setItem(storageKey, String(ratioRef.current)) } catch { /* ignoré */ }
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
  }, [storageKey, minRatio, maxRatio])

  return { ratio, startResize }
}
