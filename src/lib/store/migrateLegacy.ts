import type { DataSource } from '@/data/dataSource'
import { migrateSaveData } from '@/data/fmSave'
import { defaultSaveName, findSaveByPath, normalizeSavePath } from '@/domain/saves'
import type { Club, SaveFile } from '@/domain/types'
import {
  clearLegacySaveLink, clearLegacySaveStamp, getSaveStamp, readLegacySaveLink, readLegacySaveStamp, setSaveStamp,
} from '@/lib/saveLink'

/**
 * Migre les anciens liens `fmSave.link.<clubId>` stockés dans localStorage vers la table `saves` de SQLite.
 * Regroupe par chemin normalisé pour réunir sous la même sauvegarde les clubs d'une même carrière.
 */
export async function migrateLegacyLinks(
  source: DataSource,
  saves: SaveFile[],
  clubs: Club[],
): Promise<{ saves: SaveFile[]; clubs: Club[] }> {
  const pending: { club: Club; path: string; saveClubId: number | null }[] = []
  for (const club of clubs) {
    if (club.saveId != null) continue
    const legacy = readLegacySaveLink(club.id)
    if (legacy) pending.push({ club, path: legacy.path, saveClubId: legacy.saveClubId })
  }
  if (!pending.length) return { saves, clubs }

  const nextSaves = [...saves]
  const nextClubs = [...clubs]
  const byNorm = new Map<string, { save: SaveFile; clubIds: number[] }>()

  for (const item of pending) {
    const norm = normalizeSavePath(item.path)
    let entry = byNorm.get(norm)
    if (!entry) {
      let save = findSaveByPath(nextSaves, item.path)
      if (!save) {
        save = await source.saveSaveFile({ name: defaultSaveName(item.path), path: item.path })
        nextSaves.push(save)
      }
      entry = { save, clubIds: [] }
      byNorm.set(norm, entry)
    }
    const updated = await source.saveClub({
      id: item.club.id,
      name: item.club.name,
      saveId: entry.save.id,
      saveClubId: item.saveClubId,
    })
    const idx = nextClubs.findIndex((c) => c.id === updated.id)
    if (idx !== -1) nextClubs[idx] = updated
    entry.clubIds.push(item.club.id)

    const oldStamp = readLegacySaveStamp(item.club.id, item.path)
    if (oldStamp && !getSaveStamp(entry.save.id, entry.save.path)) {
      setSaveStamp(entry.save.id, entry.save.path, oldStamp)
    }
    clearLegacySaveLink(item.club.id)
    clearLegacySaveStamp(item.club.id)
  }

  for (const { save, clubIds } of byNorm.values()) {
    await migrateSaveData(save.id, save.path, clubIds).catch((e) => console.warn('Migration des données de sauvegarde', e))
  }
  return { saves: nextSaves, clubs: nextClubs }
}
