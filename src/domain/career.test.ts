import { describe, expect, it } from 'vitest'
import { careerSeasons, seasonLabel, seasonStartOf } from './career'
import type { HistoryEntry, Snapshot } from './history'
import type { SeasonStats } from './scouting'

function snap(over: Partial<Snapshot> = {}): Snapshot {
  return {
    age: 20, attributes: {}, positions: {}, ca: null, pa: null, value: null, wage: null,
    avgRating: null, ratedMatches: null, club: '', minutes: null, goals: null, assists: null, ...over,
  }
}

const entry = (gameDate: string, data: Partial<Snapshot> = {}): HistoryEntry => ({ subject: 'x', gameDate, playerId: null, data: snap(data) })

function stats(over: Partial<SeasonStats> = {}): SeasonStats {
  return {
    minutes: 900, starts: 10, subs: 2, goals: 5, assists: 3, pom: 1, passes: 400, passesDone: 350,
    tackles: 20, tacklesWon: 12, dribbles: 15, shots: 30, shotsOnTarget: 12, xg: 4.5, xa: 2.5, extended: true,
    fouls: 8, fouled: 10, aerials: 12, aerialsWon: 6, offsides: 2, crosses: 5, crossesDone: 2, saves: 0, conceded: 0, ...over,
  }
}

describe('carrière par saison', () => {
  it('situe une date dans sa saison (changement au 1er juillet)', () => {
    expect(seasonStartOf('2027-06-30')).toBe('2026-07-01')
    expect(seasonStartOf('2027-07-01')).toBe('2027-07-01')
    expect(seasonStartOf('2027-01-15')).toBe('2026-07-01')
    expect(seasonStartOf('2026-07-01')).toBe('2026-07-01')
    expect(seasonLabel('2026-07-01')).toBe('2026/27')
    expect(seasonLabel('2027-07-01')).toBe('2027/28')
    expect(seasonLabel('2099-07-01')).toBe('2099/00')
  })

  it('groupe les instantanés par saison, de la plus récente à la plus ancienne', () => {
    const h = [
      entry('2026-08-01', { club: 'A' }),
      entry('2027-02-01', { club: 'A' }),
      entry('2027-08-01', { club: 'B' }),
      entry('2027-05-01', { club: 'A' }),
    ]
    const seasons = careerSeasons(h)
    expect(seasons.map((s) => s.label)).toEqual(['2027/28', '2026/27'])
    expect(seasons[1].first.gameDate).toBe('2026-08-01')
    expect(seasons[1].last.gameDate).toBe('2027-05-01')
    expect(careerSeasons([])).toEqual([])
  })

  it('liste les clubs de la saison dans l\'ordre chronologique, sans doublon ni club vide', () => {
    const h = [
      entry('2026-08-01', { club: 'Brentford' }),
      entry('2027-01-01', { club: '' }),
      entry('2027-02-01', { club: 'Arsenal' }),
      entry('2027-03-01', { club: 'Brentford' }),
      entry('2027-04-01', { club: 'Arsenal' }),
    ]
    expect(careerSeasons(h)[0].clubs).toEqual(['Brentford', 'Arsenal'])
    expect(careerSeasons([entry('2026-08-01')])[0].clubs).toEqual([])
  })

  it('lit les stats sur le dernier instantané de la saison qui les connaît', () => {
    const h = [
      entry('2026-08-01', { stats: stats({ minutes: 300, goals: 1 }), minutes: 300, goals: 1 }),
      entry('2027-05-01', { stats: stats({ minutes: 2400, goals: 12 }), minutes: 2400, goals: 12, avgRating: 7.2, ratedMatches: 30 }),
      entry('2027-06-01', { minutes: 2500 }),
    ]
    const s = careerSeasons(h)[0]
    expect(s.ref.gameDate).toBe('2027-05-01')
    expect(s.last.gameDate).toBe('2027-06-01')
    expect(s.stats?.minutes).toBe(2400)
    expect(s.stats?.goals).toBe(12)
    expect(s.ref.data.avgRating).toBe(7.2)
  })

  it('retombe sur les minutes puis sur le dernier instantané quand les stats manquent', () => {
    const withMinutes = careerSeasons([
      entry('2026-08-01', { minutes: 100 }),
      entry('2027-05-01', { minutes: 1500, goals: 4 }),
      entry('2027-06-01', {}),
    ])[0]
    expect(withMinutes.ref.gameDate).toBe('2027-05-01')
    expect(withMinutes.stats).toBeNull()
    const bare = careerSeasons([entry('2026-08-01', { club: 'A' }), entry('2027-06-01', { club: 'B' })])[0]
    expect(bare.ref.gameDate).toBe('2027-06-01')
    expect(bare.stats).toBeNull()
  })

  it('sépare les saisons même sans stats (changement de club en été)', () => {
    const h = [
      entry('2027-06-15', { club: 'A', minutes: 2000 }),
      entry('2027-07-05', { club: 'B', minutes: 0 }),
    ]
    const seasons = careerSeasons(h)
    expect(seasons.map((s) => [s.label, s.clubs])).toEqual([['2027/28', ['B']], ['2026/27', ['A']]])
  })
})
