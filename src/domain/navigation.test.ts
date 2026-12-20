import { describe, expect, it } from 'vitest'
import {
  DEFAULT_PAGE, mouseNavigationDirection, navigationLocationKey, pageKey, parseNavigationLocationKey, parsePage,
} from './navigation'

describe('navigation', () => {
  it('convertit les anciens identifiants de page', () => {
    expect(parsePage('scouting')).toEqual({ section: 'recruit', sub: 'scouting' })
    expect(parsePage('youth')).toEqual({ section: 'squad', sub: 'youth' })
    expect(parsePage('roles')).toEqual({ section: 'tactic', sub: 'roles' })
  })

  it('relit une page enregistrée, sinon le premier sous-onglet', () => {
    expect(parsePage('recruit/clubs')).toEqual({ section: 'recruit', sub: 'clubs' })
    expect(parsePage('recruit/nope')).toEqual({ section: 'recruit', sub: 'scouting' })
    expect(parsePage('settings')).toEqual({ section: 'settings', sub: 'general' })
  })

  it('page par défaut si rien ou inconnu', () => {
    expect(parsePage(null)).toEqual(DEFAULT_PAGE)
    expect(parsePage('foo/bar')).toEqual(DEFAULT_PAGE)
  })

  it('clé aller-retour', () => {
    expect(parsePage(pageKey({ section: 'tactic', sub: 'roles' }))).toEqual({ section: 'tactic', sub: 'roles' })
  })

  it('conserve la page et le club demandé dans une entrée d’historique', () => {
    const location = { page: parsePage('recruit/leagues'), pendingClubSquad: 'Club "A" · Ouest' }
    expect(parseNavigationLocationKey(navigationLocationKey(location))).toEqual(location)
    expect(parseNavigationLocationKey(navigationLocationKey({ ...location, pendingClubSquad: null }))).toEqual({
      ...location, pendingClubSquad: null,
    })
  })

  it('ignore les états d’historique invalides ou étrangers', () => {
    expect(parseNavigationLocationKey(null)).toBeNull()
    expect(parseNavigationLocationKey('pas du JSON')).toBeNull()
    expect(parseNavigationLocationKey(JSON.stringify(['recruit/nope', null]))).toBeNull()
    expect(parseNavigationLocationKey(JSON.stringify(['recruit/leagues']))).toBeNull()
  })

  it('associe les boutons latéraux au retour et à l’avance seulement', () => {
    expect(mouseNavigationDirection(3)).toBe(-1)
    expect(mouseNavigationDirection(4)).toBe(1)
    expect(mouseNavigationDirection(0)).toBeNull()
    expect(mouseNavigationDirection(1)).toBeNull()
    expect(mouseNavigationDirection(2)).toBeNull()
  })
})
