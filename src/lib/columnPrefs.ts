import { normalizeHidden, normalizeOrder } from '@/domain/columnLayout'

/** Organisation d'un tableau retenue d'une session à l'autre (localStorage, sans effet s'il est indisponible). */
export interface ColumnLayout {
  order: string[]
  hidden: string[]
}

export function loadColumnLayout(key: string, defaults: readonly string[], defaultHidden: readonly string[] = []): ColumnLayout {
  try {
    const raw = localStorage.getItem(key)
    if (raw) {
      const stored: unknown = JSON.parse(raw)
      if (stored && typeof stored === 'object') {
        const { order, hidden } = stored as Record<string, unknown>
        // colonnes apparues depuis l'enregistrement : masquées si elles le sont par défaut
        const fresh = defaultHidden.filter((id) => !(Array.isArray(order) && order.includes(id)))
        return { order: normalizeOrder(order, defaults), hidden: [...normalizeHidden(hidden, defaults), ...fresh] }
      }
    }
  } catch { /* stockage indisponible ou contenu illisible */ }
  return { order: [...defaults], hidden: [...defaultHidden] }
}

export function saveColumnLayout(key: string, layout: ColumnLayout): void {
  try { localStorage.setItem(key, JSON.stringify(layout)) } catch { /* ignoré */ }
}

/** Largeurs des colonnes redimensionnées (identifiant → pixels). */
export function loadColumnWidths(key: string): Record<string, number> {
  const widths: Record<string, number> = {}
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(key) ?? '{}')
    if (raw && typeof raw === 'object') {
      for (const [id, w] of Object.entries(raw)) if (typeof w === 'number' && Number.isFinite(w) && w > 0) widths[id] = w
    }
  } catch { /* stockage indisponible ou contenu illisible */ }
  return widths
}

export function saveColumnWidths(key: string, widths: Record<string, number>): void {
  try { localStorage.setItem(key, JSON.stringify(widths)) } catch { /* ignoré */ }
}

/** Ordre seul (tableaux dont la visibilité est gérée à part). */
export function loadColumnOrder(key: string, defaults: readonly string[]): string[] {
  try {
    const raw = localStorage.getItem(key)
    if (raw) return normalizeOrder(JSON.parse(raw), defaults)
  } catch { /* stockage indisponible ou contenu illisible */ }
  return [...defaults]
}

export function saveColumnOrder(key: string, order: readonly string[]): void {
  try { localStorage.setItem(key, JSON.stringify(order)) } catch { /* ignoré */ }
}

/** Colonnes masquées (identifiants), limitées aux colonnes qui existent encore. */
export function loadHiddenColumns(key: string, defaults: readonly string[]): string[] {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(key) ?? 'null')
    if (Array.isArray(raw)) return defaults.filter((id) => raw.includes(id))
  } catch { /* stockage indisponible ou contenu illisible */ }
  return []
}

export function saveHiddenColumns(key: string, hidden: readonly string[]): void {
  try { localStorage.setItem(key, JSON.stringify(hidden)) } catch { /* ignoré */ }
}
