import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { isoDate } from '@/domain/fmSave'
import { scoutSnapshot, type HistoryEntry } from '@/domain/history'
import { archiveScopeKey } from '@/domain/saves'
import { decodeScoutRecord, parseScoutKey } from '@/domain/scouting'

/**
 * Archives de la base de scouting (`scout_archive.rs`) : chaque sauvegarde lue garde tous ses joueurs, compressés par
 * rapport à la sauvegarde la plus proche. Les archives sont partagées entre tous les clubs reliés à une même sauvegarde
 * (`saveId`), ou propres au club (`clubId`) s'il n'est relié à aucune sauvegarde.
 */

export interface ArchiveScope {
  saveId: number | null
  clubId: number
}

interface ArchivedPlayer {
  /** Index de la requête. */
  query: number
  day: number
  year: number
  club: string
  owner: string
  format: 'FMS8' | 'FMS9' | 'FMSA'
  record: number[]
}

export interface ArchiveInfo {
  count: number
  bytes: number
}

/** Instantanés archivés, par portée (sauvegarde ou club) et identité. */
const cache = new Map<string, Promise<HistoryEntry[]>>()
let version = 0
const listeners = new Set<() => void>()

const cacheKey = (scope: ArchiveScope, subject: string) => `${archiveScopeKey(scope.saveId, scope.clubId)}#${subject}`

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
export function archivedOf(scope: ArchiveScope, subject: string): Promise<HistoryEntry[]> {
  return cache.get(cacheKey(scope, subject)) ?? Promise.resolve([])
}

/** À appeler quand les archives changent (nouvelle lecture, ancienne sauvegarde ajoutée, archives vidées). */
export function clearArchiveCache(): void {
  cache.clear()
  version++
  for (const l of listeners) l()
}

// Après une lecture, l'archive s'écrit en arrière-plan : les fiches ouvertes la relisent quand elle est prête
if (typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window) {
  void listen<string | null>('fm-archive-done', ({ payload }) => {
    if (payload) console.warn('Archive de scouting', payload)
    clearArchiveCache()
  })
}

/** Ajoute une ancienne sauvegarde aux archives sans toucher à la base de scouting ; renvoie le nombre de joueurs. */
export async function archiveOldSave(path: string, scope: ArchiveScope): Promise<number> {
  const n = await invoke<number>('fm_scout_archive', { path, saveId: scope.saveId, clubId: scope.clubId })
  clearArchiveCache()
  return n
}

export function archiveInfo(scope: ArchiveScope): Promise<ArchiveInfo> {
  return invoke<ArchiveInfo>('fm_scout_archive_info', { saveId: scope.saveId, clubId: scope.clubId })
}

export async function clearArchives(scope: ArchiveScope): Promise<void> {
  await invoke('fm_scout_archive_clear', { saveId: scope.saveId, clubId: scope.clubId })
  clearArchiveCache()
}

/** Instantanés archivés de chaque identité (`scoutKey`), lus en une seule passe sur les archives. */
export function fetchArchived(scope: ArchiveScope, subjects: string[]): void {
  const missing = subjects.filter((s) => !cache.has(cacheKey(scope, s)))
  const queries = missing.map((s) => ({ subject: s, key: parseScoutKey(s) })).filter((q) => q.key)
  if (!queries.length) return
  const all = invoke<ArchivedPlayer[]>('fm_scout_history', {
    saveId: scope.saveId,
    clubId: scope.clubId,
    players: queries.map((q) => ({ name: q.key!.name, day: q.key!.birth.day, year: q.key!.birth.year })),
  }).then((found) => {
    const out: HistoryEntry[][] = queries.map(() => [])
    for (const a of found) {
      const q = queries[a.query]
      const p = q && decodeScoutRecord(Uint8Array.from(a.record), a.format)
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
  queries.forEach((q, i) => cache.set(cacheKey(scope, q.subject), all.then((r) => r[i])))
}
