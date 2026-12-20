import { describe, expect, it } from 'vitest'
import { SAVE_POSITIONS, SAVE_VALUES } from './fmSave'
import { findScoutPlayer, scoutKey, type ScoutDb, type ScoutPlayer } from './scouting'

function scout(index: number, name: string, nationality = 'fr', birthYear = 2000): ScoutPlayer {
  return {
    index, name, birth: { day: 100, year: birthYear }, nationality,
    positions: Uint8Array.from(SAVE_POSITIONS, (p) => (p === 'ST' ? 20 : 1)),
    values: Uint8Array.from(SAVE_VALUES, () => 50), club: -1, owner: -1, contractEnd: null, wage: null, value: null,
    avgRating: null, ratedMatches: 0, stats: null, ca: null, pa: null,
  }
}

function database(players: ScoutPlayer[]): ScoutDb {
  return {
    refreshedAt: new Date(0), savePath: '', gameDate: { day: 100, year: 2026 }, leagues: [], clubs: [], players,
  }
}

const today = { day: 100, year: 2026 }

describe('findScoutPlayer', () => {
  it('retrouve d’abord l’identité exacte de l’historique, même si le nom ou l’âge a changé', () => {
    const expected = scout(0, 'Ancien nom')
    const db = database([expected, scout(1, 'Autre')])
    expect(findScoutPlayer(db, { name: 'Nouveau nom', nationality: 'fr', age: 99 }, new Set([scoutKey(expected)]), today)).toBe(expected)
  })

  it('utilise ensuite nom normalisé, nationalité et âge', () => {
    const expected = scout(0, 'Javi López', 'es')
    const db = database([expected, scout(1, 'Autre', 'es')])
    expect(findScoutPlayer(db, { name: ' javi lopez ', nationality: 'es', age: 26 }, new Set(), today)).toBe(expected)
  })

  it('ne choisit pas au hasard entre plusieurs candidats identiques', () => {
    const db = database([scout(0, 'Jean'), scout(1, 'Jean')])
    expect(findScoutPlayer(db, { name: 'Jean', nationality: 'fr', age: 26 }, new Set(), today)).toBeNull()
  })

  it('renvoie null sans correspondance', () => {
    const db = database([scout(0, 'Jean')])
    expect(findScoutPlayer(db, { name: 'Jean', nationality: 'fr', age: 25 }, new Set(), today)).toBeNull()
  })
})
