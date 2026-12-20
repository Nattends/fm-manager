import { describe, expect, it } from 'vitest'
import { clubSquad, groupOf, lineOfPosition, sortClubSquad } from './clubSquad'
import { SAVE_POSITIONS } from './fmSave'
import type { Position } from './positions'
import type { ScoutPlayer } from './scouting'

function player(index: number, name: string, pos: Position, over: Partial<ScoutPlayer> = {}): ScoutPlayer {
  const positions = new Uint8Array(SAVE_POSITIONS.length)
  positions[SAVE_POSITIONS.indexOf(pos)] = 20
  return {
    index, name, birth: { year: 2000, day: 100 }, nationality: 'fr', positions, values: new Uint8Array(54),
    club: 1, owner: -1, contractEnd: null, wage: null, value: null, avgRating: null, ratedMatches: 0, stats: null, ca: null, pa: null,
    ...over,
  }
}

describe('effectif d’un club', () => {
  const players = [
    player(0, 'Striker', 'ST'),
    player(1, 'Keeper', 'GK'),
    player(2, 'Back', 'DC'),
    player(3, 'Other club', 'DC', { club: 2 }),
    player(4, 'Loaned in', 'MC', { owner: 2 }),
    player(5, 'Loaned out', 'DC', { club: 3, owner: 1 }),
    player(6, 'Wing-back', 'WBL'),
    player(7, 'Back 2', 'DR'),
  ]
  const scores = Float32Array.from([70, 60, 65, 90, 55, 50, 62, 68])

  it('range chaque poste dans sa ligne', () => {
    expect(lineOfPosition('GK')).toBe('gk')
    expect(lineOfPosition('WBR')).toBe('def')
    expect(lineOfPosition('DM')).toBe('mid')
    expect(lineOfPosition('AMC')).toBe('att')
    expect(lineOfPosition(null)).toBeNull()
  })

  it('prend les joueurs du club, prêtés compris, par ligne puis par note', () => {
    const rows = clubSquad(players, 1, scores)
    expect(rows.map((r) => r.player.name)).toEqual(['Keeper', 'Back 2', 'Back', 'Wing-back', 'Loaned in', 'Striker', 'Loaned out'])
    expect(rows.find((r) => r.player.name === 'Loaned in')?.loan).toBe('in')
    const out = rows.find((r) => r.player.name === 'Loaned out')!
    expect(out.loan).toBe('out')
    expect(groupOf(out)).toBe('out')
    expect(clubSquad(players, -1, scores)).toEqual([])
  })

  it('trie par colonne, valeurs inconnues en dernier', () => {
    const rows = clubSquad([
      player(0, 'A', 'ST', { value: 5e6, birth: { year: 2001, day: 1 }, ca: 130, contractEnd: { year: 2028, day: 1 } }),
      player(1, 'B', 'GK', { value: null, birth: { year: 1995, day: 1 }, ca: null, contractEnd: null }),
      player(2, 'C', 'DC', { value: 9e6, birth: { year: 2003, day: 1 }, ca: 150, contractEnd: { year: 2027, day: 1 } }),
    ], 1, Float32Array.from([60, 70, NaN]))
    expect(sortClubSquad(rows, 'line').map((r) => r.player.name)).toEqual(['B', 'C', 'A'])
    expect(sortClubSquad(rows, 'line', true).map((r) => r.player.name)).toEqual(['A', 'C', 'B'])
    expect(sortClubSquad(rows, 'value').map((r) => r.player.name)).toEqual(['C', 'A', 'B'])
    expect(sortClubSquad(rows, 'value', false).map((r) => r.player.name)).toEqual(['A', 'C', 'B'])
    expect(sortClubSquad(rows, 'age').map((r) => r.player.name)).toEqual(['C', 'A', 'B'])
    expect(sortClubSquad(rows, 'age', true).map((r) => r.player.name)).toEqual(['B', 'A', 'C'])
    expect(sortClubSquad(rows, 'ca').map((r) => r.player.name)).toEqual(['C', 'A', 'B'])
    expect(sortClubSquad(rows, 'ca', false).map((r) => r.player.name)).toEqual(['A', 'C', 'B'])
    expect(sortClubSquad(rows, 'contract').map((r) => r.player.name)).toEqual(['C', 'A', 'B'])
    expect(sortClubSquad(rows, 'contract', true).map((r) => r.player.name)).toEqual(['A', 'C', 'B'])
    expect(sortClubSquad(rows, 'rating').map((r) => r.player.name)).toEqual(['B', 'A', 'C'])
    expect(sortClubSquad(rows, 'name', true).map((r) => r.player.name)).toEqual(['C', 'B', 'A'])
  })
})
