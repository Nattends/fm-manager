import { describe, expect, it } from 'vitest'
import { SAVE_VALUES, todayGameDate } from './fmSave'
import {
  bestScores, bestScoresPayload, cachedBestScores, decodeScoutRecord, decodeScouting, defaultDescending, parseScoutKey, parseValueFilter,
  parseWageFilter, partsPayload, rateScout, scoutAsPlayer, scoutKey, scoutRater, scoutSuggestions, searchAllowed, searchFromRust, searchRequest, searchScouts,
  setBestScores, textClasses, type ScoutFilters,
} from './scouting'
import type { RoleDefinition } from './types'

interface Fake {
  name: string
  birthYear: number
  nation: number
  club: number
  owner?: number
  /** Salaire hebdomadaire en livres. */
  wage?: number
  /** Valeur de transfert en livres (absente = inconnue). */
  value?: number
  /** Notes de la saison : somme des notes×10 et matchs. */
  ratings?: [number, number]
  /** Stats de la saison (FMS5) : minutes, titularisations, entrées, buts, passes D, HdM, puis 9 u16 (xG et xA ×100) ;
   * FMS6 : puis 7 u16 (fautes, subies, duels aériens, gagnés, hors-jeu, centres, réussis) et 2 u8 (arrêts, encaissés) ;
   * FMSA : puis 3 u16 (key passes, pressures completed, NP-xG ×100). */
  stats?: number[]
  /** CA et PA (FMS7), absents = inconnus (0). */
  ability?: [number, number]
  /** Familiarités brutes, dans l'ordre GK, SW, DL, DC, DR, DM, ML, MC, MR, AML, AMC, AMR, ST, WBL, WBR. */
  positions: number[]
  finishing: number
}

/**
 * Même format que `scouting_snapshot` (src-tauri/src/fm_save.rs) ; `FMSA` = avec key passes, pressures completed et NP-xG,
 * `FMS9` = sans ces trois stats, `FMS8` = championnats sans leurs noms, `FMS7` = sans championnats, `FMS6` = sans CA ni PA,
 * `FMS5` = sans les stats étendues, `FMS4` = sans les stats, `FMS3` = sans les notes, `FMS2` = sans la valeur non plus.
 * Clubs : nom, nation, championnat (index dans `leagues`, absent = inconnu).
 * Championnats : règle, nation, nom complet et nom court (vides par défaut).
 */
function encode(
  clubs: [string, number, number?][], players: Fake[], magic: 'FMS2' | 'FMS3' | 'FMS4' | 'FMS5' | 'FMS6' | 'FMS7' | 'FMS8' | 'FMS9' | 'FMSA' = 'FMSA',
  leagues: [string, number, string?, string?][] = LEAGUES,
): Uint8Array {
  const version = magic === 'FMSA' ? 10 : Number(magic.slice(3))
  const out: number[] = []
  const u16 = (v: number) => out.push(v & 255, (v >> 8) & 255)
  const u32 = (v: number) => out.push(v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255)
  const text16 = (s: string) => { const b = new TextEncoder().encode(s); u16(b.length); out.push(...b) }
  out.push(...new TextEncoder().encode(magic))
  for (let i = 0; i < 8; i++) out.push(0)
  text16('C:/save.fm')
  u16(228); u16(2026)
  if (version >= 8) {
    u16(leagues.length)
    for (const [rule, nation, full, short] of leagues) {
      u16(nation); text16(rule)
      if (version >= 9) { text16(full ?? ''); text16(short ?? '') }
    }
  }
  u32(clubs.length)
  for (const [name, nation, league] of clubs) {
    u16(nation)
    if (version >= 8) u16(league ?? 0xffff)
    text16(name)
  }
  u32(players.length)
  for (const p of players) {
    out.push(...p.positions)
    out.push(...SAVE_VALUES.map((k) => (k === 'finishing' ? p.finishing : 50)))
    u16(100); u16(p.birthYear)
    u16(p.nation)
    u32(p.club)
    u32(p.owner ?? 0xffffffff)
    u16(181); u16(2029)
    u32(p.wage ?? 0)
    if (version >= 3) u32(p.value ?? 0xffffffff)
    if (version >= 4) { u16(p.ratings?.[0] ?? 0); out.push(p.ratings?.[1] ?? 0) }
    if (version >= 5) {
      const s = p.stats ?? new Array(27).fill(0)
      u16(s[0]); out.push(...s.slice(1, 6)); s.slice(6, 15).forEach(u16)
      if (version >= 6) { s.slice(15, 22).forEach(u16); out.push(s[22] ?? 0, s[23] ?? 0) }
      if (version >= 10) s.slice(24, 27).forEach(u16)
    }
    if (version >= 7) out.push(...(p.ability ?? [0, 0]))
    const b = new TextEncoder().encode(p.name)
    out.push(b.length, ...b)
  }
  return new Uint8Array(out)
}

const ST = [1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 20, 1, 1]
const DC = [1, 1, 1, 20, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1]
const LEAGUES: [string, number][] = [['esp_first', 170], ['ned_prm_euro_teams', 158]]
const CLUBS: [string, number, number?][] = [['Real Sociedad', 170, 0], ['Feyenoord', 158, 1]]
const FAKES: Fake[] = [
  { name: 'Mikel Oyarzábal', birthYear: 1997, nation: 170, club: 0, positions: ST, finishing: 85, wage: 37043, value: 64_427_392, ratings: [610, 9],
    stats: [720, 8, 1, 5, 2, 1, 210, 180, 6, 4, 9, 25, 12, 431, 160, 7, 11, 20, 9, 3, 15, 4, 0, 0, 7, 33, 350], ability: [158, 160] },
  { name: 'Orri Óskarsson', birthYear: 2004, nation: 148, club: 0, positions: ST, finishing: 70, wage: 42951, value: 71_604_775, ratings: [476, 7],
    ability: [140, 172] },
  { name: 'Igor Zubeldia', birthYear: 1997, nation: 170, club: 0, positions: DC, finishing: 20, value: 29_765_456 },
  { name: 'Javi López', birthYear: 2002, nation: 170, club: 1, owner: 0, positions: DC, finishing: 25, wage: 26_640, value: 7_300_000 },
  { name: 'Agent Libre', birthYear: 1990, nation: 143, club: 0xffffffff, positions: ST, finishing: 60, value: 0 },
]
const bytes = encode(CLUBS, FAKES)
const finisher: RoleDefinition = { id: 'r', name: 'Finisseur', positions: ['ST'], weights: { finishing: 5 } }
const base: ScoutFilters = {
  search: '', positions: [], role: null, roles: [], minAge: null, maxAge: null, minWage: null, maxWage: null, minValue: null, maxValue: null,
  nationality: null, club: '', clubNation: null, hideLoaned: false, sort: 'name', limit: 100,
}
const stopper: RoleDefinition = { id: 's', name: 'Stoppeur', positions: ['DC'], weights: { finishing: 1, marking: 5 } }

describe('base de scouting', () => {
  const db = decodeScouting(bytes)!

  it('décode clubs et joueurs', () => {
    expect(db.gameDate).toEqual({ day: 228, year: 2026 })
    expect(db.savePath).toBe('C:/save.fm')
    expect(db.leagues).toMatchObject([{ rule: 'esp_first', nation: 'es', group: 0, fullName: '' }, { rule: 'ned_prm_euro_teams', nation: 'nl', group: 0 }])
    expect(db.clubs).toEqual([{ name: 'Real Sociedad', nation: 'es', league: 0 }, { name: 'Feyenoord', nation: 'nl', league: 1 }])
    expect(db.players).toHaveLength(5)
    const javi = db.players[3]
    expect(javi).toMatchObject({ name: 'Javi López', nationality: 'es', club: 1, owner: 0, contractEnd: { day: 181, year: 2029 } })
    expect(db.players[4].club).toBe(-1)
  })

  it('refuse un autre format', () => {
    expect(decodeScouting(new Uint8Array())).toBeNull()
    expect(decodeScouting(new TextEncoder().encode('autre chose'))).toBeNull()
  })

  it('note comme pour l’effectif, avec la pénalité hors poste', () => {
    expect(rateScout(db.players[0], finisher).score).toBeGreaterThan(rateScout(db.players[1], finisher).score)
    const outOfPosition = rateScout(db.players[2], finisher)
    expect(outOfPosition.familiarityFactor).toBe(0.5)
  })

  it('filtre et classe par note', () => {
    const today = db.gameDate!
    const { rows, total } = searchScouts(db, { ...base, positions: ['ST'], role: finisher, sort: 'rating' }, today)
    expect(total).toBe(3)
    expect(rows.map((r) => r.player.name)).toEqual(['Mikel Oyarzábal', 'Orri Óskarsson', 'Agent Libre'])
    expect(searchScouts(db, { ...base, maxAge: 25 }, today).rows.map((r) => r.player.name)).toEqual(['Javi López', 'Orri Óskarsson'])
    expect(searchScouts(db, { ...base, nationality: 'is' }, today).total).toBe(1)
    expect(searchScouts(db, { ...base, search: 'oskar' }, today).total).toBe(1)
    expect(searchScouts(db, { ...base, club: 'feye' }, today).rows[0].player.name).toBe('Javi López')
    expect(searchScouts(db, { ...base, clubNation: 'nl' }, today).rows.map((r) => r.player.name)).toEqual(['Javi López'])
    expect(searchScouts(db, { ...base, club: 'lib' }, today, 'Libre').rows[0].player.name).toBe('Agent Libre')
    expect(searchScouts(db, { ...base, limit: 2 }, today)).toMatchObject({ total: 5 })
  })

  it('donne la meilleure note par défaut, identique au calcul détaillé', () => {
    const today = db.gameDate!
    const { rows } = searchScouts(db, { ...base, roles: [finisher, stopper], sort: 'rating' }, today)
    expect(rows[0].player.name).toBe('Mikel Oyarzábal')
    expect(rows[0].ratedRole?.id).toBe('r')
    for (const r of rows) {
      expect(r.rating?.score).toBe(rateScout(r.player, r.ratedRole!).score)
      // seuls les rôles des postes connus du joueur comptent
      expect(r.ratedRole?.positions.some((p) => r.player.positions[p === 'ST' ? 12 : 3] > 1)).toBe(true)
    }
    const zub = rows.find((r) => r.player.name === 'Igor Zubeldia')
    expect(zub?.ratedRole?.id).toBe('s')
  })

  it('garde les meilleures notes par contenu des rôles et accepte celles calculées ailleurs', () => {
    const first = bestScores(db, [finisher, stopper])
    // même contenu, autres objets (chaque page refait sa liste) : pas de nouveau calcul
    expect(bestScores(db, [{ ...finisher }, { ...stopper }])).toBe(first)
    expect(cachedBestScores(db, [finisher])).toBeNull()
    const given = { scores: Float32Array.from(db.players, () => 42), best: new Int16Array(db.players.length) }
    setBestScores(db, [finisher], given)
    expect(bestScores(db, [finisher]).scores).toBe(given.scores)
    const payload = bestScoresPayload(db, [finisher])
    expect(payload).toMatchObject({ count: db.players.length, refreshedAt: db.refreshedAt.getTime() })
    expect(payload.familiarity).toHaveLength(256)
  })

  it('prépare la recherche en Rust et en relit la réponse', () => {
    const today = db.gameDate!
    expect(textClasses(['b', 'A', 'a', 'c'], (x, y) => x.localeCompare(y, undefined, { sensitivity: 'base' }))).toEqual([2, 0, 0, 3])
    expect(searchAllowed(db, base)).toBeNull()
    expect(searchAllowed(db, { ...base, nationality: 'is' })).toEqual([1])
    expect(searchAllowed(db, { ...base, club: 'lib' }, 'Libre')).toEqual([4])
    const req = searchRequest(db, { ...base, positions: ['ST'], roles: [finisher, stopper], sort: 'club' }, today)
    expect(req).toMatchObject({ best: true, positions: [12], sort: 'club', textRank: [1, 0] })
    expect(req.rating.roles).toHaveLength(1)
    // réponse : 3 joueurs au total, deux lignes à égalité de note (départagées par le nom), rôle 0 = finisher
    const buf = new ArrayBuffer(4 + 2 * 8)
    const view = new DataView(buf)
    view.setUint32(0, 3, true)
    ;[2, 0].forEach((index, k) => {
      view.setUint32(4 + k * 8, index, true)
      view.setUint16(8 + k * 8, 615, true)
      view.setInt16(10 + k * 8, 0, true)
    })
    const f = { ...base, roles: [finisher], sort: 'rating' as const, limit: 1 }
    const res = searchFromRust(db, f, today, buf)
    expect(res.total).toBe(3)
    expect(res.rows.map((r) => [r.player.name, r.ratedRole?.id])).toEqual([[[db.players[0], db.players[2]].map((p) => p.name).sort((a, b) => a.localeCompare(b))[0], 'r']])
  })

  it('note des couples rôle / poste, ou lit des notes déjà calculées', () => {
    const parts = [{ role: finisher, position: 'ST' as const }, { role: stopper }, { role: finisher, position: 'DC' as const }]
    const rate = scoutRater(db, parts)
    const out = new Float64Array(parts.length)
    for (const p of db.players) {
      rate(p, out)
      expect([...out]).toEqual(parts.map((x) => rateScout(p, x.role, x.position).score))
    }
    // un rôle présent deux fois n'est envoyé qu'une fois au calcul en Rust
    expect(partsPayload(db, parts).parts.map((x) => x.role)).toEqual([0, 1, 0])
    const tenths = Uint16Array.from({ length: db.players.length * parts.length }, (_, k) => 600 + k)
    scoutRater(db, parts, tenths)(db.players[1], out)
    expect([...out]).toEqual([60.3, 60.4, 60.5])
  })

  it('lit le salaire et trie par salaire', () => {
    expect(db.players[1].wage).toBe(50000)
    expect(db.players[2].wage).toBeNull()
    const { rows } = searchScouts(db, { ...base, sort: 'wage' }, db.gameDate!)
    expect(rows.slice(0, 2).map((r) => r.player.name)).toEqual(['Orri Óskarsson', 'Mikel Oyarzábal'])
  })

  it('lit la valeur, filtre et trie par salaire et par valeur', () => {
    const today = db.gameDate!
    expect(db.players[0].value).toBe(75_000_000)
    expect(db.players[4].value).toBe(0)
    const names = (f: Partial<ScoutFilters>) => searchScouts(db, { ...base, ...f }, today).rows.map((r) => r.player.name)
    expect(names({ sort: 'value' }).slice(0, 2)).toEqual(['Orri Óskarsson', 'Mikel Oyarzábal'])
    expect(names({ minValue: 30e6, maxValue: 80e6 })).toEqual(['Igor Zubeldia', 'Mikel Oyarzábal'])
    // l'agent libre (valeur 0) passe une borne maximale
    expect(names({ maxValue: 10e6 })).toEqual(['Agent Libre', 'Javi López'])
    // salaire inconnu (Zubeldia, l'agent libre) : écarté dès qu'une borne est donnée
    expect(names({ maxWage: 45_000 })).toEqual(['Javi López', 'Mikel Oyarzábal'])
    expect(names({ minWage: 45_000 })).toEqual(['Orri Óskarsson'])
  })

  it('trie dans les deux sens, les valeurs inconnues restant en dernier', () => {
    const today = db.gameDate!
    const names = (f: Partial<ScoutFilters>) => searchScouts(db, { ...base, ...f }, today).rows.map((r) => r.player.name)
    // sens par défaut de chaque colonne : âge croissant, salaire décroissant
    expect(names({ sort: 'age' })).toEqual(['Orri Óskarsson', 'Javi López', 'Igor Zubeldia', 'Mikel Oyarzábal', 'Agent Libre'])
    expect(names({ sort: 'age', desc: true })).toEqual(['Agent Libre', 'Igor Zubeldia', 'Mikel Oyarzábal', 'Javi López', 'Orri Óskarsson'])
    expect(names({ sort: 'wage' })).toEqual(['Orri Óskarsson', 'Mikel Oyarzábal', 'Javi López', 'Agent Libre', 'Igor Zubeldia'])
    expect(names({ sort: 'wage', desc: false })).toEqual(['Javi López', 'Mikel Oyarzábal', 'Orri Óskarsson', 'Agent Libre', 'Igor Zubeldia'])
    // club : alphabétique, le joueur sans club en dernier dans les deux sens
    expect(names({ sort: 'club' })).toEqual(['Javi López', 'Igor Zubeldia', 'Mikel Oyarzábal', 'Orri Óskarsson', 'Agent Libre'])
    expect(names({ sort: 'club', desc: true })).toEqual(['Igor Zubeldia', 'Mikel Oyarzábal', 'Orri Óskarsson', 'Javi López', 'Agent Libre'])
    // championnat : libellé alphabétique (« First » avant « Premier »), sans club en dernier
    expect(names({ sort: 'league' })).toEqual(['Igor Zubeldia', 'Mikel Oyarzábal', 'Orri Óskarsson', 'Javi López', 'Agent Libre'])
    expect(defaultDescending('age')).toBe(false)
    expect(defaultDescending('league')).toBe(false)
    expect(defaultDescending('value')).toBe(true)
  })

  it('lit la note moyenne de la saison et trie par note moyenne', () => {
    expect(db.players[0]).toMatchObject({ avgRating: 6.78, ratedMatches: 9 })
    expect(db.players[2]).toMatchObject({ avgRating: null, ratedMatches: 0 })
    const { rows } = searchScouts(db, { ...base, sort: 'avgRating' }, db.gameDate!)
    expect(rows.slice(0, 2).map((r) => r.player.name)).toEqual(['Orri Óskarsson', 'Mikel Oyarzábal'])
    expect(scoutAsPlayer(db.players[0], db, db.gameDate!)).toMatchObject({ avgRating: 6.78, ratedMatches: 9 })
    // base de la v0.19 (FMS4) : notes sans stats ; v0.15 (FMS3) : pas de notes
    expect(decodeScouting(encode(CLUBS, FAKES, 'FMS4'))!.players[0]).toMatchObject({ avgRating: 6.78, stats: null })
    expect(decodeScouting(encode(CLUBS, FAKES, 'FMS3'))!.players.every((p) => p.avgRating === null)).toBe(true)
  })

  it('lit les stats de la saison', () => {
    expect(db.players[0].stats).toEqual({
      minutes: 720, starts: 8, subs: 1, goals: 5, assists: 2, pom: 1, passes: 210, passesDone: 180, tackles: 6, tacklesWon: 4,
      dribbles: 9, shots: 25, shotsOnTarget: 12, xg: 4.31, xa: 1.6, extended: true,
      fouls: 7, fouled: 11, aerials: 20, aerialsWon: 9, offsides: 3, crosses: 15, crossesDone: 4, saves: 0, conceded: 0,
      keyPasses: 7, pressuresCompleted: 33, npXg: 3.5,
    })
    expect(db.players[2].stats).toBeNull()
    const previous = decodeScouting(encode(CLUBS, FAKES, 'FMS9'))!
    expect(previous.players[0].stats?.keyPasses).toBeUndefined()
    expect(previous.players[0].stats?.pressuresCompleted).toBeUndefined()
    expect(previous.players[0].stats?.npXg).toBeUndefined()
    expect(previous.players[0]).toMatchObject({ ca: 158, pa: 160, name: 'Mikel Oyarzábal' })
    // base de la v0.24 (FMS5) : sans les stats étendues
    const old = decodeScouting(encode(CLUBS, FAKES, 'FMS5'))!
    expect(old.players[0].stats).toMatchObject({ xa: 1.6, extended: false, fouls: 0 })
    expect(old.players[1].name).toBe('Orri Óskarsson')
  })

  it('lit le CA et le PA, trie et filtre dessus', () => {
    expect(db.players[0]).toMatchObject({ ca: 158, pa: 160 })
    expect(db.players[2]).toMatchObject({ ca: null, pa: null })
    expect(scoutAsPlayer(db.players[1], db, db.gameDate!)).toMatchObject({ ca: 140, pa: 172 })
    const names = (f: Partial<ScoutFilters>) => searchScouts(db, { ...base, ...f }, db.gameDate!).rows.map((r) => r.player.name)
    // inconnus en dernier, dans les deux sens
    expect(names({ sort: 'pa' }).slice(0, 2)).toEqual(['Orri Óskarsson', 'Mikel Oyarzábal'])
    expect(names({ sort: 'ca' }).slice(0, 2)).toEqual(['Mikel Oyarzábal', 'Orri Óskarsson'])
    expect(names({ sort: 'ca', desc: false }).slice(0, 2)).toEqual(['Orri Óskarsson', 'Mikel Oyarzábal'])
    // bornes incluses ; un CA / PA inconnu ne passe pas une borne
    expect(names({ minPa: 165 })).toEqual(['Orri Óskarsson'])
    expect(names({ minCa: 140, maxCa: 150 })).toEqual(['Orri Óskarsson'])
    // base de la v0.25 (FMS6) : sans CA ni PA
    const old = decodeScouting(encode(CLUBS, FAKES, 'FMS6'))!
    expect(old.players[0]).toMatchObject({ ca: null, pa: null, name: 'Mikel Oyarzábal' })
    expect(old.players[1].name).toBe('Orri Óskarsson')
  })

  it('lit les championnats et numérote les groupes', () => {
    const leagues: [string, number][] = [['esp_first', 170], ['esp_second_b_group', 170], ['esp_second_b_group', 170]]
    const multi = decodeScouting(encode([['Real Sociedad', 170, 0], ['Gernika', 170, 2], ['Inconnu', 170]], FAKES, 'FMS8', leagues))!
    expect(multi.leagues.map((l) => l.group)).toEqual([0, 1, 2])
    expect(multi.clubs.map((c) => c.league)).toEqual([0, 2, -1])
    expect(multi.players[3].name).toBe('Javi López')
    // FMS9 : noms du jeu ; les groupes aux noms distincts ne sont pas numérotés
    const named: [string, number, string?, string?][] = [
      ['esp_first', 170, 'LaLiga EA Sports', 'LaLiga'],
      ['esp_second_b_group', 170, 'Segunda Federación 1', 'Segunda Federación 1'],
      ['esp_second_b_group', 170, 'Segunda Federación 2', 'Segunda Federación 2'],
      ['esp_third_group', 170], ['esp_third_group', 170],
    ]
    const withNames = decodeScouting(encode([['Real Sociedad', 170, 0]], FAKES, 'FMS9', named))!
    expect(withNames.leagues[0]).toEqual({ rule: 'esp_first', nation: 'es', fullName: 'LaLiga EA Sports', shortName: 'LaLiga', group: 0 })
    expect(withNames.leagues.map((l) => l.group)).toEqual([0, 0, 0, 1, 2])
    expect(withNames.players[3].name).toBe('Javi López')
    // base de la v0.31 (FMS8) : championnats sans noms
    const unnamed = decodeScouting(encode([['Real Sociedad', 170, 0]], FAKES, 'FMS8', leagues))!
    expect(unnamed.leagues[0]).toEqual({ rule: 'esp_first', nation: 'es', group: 0 })
    // base de la v0.26 (FMS7) : sans championnats
    const old = decodeScouting(encode(CLUBS, FAKES, 'FMS7'))!
    expect(old.leagues).toEqual([])
    expect(old.clubs[0]).toEqual({ name: 'Real Sociedad', nation: 'es', league: -1 })
    expect(old.players[0]).toMatchObject({ ca: 158, name: 'Mikel Oyarzábal' })
  })

  it('lit encore les bases au format précédent (sans valeur)', () => {
    const old = decodeScouting(encode(CLUBS, FAKES, 'FMS2'))!
    expect(old.players).toHaveLength(5)
    expect(old.players[3]).toMatchObject({ name: 'Javi López', value: null, wage: 31000 })
    expect(old.players.every((p) => p.value === null)).toBe(true)
  })

  it('filtre plusieurs postes et masque les prêtés', () => {
    const today = db.gameDate!
    expect(searchScouts(db, { ...base, positions: ['ST', 'DC'] }, today).total).toBe(5)
    expect(searchScouts(db, { ...base, positions: ['DC'], roles: [finisher, stopper] }, today).rows.every((r) => r.ratedRole?.id === 's')).toBe(true)
    const javi = db.players.find((p) => p.name === 'Javi López')!
    expect(searchScouts(db, { ...base, only: new Set([scoutKey(javi), 'inconnu']) }, today).rows.map((r) => r.player.name)).toEqual(['Javi López'])
    expect(searchScouts(db, { ...base, only: new Set() }, today).total).toBe(0)
    expect(searchScouts(db, { ...base, hideLoaned: true }, today).rows.map((r) => r.player.name)).not.toContain('Javi López')
  })

  it('présente un joueur de la base comme un joueur de l’application', () => {
    const p = scoutAsPlayer(db.players[3], db, db.gameDate!)
    expect(p).toMatchObject({ name: 'Javi López', age: 24, nationality: 'es', club: 'Feyenoord', onLoan: true, positions: { DC: 20 } })
    expect(p.attributes.finishing).toBe(5)
  })
})

describe('fiche archivée et identité', () => {
  it('décode une fiche seule comme dans la base', () => {
    const one = encode([], [FAKES[0]])
    const record = one.subarray(one.length - (147 + 1 + new TextEncoder().encode(FAKES[0].name).length))
    const p = decodeScoutRecord(record, 'FMSA')!
    const { index: _i, ...expected } = decodeScouting(one)!.players[0]
    expect(p).toMatchObject(expected)
    expect(decodeScoutRecord(record.subarray(0, 100))).toBeNull()
    expect(decodeScoutRecord(new Uint8Array([...record, 0]))).toBeNull()
  })

  it('relit une identité', () => {
    const p = decodeScouting(bytes)!.players[0]
    expect(parseScoutKey(scoutKey(p))).toEqual({ name: p.name, birth: p.birth, nationality: p.nationality })
    expect(parseScoutKey('A | B|2001-5|fr')).toEqual({ name: 'A | B', birth: { year: 2001, day: 5 }, nationality: 'fr' })
    expect(parseScoutKey('nimporte quoi')).toBeNull()
  })
})

describe('date du jour', () => {
  it('donne le jour de l’année', () => {
    expect(todayGameDate(new Date(2026, 0, 1))).toEqual({ day: 1, year: 2026 })
    expect(todayGameDate(new Date(2026, 9, 30))).toEqual({ day: 303, year: 2026 })
  })
})

describe('filtres de salaire et de valeur', () => {
  it('accepte les milliers, suffixes k/m et montants bruts en euros', () => {
    expect(parseWageFilter('')).toBeNull()
    expect(parseWageFilter('50')).toBe(50_000)
    expect(parseWageFilter('2,5')).toBe(2_500)
    expect(parseWageFilter('50k')).toBe(50_000)
    expect(parseWageFilter('50 000')).toBe(50_000)
    expect(parseWageFilter('50000€')).toBe(50_000)
    expect(parseValueFilter('20')).toBe(20_000_000)
    expect(parseValueFilter('500k')).toBe(500_000)
    expect(parseValueFilter('1.5m')).toBe(1_500_000)
    expect(parseValueFilter('20000000')).toBe(20_000_000)
  })
})

describe('suggestions de recherche', () => {
  const db = decodeScouting(bytes)!
  const names = (query: string, limit?: number) => scoutSuggestions(db, query, limit).map((p) => p.name)

  it('ignore les accents et la casse', () => {
    expect(names('oskar')).toEqual(['Orri Óskarsson'])
    expect(names('OSKARSSON')).toEqual(['Orri Óskarsson'])
  })

  it('exige chaque mot de la recherche, dans n’importe quel ordre', () => {
    expect(names('oyarzabal mikel')).toEqual(['Mikel Oyarzábal'])
    expect(names('libre agent')).toEqual(['Agent Libre'])
    expect(names('mikel zubeldia')).toEqual([])
  })

  it('met les préfixes d’abord, puis l’ordre alphabétique, et limite', () => {
    expect(names('a')).toEqual(['Agent Libre', 'Igor Zubeldia', 'Javi López', 'Mikel Oyarzábal', 'Orri Óskarsson'])
    expect(names('a', 2)).toEqual(['Agent Libre', 'Igor Zubeldia'])
    expect(names('o', 3)).toEqual(['Orri Óskarsson', 'Igor Zubeldia', 'Javi López'])
  })

  it('renvoie rien sans recherche ou sans correspondance', () => {
    expect(names('')).toEqual([])
    expect(names('   ')).toEqual([])
    expect(names('zzz')).toEqual([])
  })
})
