import { describe, expect, it } from 'vitest'
import { SAVE_POSITIONS, SAVE_VALUES } from './fmSave'
import { GOALKEEPER_NIGHTINGALE_STATS, NIGHTINGALE_STATS, nightingaleAxes, nightingaleWedge, polarPoint, type NightingaleStat } from './nightingale'
import type { ScoutDb, ScoutPlayer, SeasonStats } from './scouting'

const GK = Uint8Array.from(SAVE_POSITIONS, (p) => (p === 'GK' ? 20 : 1))
const ST = Uint8Array.from(SAVE_POSITIONS, (p) => (p === 'ST' ? 20 : 1))
const DC = Uint8Array.from(SAVE_POSITIONS, (p) => (p === 'DC' ? 20 : 1))

function stats(i: number): SeasonStats {
  return {
    minutes: 900, starts: 10, subs: 0, goals: i, assists: 0, pom: 0, passes: 100, passesDone: 80,
    tackles: 0, tacklesWon: 0, dribbles: i, shots: 20, shotsOnTarget: 10, xg: i / 10, xa: i, extended: true,
    fouls: 0, fouled: 0, aerials: 100, aerialsWon: i, offsides: 0, crosses: 0, crossesDone: 0, saves: 0, conceded: 0,
    npXg: i, keyPasses: i, pressuresCompleted: i * 2,
  }
}

let next = 0
function scout(i: number, club: number, positions = ST): ScoutPlayer {
  const index = next++
  return {
    index, name: `J${index}`, birth: { day: 100, year: 2000 }, nationality: 'fr', positions,
    values: Uint8Array.from(SAVE_VALUES, () => 50), club, owner: -1, contractEnd: null, wage: null, value: null,
    avgRating: null, ratedMatches: 0, stats: stats(i), ca: null, pa: null,
  }
}

function database(players: ScoutPlayer[]): ScoutDb {
  return {
    refreshedAt: new Date(0), savePath: '', gameDate: { day: 100, year: 2026 },
    leagues: [{ rule: 'lg_0', nation: 'fr', group: 0 }, { rule: 'lg_1', nation: 'fr', group: 0 }],
    clubs: [{ name: 'Club 0', nation: 'fr', league: 0 }, { name: 'Club 1', nation: 'fr', league: 1 }],
    players,
  }
}

const players = [
  ...Array.from({ length: 60 }, (_, i) => scout(i, i < 30 ? 0 : 1)),
  ...Array.from({ length: 5 }, () => scout(100, 0, DC)),
]
const db = database(players)
const target = players[29]
const axis = (stat: NightingaleStat, leagues: ReadonlySet<number> | null = new Set([0])) =>
  nightingaleAxes(db, target, 'att', leagues).find((a) => a.stat === stat)!

describe('graphique de Nightingale', () => {
  it('garde les dix axes dans l’ordre demandé', () => {
    expect(NIGHTINGALE_STATS).toEqual([
      'aerialWinPct', 'pressuresCompleted90', 'goals', 'npXg90', 'shots90',
      'shotAccuracy', 'xa90', 'keyPasses90', 'dribbles90', 'aerialsWon90',
    ])
  })

  it('calcule les valeurs brutes et les percentiles dans le groupe et la ligue', () => {
    expect(axis('aerialWinPct')).toMatchObject({ percentile: 98, sample: 30 })
    expect(axis('aerialWinPct').value).toBeCloseTo(29)
    expect(axis('pressuresCompleted90').percentile).toBe(98)
    expect(axis('pressuresCompleted90').value).toBeCloseTo(5.8)
    expect(axis('goals')).toMatchObject({ value: 29, percentile: 98, sample: 30 })
    expect(axis('npXg90').value).toBeCloseTo(2.9)
    expect(axis('npXg90').percentile).toBe(98)
    expect(axis('shots90')).toMatchObject({ value: 2, percentile: 50, sample: 30 })
    expect(axis('shotAccuracy')).toMatchObject({ value: 50, percentile: 50, sample: 30 })
    expect(axis('xa90').value).toBeCloseTo(2.9)
    expect(axis('keyPasses90').value).toBeCloseTo(2.9)
    expect(axis('dribbles90').value).toBeCloseTo(2.9)
    expect(axis('aerialsWon90').value).toBeCloseTo(2.9)
    for (const stat of NIGHTINGALE_STATS) expect(axis(stat).sample).toBe(30)
  })

  it('change le périmètre sans filtrer les défenseurs ni imposer la ligue du joueur', () => {
    expect(axis('goals', null)).toMatchObject({ percentile: 49, sample: 60 })
    expect(axis('goals', new Set([1]))).toMatchObject({ percentile: 0, sample: 30 })
    expect(axis('goals', new Set())).toMatchObject({ percentile: null, sample: 0, value: 29 })
  })

  it('garde les valeurs brutes mais pas de percentile sous 30 joueurs', () => {
    const small = database(players.slice(0, 29))
    const axes = nightingaleAxes(small, players[28], 'att', new Set([0]))
    expect(axes.every((a) => a.sample === 29 && a.percentile === null && a.value !== null)).toBe(true)
  })

  it('laisse les trois nouvelles stats inconnues dans une ancienne base', () => {
    const oldPlayers = players.slice(0, 30).map((p) => ({
      ...p,
      stats: { ...p.stats!, npXg: undefined, keyPasses: undefined, pressuresCompleted: undefined },
    }))
    const axes = nightingaleAxes(database(oldPlayers), oldPlayers[29], 'att', new Set([0]))
    for (const stat of ['npXg90', 'keyPasses90', 'pressuresCompleted90'] as const) {
      expect(axes.find((a) => a.stat === stat)).toMatchObject({ value: null, percentile: null, sample: 0 })
    }
    expect(axes.find((a) => a.stat === 'goals')).toMatchObject({ value: 29, percentile: 98, sample: 30 })
  })

  it('utilise un profil et un échantillon réservés aux gardiens', () => {
    const keepers = Array.from({ length: 30 }, (_, i) => {
      const p = scout(i, 0, GK)
      return { ...p, stats: { ...p.stats!, saves: 20, conceded: i + 1, shots: 0, shotsOnTarget: 0 } }
    })
    // Les attaquants ont des valeurs extrèmes : ils ne doivent pas changer les percentiles GK.
    const outfield = players.slice(0, 30).map((p) => ({ ...p, stats: { ...p.stats!, saves: 999, conceded: 0 } }))
    const gkDb = database([...keepers, ...outfield])
    const axes = nightingaleAxes(gkDb, keepers[0], 'gk', null)
    expect(axes.map((a) => a.stat)).toEqual(GOALKEEPER_NIGHTINGALE_STATS)
    expect(axes.find((a) => a.stat === 'savePct')).toMatchObject({ value: 20 / 21 * 100, percentile: 98, sample: 30 })
    expect(axes.find((a) => a.stat === 'saves90')).toMatchObject({ value: 2, percentile: 50, sample: 30 })
    expect(axes.find((a) => a.stat === 'conceded90')).toMatchObject({ value: 0.1, percentile: 98, sample: 30 })
    expect(axes.find((a) => a.stat === 'passes90')).toMatchObject({ value: 10, percentile: 50, sample: 30 })
    expect(axes.find((a) => a.stat === 'passPct')).toMatchObject({ value: 80, percentile: 50, sample: 30 })
  })

  it('garde les stats de gardien sans passes ni tirs et laisse les axes de passe inconnus', () => {
    const keepers = Array.from({ length: 30 }, (_, i) => {
      const p = scout(i, 0, GK)
      return { ...p, stats: { ...p.stats!, saves: 30, conceded: 10 + i, passes: 0, passesDone: 0, shots: 0, shotsOnTarget: 0 } }
    })
    const axes = nightingaleAxes(database(keepers), keepers[0], 'gk', null)
    expect(axes.find((a) => a.stat === 'savePct')).toMatchObject({ value: 75, sample: 30 })
    expect(axes.find((a) => a.stat === 'saves90')).toMatchObject({ value: 3, sample: 30 })
    expect(axes.find((a) => a.stat === 'conceded90')).toMatchObject({ value: 1, sample: 30 })
    expect(axes.find((a) => a.stat === 'passes90')).toMatchObject({ value: null, percentile: null, sample: 0 })
    expect(axes.find((a) => a.stat === 'passPct')).toMatchObject({ value: null, percentile: null, sample: 0 })
  })

  it('dessine les points et secteurs polaires dans le sens horaire', () => {
    expect(polarPoint(0, 0, 10, 0)).toEqual({ x: 0, y: -10 })
    expect(polarPoint(0, 0, 10, 90)).toEqual({ x: 10, y: 0 })
    expect(nightingaleWedge(0, 0, 10, 0, 90)).toBe('M 0 0 L 0 -10 A 10 10 0 0 1 10 0 Z')
    expect(nightingaleWedge(0, 0, 0, 0, 90)).toBe('')
  })
})
