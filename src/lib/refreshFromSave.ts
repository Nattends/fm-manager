import { refreshScouting, savePlayers, scanSave } from '@/data/fmSave'
import { pickSaveClub, planSaveImport, todayGameDate, type GameDate } from '@/domain/fmSave'
import type { Club, NewPlayer, Player } from '@/domain/types'
import type { ImportedPlayer } from './history'
import { getSaveLink, lastSavePath, setSaveLink } from './saveLink'

export interface RefreshResult {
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
 * joueurs connus mis à jour) puis la base de scouting. `pick` demande le fichier s'il n'est pas connu.
 */
export async function refreshFromSave(
  club: Club,
  players: Player[],
  savePlayer: (p: NewPlayer) => Promise<Player>,
  pick: (defaultPath?: string) => Promise<string | null>,
  removePlayer: (id: number) => Promise<void>,
  confirmRemoval: (gone: Player[]) => Promise<boolean>,
): Promise<RefreshResult | null> {
  const link = getSaveLink(club.id)
  const path = link?.path ?? (await pick(lastSavePath()))
  if (!path) return null
  const summary = await scanSave(path)
  const saveClub = pickSaveClub(summary, club.name, link?.saveClubId)
  if (!saveClub) throw new Error('club introuvable dans la sauvegarde')
  const gameDate = summary.gameDate ?? todayGameDate()
  const plan = planSaveImport(await savePlayers(path, saveClub.id), players, club, gameDate)
  const imported: ImportedPlayer[] = []
  for (const a of plan.actions) imported.push({ source: a.source, playerId: (await savePlayer(a.player)).id })
  // Joueurs partis (vendus, fin de contrat…) : supprimés après confirmation, sinon laissés tels quels.
  let removed = 0
  if (plan.missing.length > 0 && (await confirmRemoval(plan.missing))) {
    for (const p of plan.missing) await removePlayer(p.id)
    removed = plan.missing.length
  }
  setSaveLink(club.id, { path, saveClubId: saveClub.id })
  const scouted = await refreshScouting(path, club.id)
  return {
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
