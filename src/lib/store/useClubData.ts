import { useEffect, useState } from 'react'
import type { DataSource } from '@/data/dataSource'
import { loadClubData, type ClubData } from './loadClubData'

export type { ClubData } from './loadClubData'

/**
 * Charge la shortlist et l'historique du club actif.
 * Retourne `[data, setData]` comme `useState` pour permettre les mises à jour optimistes.
 * La logique de chargement est dans `loadClubData` (fonction pure testable).
 */
export function useClubData(
  source: DataSource,
  clubId: number,
  loading: boolean,
  tick: number,
): [ClubData | null, React.Dispatch<React.SetStateAction<ClubData | null>>] {
  const [data, setData] = useState<ClubData | null>(null)

  useEffect(() => {
    if (loading || !clubId) return
    let cancelled = false
    void loadClubData(source, clubId).then((d) => {
      if (!cancelled) setData(d)
    })
    return () => { cancelled = true }
  }, [source, clubId, loading, tick])

  const current = data?.clubId === clubId ? data : null
  return [current, setData]
}
