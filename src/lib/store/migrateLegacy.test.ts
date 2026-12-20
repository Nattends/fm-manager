import { describe, expect, it, vi, beforeEach } from 'vitest'
import type { DataSource } from '@/data/dataSource'
import type { Club, SaveFile } from '@/domain/types'
import { migrateLegacyLinks } from './migrateLegacy'

// Mock des fonctions saveLink
vi.mock('@/lib/saveLink', () => ({
  readLegacySaveLink: vi.fn(),
  readLegacySaveStamp: vi.fn(),
  getSaveStamp: vi.fn(),
  setSaveStamp: vi.fn(),
  clearLegacySaveLink: vi.fn(),
  clearLegacySaveStamp: vi.fn(),
}))

vi.mock('@/data/fmSave', () => ({
  migrateSaveData: vi.fn().mockResolvedValue(undefined),
}))

import { readLegacySaveLink, readLegacySaveStamp, getSaveStamp, setSaveStamp, clearLegacySaveLink, clearLegacySaveStamp } from '@/lib/saveLink'
import { migrateSaveData } from '@/data/fmSave'

const mockReadLegacySaveLink = vi.mocked(readLegacySaveLink)
const mockReadLegacySaveStamp = vi.mocked(readLegacySaveStamp)
const mockGetSaveStamp = vi.mocked(getSaveStamp)
const mockSetSaveStamp = vi.mocked(setSaveStamp)
const mockClearLegacySaveLink = vi.mocked(clearLegacySaveLink)
const mockClearLegacySaveStamp = vi.mocked(clearLegacySaveStamp)
const mockMigrateSaveData = vi.mocked(migrateSaveData)

function createMockSource(): DataSource {
  return {
    saveSaveFile: vi.fn().mockImplementation(async (s) => ({ id: 99, ...s })),
    saveClub: vi.fn().mockImplementation(async (c) => c),
  } as unknown as DataSource
}

describe('migrateLegacyLinks', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('retourne les données inchangées quand aucun lien legacy', async () => {
    const source = createMockSource()
    const saves: SaveFile[] = [{ id: 1, name: 'Save 1', path: '/path/to/save.fm' }]
    const clubs: Club[] = [{ id: 1, name: 'Club 1', saveId: 1, saveClubId: null }]

    mockReadLegacySaveLink.mockReturnValue(null)

    const result = await migrateLegacyLinks(source, saves, clubs)

    expect(result.saves).toEqual(saves)
    expect(result.clubs).toEqual(clubs)
    expect(source.saveSaveFile).not.toHaveBeenCalled()
  })

  it('ignore les clubs déjà liés à une sauvegarde', async () => {
    const source = createMockSource()
    const saves: SaveFile[] = []
    const clubs: Club[] = [
      { id: 1, name: 'Club 1', saveId: 1, saveClubId: null },
      { id: 2, name: 'Club 2', saveId: null, saveClubId: null },
    ]

    mockReadLegacySaveLink.mockImplementation((id) =>
      id === 2 ? { path: '/path/to/save.fm', saveClubId: 42 } : null,
    )
    mockReadLegacySaveStamp.mockReturnValue(null)
    mockGetSaveStamp.mockReturnValue(null)

    await migrateLegacyLinks(source, saves, clubs)

    // Seul le club 2 devrait être migré
    expect(mockReadLegacySaveLink).toHaveBeenCalledWith(2)
    expect(mockReadLegacySaveLink).not.toHaveBeenCalledWith(1)
    expect(source.saveSaveFile).toHaveBeenCalledTimes(1)
  })

  it('crée une sauvegarde pour un nouveau chemin', async () => {
    const source = createMockSource()
    const saves: SaveFile[] = []
    const clubs: Club[] = [{ id: 1, name: 'Club 1', saveId: null, saveClubId: null }]

    mockReadLegacySaveLink.mockReturnValue({ path: '/new/save.fm', saveClubId: 10 })
    mockReadLegacySaveStamp.mockReturnValue(null)
    mockGetSaveStamp.mockReturnValue(null)

    const result = await migrateLegacyLinks(source, saves, clubs)

    expect(source.saveSaveFile).toHaveBeenCalledWith(
      expect.objectContaining({ path: '/new/save.fm' }),
    )
    expect(result.saves).toHaveLength(1)
    expect(mockClearLegacySaveLink).toHaveBeenCalledWith(1)
    expect(mockClearLegacySaveStamp).toHaveBeenCalledWith(1)
  })

  it('réutilise une sauvegarde existante pour le même chemin', async () => {
    const source = createMockSource()
    const saves: SaveFile[] = [{ id: 5, name: 'Existing', path: '/existing/save.fm' }]
    const clubs: Club[] = [{ id: 1, name: 'Club 1', saveId: null, saveClubId: null }]

    mockReadLegacySaveLink.mockReturnValue({ path: '/existing/save.fm', saveClubId: 10 })
    mockReadLegacySaveStamp.mockReturnValue(null)
    mockGetSaveStamp.mockReturnValue(null)

    const result = await migrateLegacyLinks(source, saves, clubs)

    // Ne devrait pas créer de nouvelle sauvegarde
    expect(source.saveSaveFile).not.toHaveBeenCalled()
    expect(result.saves).toHaveLength(1)
    expect(result.saves[0].id).toBe(5)
  })

  it('regroupe plusieurs clubs sous la même sauvegarde (même chemin normalisé)', async () => {
    const source = createMockSource()
    const saves: SaveFile[] = []
    const clubs: Club[] = [
      { id: 1, name: 'Club 1', saveId: null, saveClubId: null },
      { id: 2, name: 'Club 2', saveId: null, saveClubId: null },
    ]

    mockReadLegacySaveLink.mockImplementation((id) => ({
      path: id === 1 ? '/path/to/save.fm' : '/path/to/save.fm',
      saveClubId: id * 10,
    }))
    mockReadLegacySaveStamp.mockReturnValue(null)
    mockGetSaveStamp.mockReturnValue(null)

    const result = await migrateLegacyLinks(source, saves, clubs)

    // Une seule sauvegarde créée pour les deux clubs
    expect(source.saveSaveFile).toHaveBeenCalledTimes(1)
    expect(result.saves).toHaveLength(1)
    expect(mockMigrateSaveData).toHaveBeenCalledTimes(1)
  })

  it('préserve le stamp legacy si aucun stamp existant', async () => {
    const source = createMockSource()
    const saves: SaveFile[] = []
    const clubs: Club[] = [{ id: 1, name: 'Club 1', saveId: null, saveClubId: null }]

    mockReadLegacySaveLink.mockReturnValue({ path: '/save.fm', saveClubId: 10 })
    mockReadLegacySaveStamp.mockReturnValue({ size: 1000, modified: 12345 })
    mockGetSaveStamp.mockReturnValue(null)

    await migrateLegacyLinks(source, saves, clubs)

    expect(mockSetSaveStamp).toHaveBeenCalled()
  })

  it('ne préserve pas le stamp legacy si un stamp existe déjà', async () => {
    const source = createMockSource()
    const saves: SaveFile[] = [{ id: 1, name: 'Save', path: '/save.fm' }]
    const clubs: Club[] = [{ id: 1, name: 'Club 1', saveId: null, saveClubId: null }]

    mockReadLegacySaveLink.mockReturnValue({ path: '/save.fm', saveClubId: 10 })
    mockReadLegacySaveStamp.mockReturnValue({ size: 1000, modified: 12345 })
    mockGetSaveStamp.mockReturnValue({ size: 2000, modified: 99999 })

    await migrateLegacyLinks(source, saves, clubs)

    expect(mockSetSaveStamp).not.toHaveBeenCalled()
  })
})
