/** Données inventées des tests d'interface : l'effectif de démonstration, deux tactiques, un club relié à une sauvegarde. */
import { memoryDb } from '../../src/data/memoryDb'
import { DEFAULT_ROLES } from '../../src/domain/defaultRoles'
import { demoSquad } from '../../src/domain/demoSquad'
import { FORMATIONS } from '../../src/domain/formations'
import { defaultTacticSlots, fillEmptySlots } from '../../src/domain/lineup'
import { syntheticScouting } from '../../src/domain/parity/syntheticDb'
import { decodeScouting, scoutKey } from '../../src/domain/scouting'

export const SCOUTING = syntheticScouting()
export const SCOUT_DB = decodeScouting(SCOUTING)!
export const SAVE_PATH = 'C:/Games/Career.fm'

export async function filledDb() {
  const env = memoryDb()
  const { source } = env
  const save = await source.saveSaveFile({ name: 'Career', path: SAVE_PATH })
  const [club] = await source.listClubs()
  await source.saveClub({ ...club, name: 'FC Parité', saveId: save.id, saveClubId: 1 })
  // photos retirées : rien ne doit être cherché sur le réseau
  const players = await source.savePlayers(demoSquad().map((p) => ({ ...p, clubId: club.id })))
  for (const p of players) await source.setPlayerPhoto(p.id, null, p.name)
  for (const [i, formation] of FORMATIONS.slice(0, 2).entries()) {
    const slots = defaultTacticSlots(formation)
    await source.saveTactic({
      clubId: club.id, name: `Tactic ${i + 1}`, formation: formation.id, notes: '', excludedPlayerIds: [],
      slots: i === 0 ? fillEmptySlots(slots, players, DEFAULT_ROLES, []) : slots,
    })
  }
  await source.setShortlisted(club.id, SCOUT_DB.players.slice(100, 103).map(scoutKey), true)
  return { ...env, club, players }
}
