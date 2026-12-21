import { describe, expect, it } from 'vitest'
import {
  allLeagueClubs, autoExpandLeagues, clubLeague, clubLeagueLevel, leagueClubs, leagueLabel, leagueLevels, leagueName, remapLeagues,
  leagueSearchTexts, leagueTable, searchLeaguesAndClubs, sortLeagueClubs, sortLeagues, type LeagueSearchResult,
} from './leagues'

describe('championnats', () => {
  it('donne un nom lisible aux règles du jeu', () => {
    expect(leagueName('eng_prem')).toBe('Premier')
    expect(leagueName('eng_champ')).toBe('Championship')
    expect(leagueName('eng_league_one')).toBe('League One')
    expect(leagueName('esp_second_b_group')).toBe('Second B Group')
    expect(leagueName('ita_b_20_teams')).toBe('B')
    expect(leagueName('dan_prem_3_6_euro_teams')).toBe('Premier')
    expect(leagueName('fra_national_2_region_17_teams')).toBe('National 2 Region')
    expect(leagueName('jpn_first_2026')).toBe('First')
    expect(leagueName('ned_first_no_relegation')).toBe('First')
    expect(leagueName('svk_first_4_qualifiers')).toBe('First')
    expect(leagueName('nor_second_division_2022_group_2')).toBe('Second Division Group 2')
    expect(leagueName('mex_exp_leag')).toBe('Expansion League')
    expect(leagueName('xyz')).toBe('xyz')
  })

  it('ajoute le numéro du groupe', () => {
    expect(leagueLabel({ rule: 'ita_c_division', nation: 'it', group: 2 })).toBe('C Division (2)')
    expect(leagueLabel({ rule: 'ita_a', nation: 'it', group: 0 })).toBe('A')
    expect(leagueLabel(undefined)).toBe('')
    // nom complet du jeu quand il est connu
    expect(leagueLabel({ rule: 'ita_a', nation: 'it', fullName: 'Serie A Enilive', shortName: 'Serie A', group: 0 })).toBe('Serie A Enilive')
    expect(leagueLabel({ rule: 'swe_prem', nation: 'se', fullName: '', shortName: '', group: 0 })).toBe('Premier')
    expect(leagueLabel({ rule: 'x_y', nation: 'it', fullName: 'Same', group: 2 })).toBe('Same (2)')
  })

  it('niveau = moyenne des niveaux de ses clubs connus', () => {
    const db = {
      leagues: [{ rule: 'esp_first', nation: 'es', group: 0 }, { rule: 'esp_second', nation: 'es', group: 0 }],
      clubs: [
        { name: 'A', nation: 'es', league: 0 }, { name: 'B', nation: 'es', league: 0 }, { name: 'C', nation: 'es', league: 0 },
        { name: 'D', nation: 'es', league: 0 }, { name: 'E', nation: 'es', league: 1 }, { name: 'F', nation: 'es', league: -1 },
      ],
    }
    const levels = leagueLevels(db, new Float32Array([80, 70, 60, NaN, 50, 90]))
    expect(levels[0]).toBeCloseTo(70)
    expect(levels[1]).toBeNaN() // un seul club connu
    expect(leagueLevels(db, new Float32Array([80, 70, 60, NaN, 50, 90]), 1)[1]).toBeCloseTo(50)
    expect(clubLeague(db, 4)).toBe(1)
    expect(clubLeague(db, -1)).toBe(-1)
    expect(clubLeagueLevel(db, levels, 2)).toBeCloseTo(70)
    expect(clubLeagueLevel(db, levels, 5)).toBeNaN()
  })

  it('liste les championnats à niveau connu avec taille, niveau et meilleur club, triables', () => {
    const db = {
      leagues: [{ rule: 'esp_first', nation: 'es', group: 0 }, { rule: 'esp_second', nation: 'es', group: 0 }, { rule: 'eng_prem', nation: 'gb-eng', group: 0 }],
      clubs: [
        { name: 'A', nation: 'es', league: 0 }, { name: 'B', nation: 'es', league: 0 }, { name: 'C', nation: 'es', league: 0 },
        { name: 'D', nation: 'es', league: 0 }, { name: 'E', nation: 'es', league: 1 }, { name: 'F', nation: 'es', league: -1 },
        { name: 'G', nation: 'gb-eng', league: 2 }, { name: 'H', nation: 'gb-eng', league: 2 }, { name: 'I', nation: 'gb-eng', league: 2 },
      ],
      players: [{ club: 0 }, { club: 0 }, { club: 4 }, { club: 5 }, { club: -1 }, { club: 6 }],
    }
    const levels = new Float32Array([80, 70, 60, NaN, 50, 90, 85, 75, 65])
    const rows = leagueTable(db, levels)
    // le championnat 1 (1 club noté < 3) est masqué : niveau inconnu, ni calculé ni affiché
    expect(rows.map((r) => r.league)).toEqual([0, 2])
    expect(rows[0]).toMatchObject({ label: 'First', clubs: 4, ratedClubs: 3, players: 2, bestClub: 0 })
    expect(rows[0].level).toBeCloseTo(70)
    expect(rows[0].bestClubLevel).toBeCloseTo(80)
    expect(rows[1]).toMatchObject({ label: 'Premier', clubs: 3, ratedClubs: 3, players: 1, bestClub: 6 })
    expect(rows[1].level).toBeCloseTo(75)
    expect(rows[1].bestClubLevel).toBeCloseTo(85)
    // avec minClubs = 1, le championnat 1 redevient visible (niveau 50)
    const all = leagueTable(db, levels, 1)
    expect(all.map((r) => r.league)).toEqual([0, 1, 2])
    expect(all[1].level).toBeCloseTo(50)

    expect(sortLeagues(rows, 'level').map((r) => r.league)).toEqual([2, 0])
    expect(sortLeagues(rows, 'level', false).map((r) => r.league)).toEqual([0, 2])
    expect(sortLeagues(rows, 'rank').map((r) => r.league)).toEqual([2, 0])
    expect(sortLeagues(rows, 'gap').map((r) => r.league)).toEqual([2, 0])
    expect(sortLeagues(rows, 'factor').map((r) => r.league)).toEqual([2, 0])
    expect(sortLeagues(rows, 'bonus', false).map((r) => r.league)).toEqual([0, 2])
    expect(sortLeagues(rows, 'name').map((r) => r.label)).toEqual(['First', 'Premier'])
    expect(sortLeagues(rows, 'clubs').map((r) => r.league)).toEqual([0, 2])
    expect(sortLeagues(rows, 'nation', false, (c) => (c === 'es' ? 'Spain' : 'England')).map((r) => r.league)).toEqual([2, 0])
    expect(sortLeagues(rows, 'best').map((r) => r.league)).toEqual([2, 0])
    expect(sortLeagues(rows, 'best', false).map((r) => r.league)).toEqual([0, 2])
    // meilleur club inconnu (NaN) toujours en dernier
    const withUnknownBest = [...rows, { ...rows[1], league: 3, bestClub: -1, bestClubLevel: NaN }]
    expect(sortLeagues(withUnknownBest, 'best').map((r) => r.league)).toEqual([2, 0, 3])
    expect(sortLeagues(withUnknownBest, 'best', false).map((r) => r.league)).toEqual([0, 2, 3])
  })

  it('détaille les clubs d’un championnat, triables', () => {
    const db = {
      clubs: [
        { name: 'A', nation: 'es', league: 0 }, { name: 'B', nation: 'es', league: 0 }, { name: 'C', nation: 'ad', league: 0 },
        { name: 'D', nation: 'es', league: 1 },
      ],
      players: [
        { index: 0, club: 0 }, { index: 1, club: 0 }, { index: 2, club: 1 }, { index: 3, club: 2 },
        { index: 4, club: 3 }, { index: 5, club: -1 }, { index: 6, club: 1 },
      ],
    }
    const scores = new Float32Array([60, 72, 50, NaN, 90, 99, 55])
    const rows = leagueClubs(db, 0, new Float32Array([70, 50, NaN, 80]), scores)
    expect(rows).toHaveLength(3)
    expect(rows[0]).toMatchObject({ club: 0, name: 'A', players: 2, bestPlayer: 1 })
    expect(rows[0].bestScore).toBeCloseTo(72)
    expect(rows[1]).toMatchObject({ club: 1, players: 2, bestPlayer: 6 })
    expect(rows[2]).toMatchObject({ club: 2, players: 1, bestPlayer: -1 })
    expect(rows[2].level).toBeNaN()
    expect(leagueClubs(db, -1, new Float32Array(4), scores)).toEqual([])

    expect(sortLeagueClubs(rows, 'level').map((r) => r.club)).toEqual([0, 1, 2])
    expect(sortLeagueClubs(rows, 'level', false).map((r) => r.club)).toEqual([1, 0, 2]) // inconnu toujours en dernier
    expect(sortLeagueClubs(rows, 'rank').map((r) => r.club)).toEqual([0, 1, 2])
    expect(sortLeagueClubs(rows, 'gap').map((r) => r.club)).toEqual([0, 1, 2])
    expect(sortLeagueClubs(rows, 'factor').map((r) => r.club)).toEqual([0, 1, 2])
    expect(sortLeagueClubs(rows, 'bonus', false).map((r) => r.club)).toEqual([1, 0, 2])
    expect(sortLeagueClubs(rows, 'clubs').map((r) => r.club)).toEqual([0, 1, 2])
    expect(sortLeagueClubs(rows, 'name', true).map((r) => r.name)).toEqual(['C', 'B', 'A'])
    expect(sortLeagueClubs(rows, 'players').map((r) => r.club)).toEqual([0, 1, 2])
    expect(sortLeagueClubs(rows, 'nation', false, (c) => (c === 'es' ? 'Spain' : 'Andorra')).map((r) => r.club)).toEqual([2, 0, 1])
    expect(sortLeagueClubs(rows, 'best').map((r) => r.club)).toEqual([0, 1, 2]) // inconnu (NaN) en dernier
    expect(sortLeagueClubs(rows, 'best', false).map((r) => r.club)).toEqual([1, 0, 2])
  })

  it('détaille les clubs de tous les championnats en un seul passage', () => {
    const db = {
      leagues: [{ rule: 'esp_first', nation: 'es', group: 0 }, { rule: 'esp_second', nation: 'es', group: 0 }],
      clubs: [
        { name: 'A', nation: 'es', league: 0 }, { name: 'B', nation: 'es', league: 0 }, { name: 'C', nation: 'ad', league: 0 },
        { name: 'D', nation: 'es', league: 1 }, { name: 'E', nation: 'es', league: -1 }, { name: 'F', nation: 'es', league: 9 },
      ],
      players: [
        { index: 0, club: 0 }, { index: 1, club: 0 }, { index: 2, club: 1 }, { index: 3, club: 2 },
        { index: 4, club: 3 }, { index: 5, club: -1 }, { index: 6, club: 1 },
      ],
    }
    const levels = new Float32Array([70, 50, NaN, 80, 60, 90])
    const scores = new Float32Array([60, 72, 50, NaN, 90, 99, 55])
    const all = allLeagueClubs(db, levels, scores)
    expect(all).toHaveLength(2)
    // identique à leagueClubs championnat par championnat
    expect(all[0]).toEqual(leagueClubs(db, 0, levels, scores))
    expect(all[1]).toEqual(leagueClubs(db, 1, levels, scores))
    expect(all[0].map((r) => r.club)).toEqual([0, 1, 2])
    expect(all[1].map((r) => r.club)).toEqual([3])
    // clubs sans championnat (ou hors index) ignorés
    expect(all.flat().some((r) => r.club === 4 || r.club === 5)).toBe(false)
  })

  it('met en cache les textes de recherche normalisés par base et par langue', () => {
    const db = {
      leagues: [{ rule: 'esp_first', nation: 'es', group: 0 }],
      clubs: [{ name: 'Real Madrid', nation: 'es', league: 0 }, { name: 'Sans nation', nation: '', league: 0 }],
    }
    const texts = leagueSearchTexts(db, 'en')
    expect(texts.clubs[0]).toBe('real madrid spain es')
    expect(texts.clubs[1]).toBe('sans nation')
    expect(texts.leagues[0]).toBe('first spain es')
    expect(leagueSearchTexts(db, 'en')).toBe(texts) // même entrée mise en cache
    expect(leagueSearchTexts(db, 'fr')).not.toBe(texts) // autre langue : recalculé
    expect(leagueSearchTexts(db, 'fr').clubs[0]).toBe('real madrid espagne es')
  })

  it('recherche dans les championnats et leurs clubs', () => {
    const db = {
      leagues: [
        { rule: 'esp_first', nation: 'es', group: 0 },
        { rule: 'eng_prem', nation: 'gb-eng', group: 0 },
      ],
      clubs: [
        { name: 'Real Madrid', nation: 'es', league: 0 },
        { name: 'FC Barcelona', nation: 'es', league: 0 },
        { name: 'Arsenal', nation: 'gb-eng', league: 1 },
        { name: 'Sans championnat', nation: 'fr', league: -1 },
      ],
    }
    // recherche vide : pas de filtrage
    expect(searchLeaguesAndClubs(db, '  ', 'en')).toBeNull()
    expect(searchLeaguesAndClubs(db, '!!!', 'en')).toBeNull()
    // par club : championnat retrouvé via son club, clubs groupés par championnat
    const byClub = searchLeaguesAndClubs(db, 'real', 'en')!
    expect([...byClub.leagues]).toEqual([])
    expect([...byClub.clubs.keys()]).toEqual([0])
    expect([...byClub.clubs.get(0)!]).toEqual([0])
    // insensible aux accents et à la casse, chaque mot compte
    expect([...searchLeaguesAndClubs(db, 'fc barcel', 'en')!.clubs.get(0)!]).toEqual([1])
    expect(searchLeaguesAndClubs(db, 'fc real', 'en')!.clubs.size).toBe(0)
    // par nom de championnat
    const byLeague = searchLeaguesAndClubs(db, 'premier', 'en')!
    expect([...byLeague.leagues]).toEqual([1])
    expect(byLeague.clubs.size).toBe(0)
    // par nation : championnats et clubs de cette nation
    const byNation = searchLeaguesAndClubs(db, 'spain', 'en')!
    expect([...byNation.leagues]).toEqual([0])
    expect([...byNation.clubs.keys()]).toEqual([0])
    expect([...byNation.clubs.get(0)!]).toEqual([0, 1])
    // club sans championnat ignoré
    expect(searchLeaguesAndClubs(db, 'sans championnat', 'en')!.clubs.size).toBe(0)
    // limité aux championnats affichés (`only`) : les autres ne sont ni cherchés ni retournés
    const only = new Set([1])
    const restricted = searchLeaguesAndClubs(db, 'spain', 'en', only)!
    expect([...restricted.leagues]).toEqual([])
    expect(restricted.clubs.size).toBe(0)
    expect([...searchLeaguesAndClubs(db, 'arsenal', 'en', only)!.clubs.keys()]).toEqual([1])
    expect(searchLeaguesAndClubs(db, 'real', 'en', only)!.clubs.size).toBe(0)
  })

  it('ne déplie automatiquement que les recherches avec peu de clubs correspondants', () => {
    const hits = (clubs: Map<number, Set<number>>): LeagueSearchResult => ({ leagues: new Set(), clubs })
    // sous le maximum : les championnats ayant des clubs correspondants
    expect([...autoExpandLeagues(hits(new Map([[0, new Set([1, 2])], [1, new Set([3])]])), 40)]).toEqual([0, 1])
    expect(autoExpandLeagues(hits(new Map()), 40).size).toBe(0)
    // au-delà du maximum : aucun dépliage automatique (recherche large)
    const many = new Map([[0, new Set(Array.from({ length: 41 }, (_, i) => i))]])
    expect(autoExpandLeagues(hits(many), 40).size).toBe(0)
    expect([...autoExpandLeagues(hits(many), 41)]).toEqual([0])
  })
})

describe('remapLeagues', () => {
  const league = (rule: string, nation = 'it') => ({ rule, nation, fullName: '', shortName: '', group: 0 })
  it('retrouve les mêmes championnats, groupes compris, dans une base relue', () => {
    const from = { leagues: [league('a'), league('c'), league('c'), league('gone')] }
    const to = { leagues: [league('new'), league('c'), league('c'), league('a'), league('a', 'fr')] }
    expect(remapLeagues(from, to, new Set([0, 2, 3]))).toEqual(new Set([3, 2]))
  })
})
