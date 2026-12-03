import { invoke } from '@tauri-apps/api/core'
import { isoDate } from '@/domain/fmSave'
import { scoutSnapshot, type HistoryEntry } from '@/domain/history'
import { decodeScoutRecord, parseScoutKey } from '@/domain/scouting'

/**
 * Archives de la base de scouting (`scout_archive.rs`) : chaque sauvegarde lue garde tous ses joueurs, compressés par
 * rapport à la sauvegarde la plus proche. L'historique de n'importe quel joueur s'y retrouve, même s'il n'était ni dans
 * l'effectif ni dans la shortlist au moment de la lecture.
 */

interface ArchivedPlayer {
  /** Index de la requête. */
  query: number
  day: number
  year: number
  club: string
  owner: string
  record: number[]
}

export interface ArchiveInfo {
  count: number
  bytes: number
}

/** Instantanés archivés, par club de l'application et identité. */
const cache = new Map<string, Promise<HistoryEntry[]>>()
let version = 0
const listeners = new Set<() => void>()

/** Change à chaque invalidation du cache. */
export function archiveVersion(): number {
  return version
}

/** Prévient quand le cache est vidé ; renvoie la fonction de désabonnement. */
export function onArchiveChange(listener: () => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

/** Instantanés archivés déjà demandés pour une identité. */
export function archivedOf(clubId: number, subject: string): Promise<HistoryEntry[]> {
  return cache.get(`${clubId}#${subject}`) ?? Promise.resolve([])
}

/** À appeler quand les archives changent (nouvelle lecture, ancienne sauvegarde ajoutée, archives vidées). */
export function clearArchiveCache(): void {
  cache.clear()
  version++
  for (const l of listeners) l()
}

/** Ajoute une ancienne sauvegarde aux archives sans toucher à la base de scouting ; renvoie le nombre de joueurs. */
export async function archiveOldSave(path: string, clubId: number): Promise<number> {
  const n = await invoke<number>('fm_scout_archive', { path, clubId })
  clearArchiveCache()
  return n
}

export function archiveInfo(clubId: number): Promise<ArchiveInfo> {
  return invoke<ArchiveInfo>('fm_scout_archive_info', { clubId })
}

export async function clearArchives(clubId: number): Promise<void> {
  await invoke('fm_scout_archive_clear', { clubId })
  clearArchiveCache()
}

/** Instantanés archivés de chaque identité (`scoutKey`), lus en une seule passe sur les archives. */
export function fetchArchived(clubId: number, subjects: string[]): void {
  const missing = subjects.filter((s) => !cache.has(`${clubId}#${s}`))
  const queries = missing.map((s) => ({ subject: s, key: parseScoutKey(s) })).filter((q) => q.key)
  if (!queries.length) return
  const all = invoke<ArchivedPlayer[]>('fm_scout_history', {
    clubId,
    players: queries.map((q) => ({ name: q.key!.name, day: q.key!.birth.day, year: q.key!.birth.year })),
  }).then((found) => {
    const out: HistoryEntry[][] = queries.map(() => [])
    for (const a of found) {
      const q = queries[a.query]
      const p = q && decodeScoutRecord(Uint8Array.from(a.record))
      // même nom et même date de naissance : la nationalité départage les homonymes
      if (!p || p.nationality !== q.key!.nationality) continue
      const today = { day: a.day, year: a.year }
      const data = scoutSnapshot(p, a.club, today)
      out[a.query].push({ subject: q.subject, playerId: null, gameDate: isoDate(today), data })
    }
    return out
  }).catch((e) => {
    console.warn('Archives de scouting', e)
    return queries.map(() => [] as HistoryEntry[])
  })
  queries.forEach((q, i) => cache.set(`${clubId}#${q.subject}`, all.then((r) => r[i])))
}
