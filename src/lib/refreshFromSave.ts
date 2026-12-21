import { refreshScouting, savePlayers, scanSave } from '@/data/fmSave'
import { pickSaveClub, planSaveImport, todayGameDate, type GameDate } from '@/domain/fmSave'
import { normalizeSavePath } from '@/domain/saves'
import type { Club, NewPlayer, Player, SaveFile } from '@/domain/types'
import type { ImportedPlayer } from './history'
import { lastSavePath } from './saveLink'

export interface RefreshResult {
  saveId: number
  path: string
  clubName: string
  created: number
  updated: number
  /** Joueurs de l'application supprimés car ils ne sont plus dans l'effectif de la sauvegarde. */
  removed: number
  /** Joueurs de l'application qui ne sont plus dans l'effectif de la sauvegarde et ont été conservés. */
  missing: number
  /** Joueurs de la base de scouting. */
  scouted: number
  /** Date du jeu de la sauvegarde et joueurs importés (pour l'historique). */
  gameDate: GameDate
  imported: ImportedPlayer[]
}

/**
 * Relit la sauvegarde associée au club actif : met à jour son effectif (nouveaux joueurs créés,
 * joueurs connus mis à jour) puis la base de scouting de cette sauvegarde. `pick` demande le fichier s'il n'est pas connu.
 */
export async function refreshFromSave(
  club: Club,
  save: SaveFile | null,
  players: Player[],
  storePlayers: (list: NewPlayer[]) => Promise<Player[]>,
  pick: (defaultPath?: string) => Promise<string | null>,
  linkClub: (path: string, saveClubId: number) => Promise<SaveFile>,
  removePlayers: (ids: number[]) => Promise<void>,
  confirmRemoval: (gone: Player[]) => Promise<boolean>,
): Promise<RefreshResult | null> {
  const path = save?.path ?? (await pick(lastSavePath()))
  if (!path) return null
  const summary = await scanSave(path)
  const sameSave = save !== null && normalizeSavePath(save.path) === normalizeSavePath(path)
  const saveClub = pickSaveClub(summary, club.name, sameSave ? club.saveClubId : null)
  if (!saveClub) throw new Error('club introuvable dans la sauvegarde')
  const gameDate = summary.gameDate ?? todayGameDate()
  const plan = planSaveImport(await savePlayers(path, saveClub.id), players, club, gameDate)
  const saved = await storePlayers(plan.actions.map((a) => a.player))
  const imported: ImportedPlayer[] = plan.actions.map((a, i) => ({ source: a.source, playerId: saved[i].id }))
  // Joueurs partis (vendus, fin de contrat…) : supprimés après confirmation, sinon laissés tels quels.
  let removed = 0
  if (plan.missing.length > 0 && (await confirmRemoval(plan.missing))) {
    await removePlayers(plan.missing.map((p) => p.id))
    removed = plan.missing.length
  }
  const linked = await linkClub(path, saveClub.id)
  const scouted = await refreshScouting(path, { saveId: linked.id, clubId: club.id })
  return {
    saveId: linked.id,
    path,
    clubName: saveClub.shortName || saveClub.name,
    created: plan.actions.filter((a) => a.kind === 'create').length,
    updated: plan.actions.filter((a) => a.kind === 'update').length,
    removed,
    missing: plan.missing.length - removed,
    scouted,
    gameDate,
    imported,
  }
}
