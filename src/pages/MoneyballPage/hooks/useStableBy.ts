import { useState } from 'react'

/** Garde la même valeur tant que sa clé ne change pas (évite de relancer un calcul long pour un réglage sans effet dessus). */
export function useStableBy<T>(value: T, key: string): T {
  const [kept, setKept] = useState({ value, key })
  if (kept.key !== key) {
    setKept({ value, key })
    return value
  }
  return kept.value
}
