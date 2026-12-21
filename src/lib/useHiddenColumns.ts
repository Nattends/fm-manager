import { useEffect, useState } from 'react'
import { loadHiddenColumns, saveHiddenColumns } from '@/lib/columnPrefs'

/**
 * Colonnes masquées d'un tableau, retenues d'une session à l'autre (localStorage).
 * `columns` est la liste des colonnes rendues par le tableau : les identifiants enregistrés
 * qui n'en font plus partie sont ignorés.
 */
export function useHiddenColumns(storageKey: string, columns: readonly string[]) {
  const [hidden, setHidden] = useState<string[]>(() => loadHiddenColumns(storageKey, columns))
  useEffect(() => saveHiddenColumns(storageKey, hidden), [storageKey, hidden])
  /** Masque (`show = false`) ou réaffiche (`show = true`) une colonne. */
  const toggle = (id: string, show: boolean) =>
    setHidden((h) => (show ? h.filter((x) => x !== id) : h.includes(id) ? h : [...h, id]))
  const isHidden = (id: string) => hidden.includes(id)
  /** Colonnes masquées parmi celles rendues, avec leur libellé, pour le menu clic droit. */
  const hiddenList = (labelOf: (id: string) => string) =>
    columns.filter((id) => hidden.includes(id)).map((id) => ({ id, label: labelOf(id) }))
  return { hidden, toggle, isHidden, hiddenList, reset: () => setHidden([]) }
}
