import { describe, expect, it } from 'vitest'
import { findScout, findScoutClub, scoutClubRef, scoutKey, type ScoutDb, type ScoutPlayer } from './scouting'

const player = (index: number, name: string) => ({ index, name, birth: { day: 10, year: 2005 }, nationality: 'fr' }) as ScoutPlayer
const dbOf = (names: string[], clubs: [string, string][]) => ({
  players: names.map((n, i) => player(i, n)),
  clubs: clubs.map(([name, nation]) => ({ name, nation, league: -1 })),
}) as unknown as ScoutDb

describe('références gardées d’une lecture de la base à l’autre', () => {
  const before = dbOf(['Ana', 'Bob'], [['Everton', 'gb-eng'], ['Everton', 'cl']])
  const after = dbOf(['Zoe', 'Ana', 'Bob'], [['Zulia', 've'], ['Everton', 'gb-eng'], ['Everton', 'cl']])

  it('retrouve un joueur dont l’index a changé, null s’il a disparu', () => {
    const ref = { index: 1, key: scoutKey(before.players[1]) }
    expect(findScout(before, ref)?.index).toBe(1)
    expect(findScout(after, ref)?.index).toBe(2)
    expect(findScout(dbOf(['Ana'], []), ref)).toBeNull()
    expect(findScout(after, null)).toBeNull()
  })

  it('distingue deux clubs homonymes par leur pays', () => {
    const ref = scoutClubRef(before, 1)
    expect(findScoutClub(before, ref)).toBe(1)
    expect(findScoutClub(after, ref)).toBe(2)
    expect(findScoutClub(dbOf([], [['Everton', 'gb-eng']]), ref)).toBeNull()
  })
})
