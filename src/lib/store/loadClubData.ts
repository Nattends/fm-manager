import type { DataSource } from '@/data/dataSource'
import type { HistoryEntry } from '@/domain/history'

export interface ClubData {
  clubId: number
  shortlist: ReadonlySet<string>
  history: HistoryEntry[]
}

/**
 * Charge la shortlist et l'historique d'un club, avec migration de l'ancienne
 * shortlist localStorage (`scouting.shortlist.<id>`) vers la base SQLite.
 * Fonction pure extraite de `useClubData` pour permettre les tests unitaires.
 */
export async function loadClubData(source: DataSource, clubId: number): Promise<ClubData> {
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
    return { clubId, shortlist: new Set(keys), history }
  } catch (e) {
    console.warn('Shortlist / historique illisibles', e)
    return { clubId, shortlist: new Set(), history: [] }
  }
}
