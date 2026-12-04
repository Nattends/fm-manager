import { describe, expect, it } from 'vitest'
import { clubLogoKey, clubQueries, matchClub, pickClub } from './clubMatch'

const results = [
  { name: 'Girona FC B', logoUrl: 'b.png' },
  { name: 'Girona FC U19', logoUrl: 'u19.png' },
  { name: 'Girona FC', logoUrl: 'a.png' },
]

describe('pickClub', () => {
  it('préfère le nom identique', () => {
    expect(pickClub('girona fc', results)?.logoUrl).toBe('a.png')
  })

  it("écarte les équipes réserves et de jeunes sauf si on les demande", () => {
    expect(pickClub('Girona', results)?.logoUrl).toBe('a.png')
    expect(pickClub('Girona B', [results[1], results[0]])?.logoUrl).toBe('b.png')
    expect(pickClub('Girona U19', results)?.logoUrl).toBe('u19.png')
    expect(pickClub('Real Madrid', [{ name: 'Real Madrid Castilla', logoUrl: 'c.png' }])?.logoUrl).toBe('c.png')
  })

  it('ignore les résultats sans logo de club (sélection nationale)', () => {
    const andorra = [
      { name: 'FC Andorra', logoUrl: 'fca.png' },
      { name: 'Andorra', logoUrl: null },
    ]
    expect(pickClub('Andorra', andorra)?.logoUrl).toBe('fca.png')
    expect(pickClub('Andorra', [andorra[1]])).toBeNull()
  })

  it('ne renvoie rien sans résultat ni nom', () => {
    expect(pickClub('Girona', [])).toBeNull()
    expect(pickClub('  ', results)).toBeNull()
  })

  it('normalise la clé du cache', () => {
    expect(clubLogoKey('Atlético Madrid')).toBe(clubLogoKey('atletico  madrid'))
  })
})

describe('matchClub', () => {
  it('accepte un nom qui contient tous les mots ou le nom collé', () => {
    expect(matchClub('bodo glimt', [{ name: 'FK Bodø/Glimt', logoUrl: 'x.png' }])?.logoUrl).toBe('x.png')
    expect(matchClub('hapoel be er sheva', [{ name: 'Hapoel Beer Sheva', logoUrl: 'x.png' }])?.logoUrl).toBe('x.png')
    expect(matchClub('gaziantep', [{ name: 'Gaziantep FK', logoUrl: 'x.png' }])?.logoUrl).toBe('x.png')
  })

  it("ne se rabat pas sur un autre club", () => {
    expect(matchClub('botafogo sp', [{ name: 'Botafogo de Futebol e Regatas', logoUrl: 'x.png' }])).toBeNull()
    expect(matchClub('girona', [results[0], results[1]])).toBeNull()
    // nom collé : seulement de début de mot à fin de mot
    expect(matchClub('c osaka', [{ name: 'FC Osaka', logoUrl: 'x.png' }])).toBeNull()
    expect(matchClub('barra', [{ name: 'CA Barracas Central', logoUrl: 'x.png' }])).toBeNull()
  })
})

const texts = (name: string) => clubQueries(name).map((q) => q.query)

describe('clubQueries', () => {
  it('essaie le nom tel quel, sans ponctuation, abrégé développé puis sans forme juridique', () => {
    expect(texts('Maccabi Tel-Aviv')).toEqual(['Maccabi Tel-Aviv', 'maccabi tel aviv'])
    expect(texts('Gaziantep F.K.')).toEqual(['Gaziantep F.K.', 'gaziantep fk', 'gaziantep'])
    expect(texts('Dep. Temuco')).toEqual(['Dep. Temuco', 'dep temuco', 'deportes temuco'])
    expect(texts('U.S. Avellino 1912')).toEqual(['U.S. Avellino 1912', 'us avellino 1912', 'avellino'])
    expect(texts("Sant'Agata")).toEqual(["Sant'Agata", 'santagata', 'sant agata'])
  })

  it('écrit « Al-… » et « St. » comme Transfermarkt', () => {
    expect(texts('Al Shabab')).toEqual(['Al Shabab', 'al-shabab'])
    expect(texts('St Johnstone')).toEqual(['St Johnstone', 'st. johnstone'])
  })

  it("cherche sans l'État brésilien, qui doit figurer dans le nom trouvé", () => {
    expect(clubQueries('Botafogo SP').at(-1)).toEqual({ query: 'botafogo', match: 'botafogo sp' })
  })

  it('commence par la correspondance connue', () => {
    expect(clubQueries('FC København')[0]).toEqual({ query: 'FC Copenhagen', match: 'FC Copenhagen' })
  })

  it('ne cherche rien pour un nom vide', () => {
    expect(clubQueries('  ')).toEqual([])
  })
})
