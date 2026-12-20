import { useEffect, useState } from 'react'
import type { DataSource } from '@/data/dataSource'
import type { HistoryEntry } from '@/domain/history'

export interface ClubData {
  clubId: number
  shortlist: ReadonlySet<string>
  history: HistoryEntry[]
}

/**
 * Charge la shortlist et l'historique du club actif, avec migration de l'ancienne
 * shortlist localStorage (`scouting.shortlist.<id>`) vers la base SQLite.
 * Retourne `[data, setData]` comme `useState` pour permettre les mises à jour optimistes.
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
    void (async () => {
      try {
        // shortlist enregistrée dans localStorage avant la v0.30 : déplacée en base
        const legacyKey = `scouting.shortlist.${clubId}`
        let legacy: string[] = []
        try {
          const raw: unknown = JSON.parse(localStorage.getItem(legacyKey) ?? '[]')
          if (Array.isArray(raw)) legacy = raw.filter((k): k is string => typeof k === 'string')
        } catch { /* stockage indisponible */ }
        if (legacy.length) {
          await source.setShortlisted(clubId, legacy, true)
          try { localStorage.removeItem(legacyKey) } catch { /* ignoré */ }
        }
        const [keys, history] = await Promise.all([source.listShortlist(clubId), source.listHistory(clubId)])
        if (!cancelled) setData({ clubId, shortlist: new Set(keys), history })
      } catch (e) {
        console.warn('Shortlist / historique illisibles', e)
        if (!cancelled) setData({ clubId, shortlist: new Set(), history: [] })
      }
    })()
    return () => { cancelled = true }
  }, [source, clubId, loading, tick])

  const current = data?.clubId === clubId ? data : null
  return [current, setData]
}
