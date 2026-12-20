import { describe, expect, it } from 'vitest'
import type { Player } from '@/domain/types'
import { findNextPhotoCandidate, photoAttemptKey } from './photoQueueLogic'

/** Fabrique un joueur de test avec les champs minimaux. */
function makePlayer(overrides: Partial<Player> = {}): Player {
  return {
    id: 1,
    name: 'Test Player',
    age: 25,
    nationality: 'fr',
    clubId: 1,
    club: '',
    onLoan: false,
    foot: 'right',
    positions: {},
    caStars: 3,
    paStars: 4,
    contractEnd: null,
    wage: null,
    value: null,
    status: 'key',
    notes: '',
    attributes: {},
    photo: null,
    photoLookup: null,
    ...overrides,
  }
}

describe('photoAttemptKey', () => {
  it('génère une clé unique id:nom', () => {
    expect(photoAttemptKey(42, 'John Doe')).toBe('42:John Doe')
  })

  it('distingue deux joueurs avec le même nom', () => {
    expect(photoAttemptKey(1, 'John Doe')).not.toBe(photoAttemptKey(2, 'John Doe'))
  })
})

describe('findNextPhotoCandidate', () => {
  it('retourne undefined quand la liste est vide', () => {
    expect(findNextPhotoCandidate([], new Set())).toBeUndefined()
  })

  it('retourne undefined quand tous les joueurs ont déjà leur photo', () => {
    const players = [
      makePlayer({ id: 1, name: 'A', photoLookup: 'A' }),
      makePlayer({ id: 2, name: 'B', photoLookup: 'B' }),
    ]
    expect(findNextPhotoCandidate(players, new Set())).toBeUndefined()
  })

  it('trouve un joueur jamais cherché (photoLookup null)', () => {
    const players = [
      makePlayer({ id: 1, name: 'A', photoLookup: 'A' }),
      makePlayer({ id: 2, name: 'B', photoLookup: null }),
    ]
    const result = findNextPhotoCandidate(players, new Set())
    expect(result?.id).toBe(2)
  })

  it('trouve un joueur dont le nom a changé (photoLookup ≠ name)', () => {
    const players = [
      makePlayer({ id: 1, name: 'New Name', photoLookup: 'Old Name' }),
    ]
    const result = findNextPhotoCandidate(players, new Set())
    expect(result?.id).toBe(1)
  })

  it('ignore les joueurs déjà tentés pendant la session', () => {
    const players = [
      makePlayer({ id: 1, name: 'A', photoLookup: null }),
      makePlayer({ id: 2, name: 'B', photoLookup: null }),
    ]
    const attempted = new Set([photoAttemptKey(1, 'A')])
    const result = findNextPhotoCandidate(players, attempted)
    expect(result?.id).toBe(2)
  })

  it('retourne undefined quand tous les candidats ont été tentés', () => {
    const players = [
      makePlayer({ id: 1, name: 'A', photoLookup: null }),
      makePlayer({ id: 2, name: 'B', photoLookup: null }),
    ]
    const attempted = new Set([photoAttemptKey(1, 'A'), photoAttemptKey(2, 'B')])
    expect(findNextPhotoCandidate(players, attempted)).toBeUndefined()
  })

  it('prend le premier joueur éligible dans l\'ordre de la liste', () => {
    const players = [
      makePlayer({ id: 3, name: 'C', photoLookup: null }),
      makePlayer({ id: 1, name: 'A', photoLookup: null }),
      makePlayer({ id: 2, name: 'B', photoLookup: null }),
    ]
    const result = findNextPhotoCandidate(players, new Set())
    expect(result?.id).toBe(3)
  })

  it('un joueur renommé peut être recherché à nouveau même si déjà tenté avec l\'ancien nom', () => {
    const players = [
      makePlayer({ id: 1, name: 'New Name', photoLookup: 'Old Name' }),
    ]
    // Déjà tenté avec l'ancien nom
    const attempted = new Set([photoAttemptKey(1, 'Old Name')])
    const result = findNextPhotoCandidate(players, attempted)
    expect(result?.id).toBe(1)
  })
})
