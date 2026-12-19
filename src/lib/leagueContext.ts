import { loadScouting } from '@/data/fmSave'
import { clubLeague, leagueLabel, leagueLevels } from '@/domain/leagues'
import { clubLevels, squadClubIndex } from '@/domain/moneyball'
import type { LeagueContext } from '@/domain/tacticInstructions'
import { classifyLeagueTier } from '@/domain/tacticOptimizer'
import type { Player, RoleDefinition } from '@/domain/types'
import { computeBestScores } from './fastRating'
import { clubScores } from './moneyballCache'
import { getMoneyballSettings } from './scoringParams'

/**
 * Calcule le niveau du club actif par rapport à son championnat depuis la base de scouting
 * (calcul Rust rapide si disponible, sinon TypeScript). Renvoie null sans base ou sans championnat connu.
 */
export async function resolveLeagueContext(
  players: Player[],
  roles: RoleDefinition[],
  saveId: number | null = null,
): Promise<LeagueContext | null> {
  try {
    const db = await loadScouting(saveId)
    if (!db || db.players.length === 0) return null
    const ownClub = squadClubIndex(db, players)
    if (ownClub < 0) return null
    const leagueIdx = clubLeague(db, ownClub)
    if (leagueIdx < 0) return null

    const bestRoles = roles.filter((r) => r.phase !== 'oop')
    await computeBestScores(db, bestRoles)
    const { scores } = clubScores(db, bestRoles)
    const params = getMoneyballSettings()
    const levels = clubLevels(db, scores, params.clubTop, params.clubMinPlayers)
    const lLevels = leagueLevels(db, levels)
    const ownLevel = levels[ownClub]
    const leagueLevel = lLevels[leagueIdx]
    if (ownLevel === undefined || leagueLevel === undefined || Number.isNaN(ownLevel) || Number.isNaN(leagueLevel)) {
      return null
    }
    const delta = Math.round((ownLevel - leagueLevel) * 10) / 10
    return {
      leagueName: leagueLabel(db.leagues[leagueIdx]) || 'League',
      ownLevel: Math.round(ownLevel * 10) / 10,
      leagueLevel: Math.round(leagueLevel * 10) / 10,
      delta,
      tier: classifyLeagueTier(delta),
    }
  } catch {
    return null
  }
}
