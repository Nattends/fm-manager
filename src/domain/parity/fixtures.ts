/**
 * Demandes et résultats attendus (calculés en TypeScript, la référence) des tests de parité TS / Rust, écrits dans
 * src-tauri/tests/fixtures/parity et relus par `src-tauri/src/scout_parity.rs`.
 *
 * - `cases.json`, `model-*.json` : demandes envoyées au calcul Rust (les grands blocs répétés sont dans `shared`,
 *   remplacés par « @n ») et modèles attendus ;
 * - `*.bin` : réponses attendues, au format binaire des commandes Rust.
 */
import { DEFAULT_ROLES } from '../defaultRoles'
import { ageAt } from '../fmSave'
import { FORMATIONS } from '../formations'
import {
  buildModel, DEFAULT_MONEYBALL_PARAMS, evalRequest, evaluatedSlots, evaluateMoneyball, modelRequest, rankMoneyball, rankRequest, reachOf,
  slotParts, teamSlots, type MoneyballFilters, type MoneyballModel, type MoneyballParams, type MoneyballRow, type MoneyballSort, type TeamSlot,
} from '../moneyball'
import { DEFAULT_RATING_PARAMS, setRatingParams } from '../rating'
import {
  bestScores, bestScoresPayload, decodeScouting, defaultDescending, partsPayload, scoutAges, scoutAsPlayer, scoutFoot, scoutKey, scoutRater,
  searchRequest, searchRoles, searchScouts, searchSortKey, type RolePart, type ScoutDb, type ScoutFilters, type ScoutSort,
} from '../scouting'
import { SEASON_STATS, seasonStat } from '../seasonStats'
import type { TacticSlot } from '../types'
import { GAME_DATE, OWN_CLUB, syntheticScouting } from './syntheticDb'

/** Joueurs dont les champs décodés et toutes les stats sont vérifiés un par un. */
const DETAILED_PLAYERS = 250

/** Octets petit-boutistes. */
class Out {
  private bytes: number[] = []
  private view = new DataView(new ArrayBuffer(8))
  private push(n: number) { for (let i = 0; i < n; i++) this.bytes.push(this.view.getUint8(i)) }
  u16(v: number) { this.view.setUint16(0, v, true); this.push(2) }
  i16(v: number) { this.view.setInt16(0, v, true); this.push(2) }
  u32(v: number) { this.view.setUint32(0, v, true); this.push(4) }
  f32(v: number) { this.view.setFloat32(0, v, true); this.push(4) }
  /** null = NaN, comme dans les réponses Rust. */
  f64(v: number | null) { this.view.setFloat64(0, v === null || Number.isNaN(v) ? NaN : v, true); this.push(8) }
  done(): Uint8Array { return Uint8Array.from(this.bytes) }
}

/** Ligne évaluée au format de `scout_moneyball::evaluate` (17 nombres). */
function writeRow(o: Out, r: MoneyballRow, slots: TeamSlot[]) {
  for (const v of [
    r.player.index, r.age, r.slot ? slots.indexOf(r.slot) : -1, r.slotRating, r.rating, r.clubLevel, r.league, r.leagueLevel, r.gain,
    r.surplus, r.perf, r.perfRaw, r.perfFactor, r.contract, r.tier, r.fee, r.score,
  ]) o.f64(v)
}

const FREE = 'libre'

function baseFilters(): ScoutFilters {
  return {
    search: '', positions: [], role: null, roles: DEFAULT_ROLES, minAge: null, maxAge: null, minWage: null, maxWage: null,
    minValue: null, maxValue: null, nationality: null, club: '', clubNation: null, hideLoaned: false, sort: 'rating', limit: 50,
  }
}

function searchCases(db: ScoutDb): [string, ScoutFilters][] {
  const shortlist = new Set(db.players.filter((p) => p.index % 7 === 3).map(scoutKey))
  const role = (id: string) => DEFAULT_ROLES.find((r) => r.id === id)!
  const cases: [string, Partial<ScoutFilters>][] = [
    ['rating', {}],
    ['rating-asc', { desc: false, limit: 30 }],
    ['role', { role: role('fm-centre-back'), limit: 40 }],
    ['role-gk', { role: role('fm-goalkeeper'), desc: false, limit: 15 }],
    ['positions', { positions: ['DC', 'DM'], limit: 40 }],
    ['positions-role', { positions: ['ST'], role: role('fm-centre-forward'), limit: 25 }],
    ['ages', { minAge: 19, maxAge: 23, limit: 25 }],
    ['money', { minWage: 3000, maxWage: 40_000, minValue: 200_000, maxValue: 20_000_000, limit: 25 }],
    ['ability', { minCa: 90, maxCa: 140, minPa: 110, maxPa: 170, limit: 25 }],
    ['minutes', { minMinutes: 900, hideLoaned: true, limit: 25 }],
    ['name-search', { search: 'mull', limit: 25 }],
    ['name-search-accents', { search: 'JOSE vasquez', sort: 'name', limit: 25 }],
    ['nationality', { nationality: 'fr', limit: 25 }],
    ['club-text', { club: 'etoile', limit: 25 }],
    ['club-free', { club: 'lib', limit: 25 }],
    ['club-nation', { clubNation: 'gb-eng', sort: 'club', limit: 25 }],
    ['shortlist', { only: shortlist, limit: 25 }],
    // beaucoup d'égalités à la coupure
    ['ties-ca', { sort: 'ca', limit: 10 }],
    ['ties-age', { sort: 'age', limit: 5 }],
    ['ties-foot', { sort: 'foot', limit: 12 }],
    ['limit-zero', { limit: 0 }],
    ['nothing', { minAge: 80, limit: 10 }],
  ]
  const columns: ScoutSort[] = ['avgRating', 'ca', 'pa', 'age', 'name', 'club', 'league', 'foot', 'contract', 'wage', 'value', ...SEASON_STATS]
  for (const sort of columns) {
    cases.push([`sort-${sort}`, { sort, limit: 20 }])
    cases.push([`sort-${sort}-reversed`, { sort, desc: !defaultDescending(sort), limit: 20 }])
  }
  return cases.map(([name, f]) => [name, { ...baseFilters(), ...f }])
}

/** Réponse attendue de `fm_scout_search` : total, puis les premières lignes par clé et celles à égalité avec la dernière. */
function searchWire(db: ScoutDb, f: ScoutFilters): Uint8Array {
  const all = searchScouts(db, { ...f, limit: db.players.length }, GAME_DATE, FREE)
  const { key, compare } = searchSortKey(db, f)
  const { roles } = searchRoles(f)
  // ordre de la base, puis tri stable par clé seule
  const sorted = all.rows
    .map((row) => ({ row, k: key({ player: row.player, age: row.age, score: row.rating?.score ?? 0, role: row.ratedRole }) }))
    .sort((a, b) => a.row.player.index - b.row.player.index)
    .sort((a, b) => compare(a.k, b.k))
  let end = Math.min(f.limit, sorted.length)
  while (end > 0 && end < sorted.length && compare(sorted[end - 1].k, sorted[end].k) === 0) end++
  const o = new Out()
  o.u32(all.total)
  for (const { row } of sorted.slice(0, end)) {
    o.u32(row.player.index)
    o.u16(Math.round((row.rating?.score ?? 0) * 10))
    o.i16(row.ratedRole ? roles.indexOf(row.ratedRole) : -1)
  }
  return o.done()
}

function parts(): RolePart[] {
  const role = (id: string) => DEFAULT_ROLES.find((r) => r.id === id)!
  return [
    { role: role('fm-goalkeeper'), position: 'GK' },
    { role: role('fm-line-holding-keeper') },
    { role: role('fm-centre-back'), position: 'DC' },
    { role: role('fm-full-back'), position: 'DL' },
    { role: role('fm-full-back'), position: 'DR' },
    { role: role('fm-wing-back'), position: 'WBL' },
    { role: role('fm-defensive-midfielder') },
    { role: role('fm-central-midfielder'), position: 'MC' },
    { role: role('fm-winger'), position: 'AMR' },
    { role: role('fm-attacking-midfielder') },
    { role: role('fm-centre-forward'), position: 'ST' },
  ]
}

function bestBytes(db: ScoutDb, roles = DEFAULT_ROLES): Uint8Array {
  const { scores, best } = bestScores(db, roles)
  const o = new Out()
  for (const s of scores) o.f32(s)
  for (const r of best) o.i16(r)
  return o.done()
}

function partsBytes(db: ScoutDb): Uint8Array {
  const list = parts()
  const rate = scoutRater(db, list)
  const row = new Float64Array(list.length)
  const o = new Out()
  for (const p of db.players) {
    rate(p, row)
    for (const v of row) {
      const tenths = Math.round(v * 10)
      if (tenths / 10 !== v) throw new Error(`note non exprimable en dixièmes : ${v}`)
      o.u16(tenths)
    }
  }
  return o.done()
}

/** Champs décodés puis toutes les stats des premiers joueurs (voir `scout_parity::players`). */
function playerBytes(db: ScoutDb): Uint8Array {
  const ages = scoutAges(db, GAME_DATE)
  const feet = { both: 0, left: 1, right: 2 }
  const o = new Out()
  for (const p of db.players.slice(0, DETAILED_PLAYERS)) {
    for (const v of [
      p.birth.day, p.birth.year, p.club, p.owner, p.contractEnd?.day ?? null, p.contractEnd?.year ?? null, p.wage, p.value, p.avgRating,
      feet[scoutFoot(p)], p.ca, p.pa, p.stats?.minutes ?? null, ages[p.index],
    ]) o.f64(v)
    if (ages[p.index] !== ageAt(p.birth, GAME_DATE)) throw new Error('âge')
    for (const stat of SEASON_STATS) o.f64(seasonStat(p, stat))
  }
  return o.done()
}

function modelView(model: MoneyballModel, request: ReturnType<typeof modelRequest>) {
  return {
    request,
    byGroup: [...model.market.byGroup],
    byLine: [...model.market.byLine],
    norms: [...model.output.norms].map(([g, stats]) => [g, [...stats].map(([s, n]) => [s, n.mean, n.sd])]),
    fits: [...model.output.fits],
    // notes des joueurs : celles de best.bin (mêmes rôles et réglages), pas répétées ici
    clubLevels: Array.from(model.clubLevels),
    leagueLevels: Array.from(model.leagueLevels),
  }
}

function team(db: ScoutDb): { team: TeamSlot[]; squad: ReturnType<typeof scoutAsPlayer>[] } {
  const squad = db.players.filter((p) => p.club === OWN_CLUB && p.owner < 0).map((p) => scoutAsPlayer(p, db, GAME_DATE))
  const formation = FORMATIONS.find((f) => f.id === '4-3-3')!
  const slots: TacticSlot[] = formation.slots.map((s) => ({
    slotId: s.id, row: s.row, col: s.col, roleId: s.defaultRole, oop: { row: s.row, col: s.col, roleId: s.defaultRole }, lockedPlayerId: null,
  }))
  return { team: teamSlots(slots, squad, DEFAULT_ROLES), squad }
}

/** Sens inverse testé en plus du sens par défaut. */
const REVERSED: MoneyballSort[] = ['score', 'perf', 'name', 'league', 'age', 'fee', 'surplus']
const MONEYBALL_SORTS: MoneyballSort[] = [
  'score', 'gain', 'surplus', 'perf', 'contract', 'tier', 'slotRating', 'fee', 'wage', 'age', 'name', 'rating', 'value', 'contractEnd',
  'avgRating', 'ca', 'pa', 'minutes', 'goals', 'assists', 'xg', 'xa', 'clubLevel', 'league', 'leagueLevel',
]

/** Tous les fichiers de la comparaison, calculés en TypeScript. */
export function parityFixtures(): Map<string, Uint8Array> {
  setRatingParams(DEFAULT_RATING_PARAMS)
  const files = new Map<string, Uint8Array>()
  const bytes = syntheticScouting()
  const db = decodeScouting(bytes)!
  files.set('db.bin', bytes)
  files.set('players.bin', playerBytes(db))

  // notes : meilleures notes et couples rôle / poste, réglages par défaut puis modifiés
  const rating: { name: string; kind: 'best' | 'parts'; request: unknown; parts?: unknown }[] = []
  const addRating = (suffix: string) => {
    rating.push({ name: `best${suffix}`, kind: 'best', request: bestScoresPayload(db, DEFAULT_ROLES) })
    files.set(`best${suffix}.bin`, bestBytes(db))
    const payload = partsPayload(db, parts())
    rating.push({ name: `parts${suffix}`, kind: 'parts', request: payload.request, parts: payload.parts })
    files.set(`parts${suffix}.bin`, partsBytes(db))
  }
  addRating('')
  // les autres tests partagent le module : réglages par défaut rétablis quoi qu'il arrive
  try {
    setRatingParams({
        otherShare: 0.3, neverPlayed: 0.4,
      ratingCurve: [[1, 0], [9.3, 22.5], [12.7, 61.3], [17, 93.1], [20, 100]],
      familiarityCurve: [[2, 0.55], [9, 0.77], [15, 0.93], [20, 1]],
    })
    addRating('-custom')
  } finally {
    setRatingParams(DEFAULT_RATING_PARAMS)
  }

  const search = searchCases(db).map(([name, f]) => {
    files.set(`search-${name}.bin`, searchWire(db, f))
    return { name, request: searchRequest(db, f, GAME_DATE, FREE) }
  })

  // Moneyball : deux modèles (réglages par défaut et modifiés), évaluations, classements
  const { team: slots, squad } = team(db)
  const custom: MoneyballParams = {
    ...DEFAULT_MONEYBALL_PARAMS,
    weights: { gain: 0.7, surplus: 1.3, perf: 0.4, contract: 2, tier: 0.6 },
    minGain: 2.5, depthShare: 0.55, outputMinMinutes: 700, outputPriorMinutes: 300, outputPointsPerSd: 6.5, outputCap: 7,
    outputWeights: {
      ...DEFAULT_MONEYBALL_PARAMS.outputWeights,
      att: { rating: 0.3, goals: 2, crossPct: 0.4, passes: 1.1 },
      gk: { conceded: 1, savePct: 0.5, rating: 0.3 },
    },
    fee: { expired: 0.1, shortDays: 120, short: 0.5, yearDays: 400, year: 0.8 },
    ageBands: [22, 28, 31], marketMinGroup: 40, clubTop: 11, clubMinPlayers: 14,
    leagueFactorPerPoint: 0.07, leagueFactorMin: 0.6, leagueFactorMax: 1.25, tierPerPoint: 0.6, tierCap: 3,
  }
  const models = [
    { name: 'default', params: DEFAULT_MONEYBALL_PARAMS },
    { name: 'custom', params: custom },
  ].map(({ name, params }) => {
    const request = modelRequest(db, DEFAULT_ROLES, GAME_DATE, params, `parité-${name}`)
    const model = buildModel(db, DEFAULT_ROLES, GAME_DATE, params)
    // le modèle doit être complet, sinon la comparaison ne vérifierait pas grand-chose
    if (model.output.fits.size !== 6 || ![...model.output.fits.values()].some((f) => f.d !== 0) || !model.market.byGroup.size) {
      throw new Error(`modèle incomplet : ${name}, ${model.output.fits.size} ajustements, ${model.market.byGroup.size} courbes`)
    }
    files.set(`model-${name}.json`, json(modelView(model, request)))
    return { model, request, params }
  })
  const [std, alt] = models

  const all: MoneyballFilters = {
    search: '', slotId: null, minAge: null, maxAge: null, maxFee: null, maxWage: null, hideLoaned: false, onlyGain: false, ownClub: OWN_CLUB,
  }
  const reach = reachOf(std.model.clubLevels, OWN_CLUB, squad)
  const shortlist = new Set(db.players.filter((p) => p.index % 3 === 0).map(scoutKey))
  const evalCases: [string, typeof std, MoneyballFilters][] = [
    ['all', std, all],
    ['real', std, { ...all, reach, hideLoaned: true, onlyGain: true, maxAge: 29, maxFee: 40_000_000, maxWage: 120_000 }],
    ['slot', std, { ...all, slotId: slots[2].slotId, search: 'ez', only: shortlist, minAge: 20, minCa: 60, minPa: 80, ownClub: -1 }],
    ['custom', alt, { ...all, onlyGain: true, maxAge: 27 }],
  ]
  const evals = evalCases.map(([name, { model, request, params }, filters]) => {
    const rows = evaluateMoneyball(db, model, slots, filters, GAME_DATE, params)
    if (!rows.length) throw new Error(`évaluation vide : ${name}`)
    const o = new Out()
    const evaluated = evaluatedSlots(slots, filters)
    for (const r of rows) writeRow(o, r, evaluated)
    files.set(`eval-${name}.bin`, o.done())
    const sorts = name === 'all' || name === 'custom'
      ? [...MONEYBALL_SORTS.map((sort) => [sort, null] as const), ...REVERSED.map((sort) => [sort, 'reversed'] as const)]
      : [['score', null] as const, ['name', null] as const]
    const ranks = sorts.map(([sort, reversed]) => {
      const rankName = `rank-${name}-${sort}${reversed ? '-reversed' : ''}`
      // « reversed » : sens contraire du premier clic
      const firstDesc = !['name', 'age', 'fee', 'wage', 'value', 'contractEnd'].includes(sort)
      const rank = { weights: params.weights, sort, desc: reversed ? !firstDesc : null, limit: 25 }
      const ranked = rankMoneyball(rows, rank)
      const out = new Out()
      out.f64(ranked.total)
      for (const r of ranked.rows) writeRow(out, r, evaluated)
      files.set(`${rankName}.bin`, out.done())
      return { name: rankName, request: rankRequest(db, model, name, rank) }
    })
    // poids différents de ceux de l'évaluation : le score est recalculé au classement
    if (name === 'all') {
      const rank = { weights: { gain: 0, surplus: 1.5, perf: 2, contract: 0.25, tier: 3 }, sort: 'score' as const, limit: 40 }
      const out = new Out()
      const ranked = rankMoneyball(rows, rank)
      out.f64(ranked.total)
      for (const r of ranked.rows) writeRow(out, r, evaluated)
      files.set(`rank-${name}-weights.bin`, out.done())
      ranks.push({ name: `rank-${name}-weights`, request: rankRequest(db, model, name, rank) })
    }
    return { name, request: evalRequest(db, request, slots, filters, params), ranks, parts: slotParts(evaluated).length }
  })

  files.set('cases.json', json(withShared({ stats: SEASON_STATS, detailedPlayers: DETAILED_PLAYERS, today: GAME_DATE, rating, search, eval: evals })))
  return files
}

function json(value: unknown): Uint8Array {
  return new TextEncoder().encode(`${JSON.stringify(value)}\n`)
}

/** Blocs répétés d'une demande à l'autre, rangés une seule fois. */
const SHARED_KEYS = new Set(['rating', 'request', 'model', 'textRank', 'allowed'])

function withShared(value: unknown) {
  const shared: unknown[] = []
  const index = new Map<string, number>()
  const walk = (v: unknown, key: string): unknown => {
    if (!v || typeof v !== 'object') return v
    const out = Array.isArray(v) ? v.map((x) => walk(x, '')) : Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x, k)]))
    if (!SHARED_KEYS.has(key)) return out
    const text = JSON.stringify(out)
    if (text.length < 200) return out
    let i = index.get(text)
    if (i === undefined) {
      i = shared.push(out) - 1
      index.set(text, i)
    }
    return `@${i}`
  }
  const cases = walk(value, '')
  return { shared, cases }
}
