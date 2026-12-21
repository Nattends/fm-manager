import { useEffect, useState } from 'react'

/**
 * Valeur retardée : suit `value` après `delay` ms sans changement. Pour un champ de recherche, le champ
 * reste contrôlé par la valeur immédiate (saisie fluide) pendant que les calculs de filtrage ne tournent
 * qu'une fois la frappe arrêtée, pas à chaque touche.
 */
export function useDebouncedValue<T>(value: T, delay = 200): T {
  const [debounced, setDebounced] = useState(value)
  useEffect(() => {
    const id = setTimeout(() => setDebounced(value), delay)
    return () => clearTimeout(id)
  }, [value, delay])
  return debounced
}
