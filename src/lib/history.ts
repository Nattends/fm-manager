import { loadScouting } from '@/data/fmSave'
import type { GameDate, SavePlayer } from '@/domain/fmSave'
import { historyDate, saveSubject, snapshotFromSave, snapshotFromScout, type HistoryEntry } from '@/domain/history'
import { scoutKey } from '@/domain/scouting'

export interface ImportedPlayer {
  source: SavePlayer
  playerId: number
}

export interface RecordResult {
  /** Instantanés enregistrés (effectif et shortlist). */
  recorded: number
  /** Noms des joueurs retirés de la shortlist car ils sont arrivés dans l'effectif. */
  recruited: string[]
}

/**
 * Après la lecture d'une sauvegarde : instantané de l'effectif et des joueurs de la shortlist (d'après la base de
 * scouting, si elle vient d'être relue) à la date du jeu, et retrait de la shortlist des joueurs désormais dans l'effectif.
 */
export async function recordSaveImport(opts: {
  clubId: number
  saveId: number | null
  clubName: string
  gameDate: GameDate
  imported: ImportedPlayer[]
  shortlist: ReadonlySet<string>
  withScouting: boolean
  recordHistory: (clubId: number, entries: HistoryEntry[]) => Promise<void>
  unshortlist: (keys: string[]) => Promise<void>
}): Promise<RecordResult> {
  const date = historyDate(opts.gameDate)
  const entries: HistoryEntry[] = opts.imported.map(({ source, playerId }) => ({
    subject: saveSubject(source), playerId, gameDate: date, data: snapshotFromSave(source, opts.gameDate, opts.clubName),
  }))
  const squad = new Map(entries.map((e, i) => [e.subject, opts.imported[i].source.name]))
  const recruitedKeys = [...opts.shortlist].filter((k) => squad.has(k))
  const followed = new Set([...opts.shortlist].filter((k) => !squad.has(k)))
  if (opts.withScouting && followed.size) {
    try {
      const db = await loadScouting(opts.saveId)
      if (db) {
        for (const p of db.players) {
          const key = scoutKey(p)
          if (followed.has(key)) entries.push({ subject: key, playerId: null, gameDate: date, data: snapshotFromScout(p, db, opts.gameDate) })
        }
      }
    } catch (e) {
      console.warn('Historique de la shortlist', e)
    }
  }
  await opts.recordHistory(opts.clubId, entries)
  await opts.unshortlist(recruitedKeys)
  return { recorded: entries.length, recruited: recruitedKeys.map((k) => squad.get(k)!) }
}
