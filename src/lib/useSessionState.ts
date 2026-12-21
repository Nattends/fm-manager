import { useCallback, useState } from 'react'

/** Valeurs gardées en mémoire le temps de la session, par clé. */
const memory = new Map<string, unknown>()

/**
 * Comme `useState`, mais la valeur survit au démontage de la page : changer d'onglet ou relire la sauvegarde (qui
 * remonte la page) ne fait plus perdre les filtres. Rien n'est écrit sur le disque : l'appli redémarre sans filtre.
 * `key` contient l'identifiant du club : chaque club garde ses filtres. La clé ne doit pas changer tant que le
 * composant est monté (les pages sont remontées au changement de club).
 */
export function useSessionState<T>(key: string, initial: T): [T, (next: T | ((prev: T) => T)) => void] {
  const [value, setValue] = useState<T>(() => (memory.has(key) ? memory.get(key) as T : initial))
  const set = useCallback((next: T | ((prev: T) => T)) => {
    // la mise à jour passe par la mémoire : plusieurs appels de suite partent chacun de la dernière valeur
    const prev = memory.has(key) ? memory.get(key) as T : initial
    const resolved = typeof next === 'function' ? (next as (prev: T) => T)(prev) : next
    memory.set(key, resolved)
    setValue(resolved)
  }, [key]) // eslint-disable-line react-hooks/exhaustive-deps -- `initial` : seule la première valeur compte
  return [value, set]
}
