import { describe, expect, it } from 'vitest'
import { SAVE_POSITIONS, SAVE_VALUES } from './fmSave'
import type { ScoutDb, ScoutPlayer, SeasonStats } from './scouting'
import { comparisonLeagues, compareValues, statSampleForLeagues } from './statPercentiles'

const GK = Uint8Array.from(SAVE_POSITIONS, (p) => (p === 'GK' ? 20 : 1))
const ST = Uint8Array.from(SAVE_POSITIONS, (p) => (p === 'ST' ? 20 : 1))
const DC = Uint8Array.from(SAVE_POSITIONS, (p) => (p === 'DC' ? 20 : 1))

function stats(goals: number, minutes = 900, over: Partial<SeasonStats> = {}): SeasonStats {
  return {
    minutes, starts: 10, subs: 0, goals, assists: 0, pom: 0, passes: 0, passesDone: 0,
    tackles: 0, tacklesWon: 0, dribbles: 0, shots: 0, shotsOnTarget: 0, xg: 0, xa: 0, extended: true,
    fouls: 0, fouled: 0, aerials: 0, aerialsWon: 0, offsides: 0, crosses: 0, crossesDone: 0, saves: 0, conceded: 0, ...over,
  }
}

let next = 0
function scout(goals: number, club = 0, minutes = 900, positions = ST, over: Partial<SeasonStats> = {}): ScoutPlayer {
  const index = next++
  return {
    index, name: `J${index}`, birth: { day: 100, year: 2000 }, nationality: 'fr', positions,
    values: Uint8Array.from(SAVE_VALUES, () => 50), club, owner: -1, contractEnd: null, wage: null, value: null,
    avgRating: null, ratedMatches: 0, stats: stats(goals, minutes, over), ca: null, pa: null,
  }
}

function database(players: ScoutPlayer[], leagues = 3): ScoutDb {
  return {
    refreshedAt: new Date(0), savePath: '', gameDate: { day: 100, year: 2026 },
    leagues: Array.from({ length: leagues }, (_, i) => ({ rule: `lg_${i}`, nation: 'fr', group: 0 })),
    clubs: Array.from({ length: leagues }, (_, i) => ({ name: `Club ${i}`, nation: 'fr', league: i })),
    players,
  }
}

describe('périmètres de championnats', () => {
  it('sélectionne sa ligue, les niveaux à ±5 points hors sa ligue, ou toute la base', () => {
    const player = scout(0, 0)
    const db = database([player], 4)
    const levels = Float32Array.from([50, 55, 45, 56])
    expect(comparisonLeagues(db, player, 'league', levels)).toEqual(new Set([0]))
    expect(comparisonLeagues(db, player, 'nearby', levels)).toEqual(new Set([1, 2]))
    expect(comparisonLeagues(db, player, 'all', levels)).toBeNull()
    expect(comparisonLeagues(db, player, 'nearby', Float32Array.from([Number.NaN, 55, 45, 56]))).toEqual(new Set())
    expect(comparisonLeagues(db, scout(0, -1), 'league', levels)).toEqual(new Set())
  })
})

describe('comparaison d’une valeur', () => {
  const sorted = Float64Array.from([
    ...Array(5).fill(10), ...Array(10).fill(20), ...Array(15).fill(30),
  ])

  it('compte moins bons, égaux et meilleurs, avec les égalités pour moitié dans le percentile', () => {
    expect(compareValues(sorted, 20)).toEqual({ worse: 5, equal: 10, better: 15, total: 30, percentile: 33 })
    expect(compareValues(sorted, 20, true)).toEqual({ worse: 15, equal: 10, better: 5, total: 30, percentile: 67 })
  })

  it('refuse une valeur inconnue ou un échantillon trop petit', () => {
    expect(compareValues(sorted, null)).toBeNull()
    expect(compareValues(sorted.slice(0, 29), 20)).toBeNull()
  })
})

describe('échantillon filtré', () => {
  it('filtre par ligue, groupe de postes et minutes, puis trie les valeurs', () => {
    const db = database([
      scout(10, 0), scout(20, 0), scout(30, 1), scout(40, 1, 899), scout(50, 0, 900, DC), scout(0, 2),
    ])
    expect([...statSampleForLeagues(db, 'goals90', 'att', new Set([0]))]).toEqual([1, 2])
    expect([...statSampleForLeagues(db, 'goals90', 'att', new Set([1]))]).toEqual([3])
    expect([...statSampleForLeagues(db, 'goals90', 'att', null)]).toEqual([0, 1, 2, 3])
    expect(statSampleForLeagues(db, 'goals90', 'att', new Set())).toHaveLength(0)
  })

  it('ne mélange jamais les gardiens et les joueurs de champ', () => {
    const keepers = Array.from({ length: 30 }, (_, i) => scout(0, 0, 900, GK, {
      passes: 100 + i, passesDone: 80, saves: 20, conceded: i + 1, shots: 0,
    }))
    const outfield = scout(0, 0, 900, ST, {
      passes: 1000, passesDone: 1000, saves: 999, conceded: 0, shots: 50,
    })
    const db = database([...keepers, outfield])
    expect(statSampleForLeagues(db, 'savePct', 'gk', null)).toHaveLength(30)
    expect(statSampleForLeagues(db, 'savePct', 'att', null)).toHaveLength(0)
    const keeperPasses = [...statSampleForLeagues(db, 'passes90', 'gk', null)]
    expect(keeperPasses).toHaveLength(30)
    expect(Math.max(...keeperPasses)).toBeCloseTo(12.9)
    expect([...statSampleForLeagues(db, 'passes90', 'att', null)]).toEqual([100])
  })
})
