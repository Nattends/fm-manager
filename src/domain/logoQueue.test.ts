import { describe, expect, it } from 'vitest'
import { clubsToPrefetch, nextLogoJob, type LogoDemand } from './logoQueue'

describe('file des logos', () => {
  const demands = new Map<string, LogoDemand>([
    ['a', { name: 'A', count: 1, at: 1 }],
    ['b', { name: 'B', count: 2, at: 3 }],
    ['c', { name: 'C', count: 0, at: 5 }], // plus affiché
  ])
  const bulk = [{ key: 'x', name: 'X' }, { key: 'y', name: 'Y' }]

  it('cherche d’abord le logo affiché le plus récemment demandé', () => {
    expect(nextLogoJob(demands, bulk, () => false, new Set())).toEqual({ key: 'b', name: 'B', bulk: false })
    expect(nextLogoJob(demands, bulk, (k) => k === 'b', new Set())).toEqual({ key: 'a', name: 'A', bulk: false })
    expect(nextLogoJob(demands, bulk, () => false, new Set(['b']))).toEqual({ key: 'a', name: 'A', bulk: false })
  })

  it('dans un même lot, suit l’ordre d’affichage', () => {
    const batch = new Map<string, LogoDemand>([
      ['old', { name: 'Old', count: 1, at: 1 }],
      ['top', { name: 'Top', count: 1, at: 2 }],
      ['bottom', { name: 'Bottom', count: 1, at: 2 }],
    ])
    expect(nextLogoJob(batch, [], () => false, new Set())?.key).toBe('top')
    expect(nextLogoJob(batch, [], (k) => k === 'top', new Set())?.key).toBe('bottom')
  })

  it('puis les clubs du téléchargement complet, sans ceux déjà en cache ou tentés', () => {
    expect(nextLogoJob(demands, bulk, (k) => k === 'a' || k === 'b', new Set())).toEqual({ key: 'x', name: 'X', bulk: true })
    expect(nextLogoJob(new Map(), bulk, (k) => k === 'x', new Set())).toEqual({ key: 'y', name: 'Y', bulk: true })
    expect(nextLogoJob(new Map(), bulk, () => false, new Set(['x', 'y']))).toBeNull()
  })

  it('liste les clubs qui ont des joueurs, du plus fourni au moins fourni, sans doublon', () => {
    const clubs = [{ name: 'Empty' }, { name: 'Atlético Madrid' }, { name: 'Girona' }, { name: 'atletico  madrid' }, { name: ' ' }]
    const players = [{ club: 2 }, { club: 1 }, { club: 2 }, { club: 3 }, { club: -1 }, { club: 4 }, { club: 9 }]
    expect(clubsToPrefetch(clubs, players).map((c) => c.name)).toEqual(['Girona', 'Atlético Madrid'])
  })
})
