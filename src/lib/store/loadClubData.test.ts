import { describe, expect, it, vi, beforeEach } from 'vitest'
import type { DataSource } from '@/data/dataSource'
import type { HistoryEntry } from '@/domain/history'
import { loadClubData } from './loadClubData'

// Mock localStorage pour l'environnement Node de Vitest
const store = new Map<string, string>()
const localStorageMock = {
  getItem: (key: string) => store.get(key) ?? null,
  setItem: (key: string, value: string) => { store.set(key, value) },
  removeItem: (key: string) => { store.delete(key) },
  clear: () => { store.clear() },
}
vi.stubGlobal('localStorage', localStorageMock)

function createMockSource(overrides: Partial<DataSource> = {}): DataSource {
  return {
    listShortlist: vi.fn().mockResolvedValue([]),
    listHistory: vi.fn().mockResolvedValue([]),
    setShortlisted: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  } as unknown as DataSource
}

describe('loadClubData', () => {
  beforeEach(() => {
    localStorage.clear()
    vi.clearAllMocks()
  })

  it('charge la shortlist et l\'historique depuis la source', async () => {
    const history: HistoryEntry[] = [
      {
        subject: 'player-1',
        playerId: 1,
        gameDate: '2027-04-10',
        data: {
          age: 25,
          attributes: {},
          positions: {},
          ca: 150,
          pa: 180,
          value: 1000000,
          wage: 5000,
          avgRating: 7.5,
          ratedMatches: 10,
          club: 'Club A',
          minutes: 900,
          goals: 5,
          assists: 3,
        },
      },
    ]
    const source = createMockSource({
      listShortlist: vi.fn().mockResolvedValue(['key1', 'key2']),
      listHistory: vi.fn().mockResolvedValue(history),
    })

    const result = await loadClubData(source, 42)

    expect(result.clubId).toBe(42)
    expect(result.shortlist).toEqual(new Set(['key1', 'key2']))
    expect(result.history).toEqual(history)
    expect(source.listShortlist).toHaveBeenCalledWith(42)
    expect(source.listHistory).toHaveBeenCalledWith(42)
  })

  it('retourne des collections vides quand la source est vide', async () => {
    const source = createMockSource()

    const result = await loadClubData(source, 1)

    expect(result.clubId).toBe(1)
    expect(result.shortlist.size).toBe(0)
    expect(result.history).toEqual([])
  })

  it('migre la shortlist legacy depuis localStorage', async () => {
    localStorage.setItem('scouting.shortlist.42', JSON.stringify(['legacy1', 'legacy2']))
    const source = createMockSource({
      listShortlist: vi.fn().mockResolvedValue(['legacy1', 'legacy2', 'new1']),
    })

    const result = await loadClubData(source, 42)

    // La legacy shortlist doit être migrée en base
    expect(source.setShortlisted).toHaveBeenCalledWith(42, ['legacy1', 'legacy2'], true)
    // La clé localStorage doit être supprimée
    expect(localStorage.getItem('scouting.shortlist.42')).toBeNull()
    // Le résultat doit inclure les données de la base
    expect(result.shortlist).toEqual(new Set(['legacy1', 'legacy2', 'new1']))
  })

  it('ignore les entrées localStorage invalides', async () => {
    localStorage.setItem('scouting.shortlist.42', 'not-valid-json')
    const source = createMockSource()

    const result = await loadClubData(source, 42)

    // Pas de migration tentée
    expect(source.setShortlisted).not.toHaveBeenCalled()
    // Résultat vide mais sans erreur
    expect(result.shortlist.size).toBe(0)
  })

  it('ignore les entrées localStorage non-tableau', async () => {
    localStorage.setItem('scouting.shortlist.42', JSON.stringify({ foo: 'bar' }))
    const source = createMockSource()

    const result = await loadClubData(source, 42)

    expect(source.setShortlisted).not.toHaveBeenCalled()
    expect(result.shortlist.size).toBe(0)
  })

  it('filtre les entrées non-string dans la shortlist legacy', async () => {
    localStorage.setItem('scouting.shortlist.42', JSON.stringify(['valid', 123, null, 'also-valid']))
    const source = createMockSource({
      listShortlist: vi.fn().mockResolvedValue(['valid', 'also-valid']),
    })

    await loadClubData(source, 42)

    // Seules les chaînes sont migrées
    expect(source.setShortlisted).toHaveBeenCalledWith(42, ['valid', 'also-valid'], true)
  })

  it('retourne des collections vides en cas d\'erreur de la source', async () => {
    const source = createMockSource({
      listShortlist: vi.fn().mockRejectedValue(new Error('DB error')),
      listHistory: vi.fn().mockRejectedValue(new Error('DB error')),
    })

    const result = await loadClubData(source, 42)

    expect(result.clubId).toBe(42)
    expect(result.shortlist.size).toBe(0)
    expect(result.history).toEqual([])
  })

  it('ne migrate pas quand la shortlist legacy est vide', async () => {
    localStorage.setItem('scouting.shortlist.42', JSON.stringify([]))
    const source = createMockSource()

    await loadClubData(source, 42)

    expect(source.setShortlisted).not.toHaveBeenCalled()
  })
})
