import { useState } from 'react'
import { computeFixedTableWidth } from '@/domain/columnLayout'
import { loadColumnWidths, saveColumnWidths } from '@/lib/columnPrefs'

const DEFAULT_WIDTH = 120
const MIN_WIDTH = 40
const clampWidth = (width: number) => Math.max(MIN_WIDTH, Math.round(width))

/**
 * Largeurs des colonnes redimensionnées, retenues par tableau. Tant qu'aucune colonne n'a été redimensionnée,
 * le tableau garde sa disposition automatique ; au premier redimensionnement, les largeurs affichées sont figées.
 */
export interface ColumnWidths {
  widths: Record<string, number>
  /** Largeur d'une colonne (défaut pour une colonne jamais mesurée), `undefined` en disposition automatique. */
  widthOf: (id: string) => number | undefined
  /** Fige les largeurs affichées de `ids`, puis fixe celle de `id`. */
  set: (id: string, width: number, snapshot?: Record<string, number>) => void
  /** Applique plusieurs largeurs en une écriture, en conservant les colonnes non concernées. */
  setMany: (widths: Record<string, number>, snapshot?: Record<string, number>) => void
  /** Réinitialise toutes les largeurs, ou seulement celle de `id` si elle est fournie. */
  reset: (id?: string) => void
  /** Attributs du `<table>` : disposition fixe dès qu'une largeur est connue. */
  tableProps: (visible: readonly string[]) => { className?: string }
}

export function useColumnWidths(storageKey: string): ColumnWidths {
  const [widths, setWidths] = useState(() => loadColumnWidths(storageKey))
  const active = Object.keys(widths).length > 0
  return {
    widths,
    widthOf: (id) => (active ? (widths[id] > 0 ? widths[id] : DEFAULT_WIDTH) : undefined),
    set: (id, width, snapshot) => setWidths((w) => {
      // Le snapshot contient les largeurs réellement affichées au début du geste : il prime sur les anciennes valeurs stockées.
      const next = { ...w, ...(snapshot ?? {}), [id]: clampWidth(width) }
      saveColumnWidths(storageKey, next)
      return next
    }),
    setMany: (newWidths, snapshot) => setWidths((w) => {
      const measured = Object.fromEntries(Object.entries(newWidths).map(([id, width]) => [id, clampWidth(width)]))
      const next = { ...w, ...(snapshot ?? {}), ...measured }
      saveColumnWidths(storageKey, next)
      return next
    }),
    reset: (id) => setWidths((w) => {
      const next = id === undefined ? {} : Object.fromEntries(Object.entries(w).filter(([key]) => key !== id))
      saveColumnWidths(storageKey, next)
      return next
    }),
    tableProps: (visible) => {
      // Pas de largeur en pixels sur le <table> : Chromium ignore min-width sur les tableaux, donc
      // `width: total` figeait le tableau à la somme des colonnes même sur un écran plus large.
      // Avec w-full (100 %, porté par les pages) et table-fixed, la largeur utilisée est le maximum
      // entre le conteneur et la somme des colonnes : le tableau prend toute la largeur disponible
      // et défile horizontalement quand les colonnes dépassent la fenêtre.
      return computeFixedTableWidth(visible, widths, DEFAULT_WIDTH) !== null ? { className: 'table-fixed' } : {}
    },
  }
}
