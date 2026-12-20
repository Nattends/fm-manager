import { describe, expect, it } from 'vitest'
import { compareNullable, toggleSort } from './tableSort'

describe('compareNullable', () => {
  it('trie les nombres en croissant et décroissant', () => {
    const values = [10, 2, 100, -5, 0, 2.5]
    expect([...values].sort((a, b) => compareNullable(a, b, false))).toEqual([-5, 0, 2, 2.5, 10, 100])
    expect([...values].sort((a, b) => compareNullable(a, b, true))).toEqual([100, 10, 2.5, 2, 0, -5])
  })

  it('trie les chaînes avec localeCompare insensible à la casse et aux accents', () => {
    const names = ['zéro', 'Éric', 'alice', 'bravo', 'albert']
    expect([...names].sort((a, b) => compareNullable(a, b, false))).toEqual(['albert', 'alice', 'bravo', 'Éric', 'zéro'])
    expect([...names].sort((a, b) => compareNullable(a, b, true))).toEqual(['zéro', 'Éric', 'bravo', 'alice', 'albert'])
    expect(compareNullable('éclair', 'Eclair', false)).toBe(0)
    expect(compareNullable('éclair', 'Eclair', true)).toBe(0)
  })

  it('place toujours null, undefined, NaN et chaîne vide en dernier en croissant', () => {
    const nums: (number | null | undefined)[] = [null, 3, undefined, Number.NaN, 1, 2]
    const sorted = [...nums].sort((a, b) => compareNullable(a, b, false))
    expect(sorted.slice(0, 3)).toEqual([1, 2, 3])
    // Array.prototype.sort place toujours undefined à la toute fin sans appeler le comparateur
    expect(sorted.slice(3)).toEqual([null, Number.NaN, undefined])

    const strs: (string | null | undefined)[] = ['', 'b', null, 'a', undefined]
    const sortedStrs = [...strs].sort((a, b) => compareNullable(a, b, false))
    expect(sortedStrs.slice(0, 2)).toEqual(['a', 'b'])
    expect(sortedStrs.slice(2)).toEqual(['', null, undefined])
  })

  it('place toujours null, undefined, NaN et chaîne vide en dernier en décroissant', () => {
    const nums: (number | null | undefined)[] = [null, 1, undefined, Number.NaN, 3, 2]
    const sorted = [...nums].sort((a, b) => compareNullable(a, b, true))
    expect(sorted.slice(0, 3)).toEqual([3, 2, 1])
    expect(sorted.slice(3)).toEqual([null, Number.NaN, undefined])

    const strs: (string | null | undefined)[] = ['', 'a', null, 'b', undefined]
    const sortedStrs = [...strs].sort((a, b) => compareNullable(a, b, true))
    expect(sortedStrs.slice(0, 2)).toEqual(['b', 'a'])
    expect(sortedStrs.slice(2)).toEqual(['', null, undefined])
  })

  it('considère deux valeurs manquantes comme équivalentes', () => {
    expect(compareNullable(null, undefined, false)).toBe(0)
    expect(compareNullable(Number.NaN, '', true)).toBe(0)
    expect(compareNullable(null, null, true)).toBe(0)
  })
})

describe('toggleSort', () => {
  const defaultDesc = (k: 'name' | 'rating' | 'age') => k === 'rating'

  it('inverse le sens quand on reclique sur la colonne active', () => {
    expect(toggleSort({ key: 'rating', desc: true }, 'rating', defaultDesc)).toEqual({ key: 'rating', desc: false })
    expect(toggleSort({ key: 'rating', desc: false }, 'rating', defaultDesc)).toEqual({ key: 'rating', desc: true })
  })

  it('utilise le sens par défaut quand on clique sur une autre colonne', () => {
    expect(toggleSort({ key: 'rating', desc: false }, 'name', defaultDesc)).toEqual({ key: 'name', desc: false })
    expect(toggleSort({ key: 'name', desc: false }, 'rating', defaultDesc)).toEqual({ key: 'rating', desc: true })
    expect(toggleSort({ key: 'rating', desc: true }, 'age', defaultDesc)).toEqual({ key: 'age', desc: false })
  })
})
