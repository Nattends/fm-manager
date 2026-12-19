import { describe, expect, it } from 'vitest'
import {
  archiveScopeKey, clubsInSave, defaultSaveName, findSaveByPath, groupClubsBySave, normalizeSavePath, saveFileName, saveForClub,
} from './saves'
import type { Club, SaveFile } from './types'

const SAVES: SaveFile[] = [
  { id: 1, name: 'Save N°1', path: 'C:\\Users\\natha\\Documents\\FM27\\games\\save1.fm' },
  { id: 2, name: 'Save N°2', path: 'C:\\Users\\natha\\Documents\\FM27\\games\\save2.fm' },
]

const CLUBS: Club[] = [
  { id: 10, name: 'Real Sociedad', saveId: 1, saveClubId: 100 },
  { id: 11, name: 'RB Leipzig', saveId: 1, saveClubId: 200 },
  { id: 12, name: 'Arsenal', saveId: 2, saveClubId: 300 },
  { id: 13, name: 'Test FC', saveId: null, saveClubId: null },
]

describe('saves', () => {
  it('normalise les chemins de sauvegarde (casse et séparateurs)', () => {
    expect(normalizeSavePath('C:\\Games\\Save1.FM')).toBe('c:/games/save1.fm')
    expect(normalizeSavePath('  c:/games/save1.fm  ')).toBe('c:/games/save1.fm')
  })

  it('extrait le nom de fichier et le nom par défaut sans .fm', () => {
    expect(saveFileName('C:\\FM\\games\\Real Sociedad.fm')).toBe('Real Sociedad.fm')
    expect(defaultSaveName('C:\\FM\\games\\Real Sociedad.fm')).toBe('Real Sociedad')
    expect(defaultSaveName('/home/user/career.FM')).toBe('career')
  })

  it('retrouve une sauvegarde par son chemin sans tenir compte de la casse ni des séparateurs', () => {
    expect(findSaveByPath(SAVES, 'c:/users/natha/documents/fm27/games/SAVE1.fm')?.id).toBe(1)
    expect(findSaveByPath(SAVES, 'C:\\other.fm')).toBeUndefined()
    expect(findSaveByPath(SAVES, '   ')).toBeUndefined()
  })

  it('associe un club à sa sauvegarde et liste les clubs d’une sauvegarde', () => {
    expect(saveForClub(CLUBS[0], SAVES)?.name).toBe('Save N°1')
    expect(saveForClub(CLUBS[3], SAVES)).toBeNull()
    expect(saveForClub({ saveId: 999 }, SAVES)).toBeNull()
    expect(clubsInSave(CLUBS, 1).map((c) => c.name)).toEqual(['Real Sociedad', 'RB Leipzig'])
  })

  it('regroupe les clubs par sauvegarde, avec les clubs indépendants à la fin', () => {
    const groups = groupClubsBySave(CLUBS, SAVES)
    expect(groups.map((g) => ({ save: g.save?.name ?? null, clubs: g.clubs.map((c) => c.name) }))).toEqual([
      { save: 'Save N°1', clubs: ['Real Sociedad', 'RB Leipzig'] },
      { save: 'Save N°2', clubs: ['Arsenal'] },
      { save: null, clubs: ['Test FC'] },
    ])
  })

  it('peut inclure ou masquer les sauvegardes sans club et traite un saveId orphelin comme non relié', () => {
    const emptySave: SaveFile = { id: 3, name: 'Vide', path: 'C:\\vide.fm' }
    const orphan: Club = { id: 14, name: 'Orphelin', saveId: 99, saveClubId: null }
    expect(groupClubsBySave([CLUBS[0], orphan], [...SAVES, emptySave], true).map((g) => g.save?.id ?? null)).toEqual([1, 2, 3, null])
    expect(groupClubsBySave([CLUBS[0], orphan], [...SAVES, emptySave], false).map((g) => g.save?.id ?? null)).toEqual([1, null])
  })

  it('partage la clé d’archive entre les clubs d’une même sauvegarde', () => {
    expect(archiveScopeKey(1, 10)).toBe('save:1')
    expect(archiveScopeKey(1, 11)).toBe('save:1')
    expect(archiveScopeKey(null, 13)).toBe('club:13')
  })
})
