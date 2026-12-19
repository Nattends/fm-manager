import { useEffect, useMemo, useState } from 'react'
import { historyOf, mergeArchived, type HistoryEntry } from '@/domain/history'
import { archiveScopeKey } from '@/domain/saves'
import { archivedOf, archiveVersion, fetchArchived, onArchiveChange } from '@/lib/scoutArchive'
import { useStore } from '@/store'

/**
 * Historique d'un joueur (par id de l'effectif et / ou identité) : instantanés enregistrés, complétés par ceux des
 * archives de la base de scouting (partagées entre tous les clubs d'une même sauvegarde).
 */
export function usePlayerHistory(match: { playerId?: number | null; subject?: string | null }): HistoryEntry[] {
  const { history, activeClub } = useStore()
  const clubId = activeClub?.id ?? null
  const saveId = activeClub?.saveId ?? null
  const { playerId = null, subject = null } = match
  const stored = useMemo(() => historyOf(history, { playerId, subject }), [history, playerId, subject])
  const subjects = useMemo(() => {
    const s = new Set(stored.map((e) => e.subject))
    if (subject) s.add(subject)
    return [...s].sort()
  }, [stored, subject])
  const subjectsKey = subjects.join('\n')
  const [archived, setArchived] = useState<{ key: string; entries: HistoryEntry[] }>({ key: '', entries: [] })
  const [tick, setTick] = useState(archiveVersion)

  useEffect(() => onArchiveChange(() => setTick(archiveVersion())), [])

  const scopeKey = clubId === null ? '' : archiveScopeKey(saveId, clubId)
  const key = `${scopeKey}#${tick}#${subjectsKey}`
  useEffect(() => {
    if (clubId === null || !subjectsKey) return
    const scope = { saveId, clubId }
    const list = subjectsKey.split('\n')
    fetchArchived(scope, list)
    let live = true
    void Promise.all(list.map((s) => archivedOf(scope, s))).then((r) => {
      if (live) setArchived({ key, entries: r.flat() })
    })
    return () => { live = false }
  }, [saveId, clubId, subjectsKey, key])

  return useMemo(
    () => (archived.key === key && archived.entries.length
      ? historyOf(mergeArchived(stored, archived.entries), { playerId, subject })
      : stored),
    [archived, key, stored, playerId, subject],
  )
}
