import { nationName } from './nationalities'
import { normalizeText } from './photoMatch'
import type { ScoutDb, ScoutLeague, ScoutPlayer } from './scouting'
import { matchesNormalized, searchWords } from './search'

/**
 * Championnats de la base de scouting (décodés depuis les fichiers de règles du jeu, voir `parse_leagues` dans
 * src-tauri/src/fm_save.rs) : nom lisible et niveau.
 */

/** Clubs de niveau connu minimum pour qu'un championnat ait un niveau. */
export const LEAGUE_MIN_CLUBS = 3

/** Mots des règles réécrits. */
const WORDS: Record<string, string> = { prem: 'Premier', prm: 'Premier', champ: 'Championship', leag: 'League', exp: 'Expansion' }
/** Mots techniques des règles (format de la saison, places européennes…), retirés avec les nombres qui les précèdent. */
const NOISE = new Set(['default', 'money', 'onwards', 'other', 'cross', 'euro', 'teams', 'qualifiers', 'offset', 'year', 'relegation', 'no'])

/**
 * Nom lisible d'une règle : sans la nation, les années et les détails de format.
 * « eng_prem » → « Premier », « esp_second_b_group » → « Second B Group », « dan_prem_3_6_euro_teams » → « Premier ».
 */
export function leagueName(rule: string): string {
  const words = rule.split('_').slice(1)
  const kept: string[] = []
  for (const w of words) {
    if (NOISE.has(w)) {
      // « 3_6_euro_teams », « 18_teams », « 4_qualifiers » : les nombres vont avec le mot
      while (kept.length && /^\d+$/.test(kept[kept.length - 1])) kept.pop()
      continue
    }
    if (/^(19|20)\d\d$/.test(w)) continue
    kept.push(w)
  }
  const name = kept.map((w) => WORDS[w] ?? (w.length === 1 ? w.toUpperCase() : w[0].toUpperCase() + w.slice(1))).join(' ')
  return name || rule
}

/**
 * Nom affiché d'un championnat : nom complet du jeu, sinon nom tiré de la règle ; avec le numéro du groupe quand
 * plusieurs groupes ont le même nom ; '' si inconnu.
 */
export function leagueLabel(league: ScoutLeague | undefined): string {
  if (!league) return ''
  const name = league.fullName || leagueName(league.rule)
  return league.group ? `${name} (${league.group})` : name
}

/** Championnat d'un club (index), -1 si inconnu. */
export function clubLeague(db: Pick<ScoutDb, 'clubs'>, club: number): number {
  return club >= 0 ? db.clubs[club]?.league ?? -1 : -1
}

/**
 * Niveau de chaque championnat : moyenne des niveaux de ses clubs (`clubLevels`, par index de club),
 * NaN sous `minClubs` clubs de niveau connu.
 */
export function leagueLevels(db: Pick<ScoutDb, 'clubs' | 'leagues'>, clubLevels: Float32Array, minClubs = LEAGUE_MIN_CLUBS): Float32Array {
  const sum = new Float64Array(db.leagues.length)
  const count = new Uint32Array(db.leagues.length)
  db.clubs.forEach((c, i) => {
    const level = clubLevels[i]
    if (c.league < 0 || c.league >= db.leagues.length || level === undefined || Number.isNaN(level)) return
    sum[c.league] += level
    count[c.league]++
  })
  return Float32Array.from(sum, (s, l) => (count[l] >= minClubs ? s / count[l] : NaN))
}

/** Niveau du championnat d'un club, NaN si inconnu. */
export function clubLeagueLevel(db: Pick<ScoutDb, 'clubs'>, levels: Float32Array, club: number): number {
  const league = clubLeague(db, club)
  return league >= 0 ? levels[league] ?? NaN : NaN
}

/** Une ligne de la liste des championnats (onglet Leagues). */
export interface LeagueRow {
  league: number
  label: string
  nation: string
  /** Clubs du championnat, dont ceux de niveau connu. */
  clubs: number
  ratedClubs: number
  /** Joueurs de ses clubs (les prêtés comptent au club qui les accueille, comme pour `clubLevels`). */
  players: number
  /** Niveau du championnat, NaN si inconnu (voir `leagueLevels`). */
  level: number
  /** Club le plus fort (index), -1 si aucun club de niveau connu. */
  bestClub: number
  /** Niveau du club le plus fort, NaN si inconnu. */
  bestClubLevel: number
}

/**
 * Liste des championnats de la base avec leur taille et leur niveau. Seuls les championnats dont le niveau
 * est connu (au moins `minClubs` clubs notés) sont retournés : les autres ne sont ni calculés ni affichés
 * (onglet Leagues). Les index `league` restent ceux de `db.leagues` (le tableau n'est pas indexé dessus).
 */
export function leagueTable(db: Pick<ScoutDb, 'clubs' | 'leagues'> & { players: readonly Pick<ScoutPlayer, 'club'>[] }, clubLevels: Float32Array, minClubs = LEAGUE_MIN_CLUBS): LeagueRow[] {
  const levels = leagueLevels(db, clubLevels, minClubs)
  const rows: LeagueRow[] = []
  const byLeague = new Map<number, LeagueRow>()
  db.leagues.forEach((l, i) => {
    if (Number.isNaN(levels[i])) return // niveau inconnu : moins de minClubs clubs notés, championnat masqué
    const row: LeagueRow = { league: i, label: leagueLabel(l), nation: l.nation, clubs: 0, ratedClubs: 0, players: 0, level: levels[i], bestClub: -1, bestClubLevel: NaN }
    rows.push(row)
    byLeague.set(i, row)
  })
  db.clubs.forEach((c, i) => {
    const row = byLeague.get(c.league)
    if (!row) return
    row.clubs++
    const level = clubLevels[i]
    if (level === undefined || Number.isNaN(level)) return
    row.ratedClubs++
    if (row.bestClub < 0 || level > clubLevels[row.bestClub]) {
      row.bestClub = i
      row.bestClubLevel = level
    }
  })
  for (const p of db.players) {
    const league = p.club >= 0 ? db.clubs[p.club]?.league ?? -1 : -1
    const row = byLeague.get(league)
    if (row) row.players++
  }
  return rows
}

/** Un club d'un championnat (ligne dépliée sous le championnat dans l'onglet Leagues). */
export interface LeagueClubRow {
  club: number
  name: string
  nation: string
  /** Joueurs du club (les prêtés comptent au club qui les accueille, comme pour `clubLevels`). */
  players: number
  /** Niveau du club, NaN si inconnu (`clubLevels`). */
  level: number
  /** Meilleur joueur (index dans `players`) et sa meilleure note, -1 / NaN sans joueur noté. */
  bestPlayer: number
  bestScore: number
}

/** Clubs d'un championnat avec leur taille, leur niveau et leur meilleur joueur (`scores` = meilleure note par joueur). */
export function leagueClubs(
  db: Pick<ScoutDb, 'clubs'> & { players: readonly Pick<ScoutPlayer, 'club' | 'index'>[] },
  league: number, clubLevels: Float32Array, scores: ArrayLike<number>,
): LeagueClubRow[] {
  const byClub = new Map<number, LeagueClubRow>()
  db.clubs.forEach((c, i) => {
    if (c.league !== league || league < 0) return
    byClub.set(i, { club: i, name: c.name, nation: c.nation, players: 0, level: clubLevels[i] ?? NaN, bestPlayer: -1, bestScore: NaN })
  })
  if (!byClub.size) return []
  for (const p of db.players) {
    const row = byClub.get(p.club)
    if (!row) continue
    row.players++
    const score = scores[p.index]
    if (score === undefined || Number.isNaN(score)) continue
    if (row.bestPlayer < 0 || score > row.bestScore) { row.bestPlayer = p.index; row.bestScore = score }
  }
  return [...byClub.values()]
}

/**
 * Clubs de tous les championnats avec leur taille, leur niveau et leur meilleur joueur, indexés par championnat.
 * Comme `leagueClubs` mais en un seul passage sur les joueurs pour toutes les ligues : une recherche qui
 * déplie plusieurs championnats ne repasse pas sur toute la base à chaque frappe.
 */
export function allLeagueClubs(
  db: Pick<ScoutDb, 'clubs' | 'leagues'> & { players: readonly Pick<ScoutPlayer, 'club' | 'index'>[] },
  clubLevels: Float32Array, scores: ArrayLike<number>,
): LeagueClubRow[][] {
  const byLeague: LeagueClubRow[][] = db.leagues.map(() => [])
  const byClub = new Map<number, LeagueClubRow>()
  db.clubs.forEach((c, i) => {
    if (c.league < 0 || c.league >= db.leagues.length) return
    const row: LeagueClubRow = { club: i, name: c.name, nation: c.nation, players: 0, level: clubLevels[i] ?? NaN, bestPlayer: -1, bestScore: NaN }
    byLeague[c.league].push(row)
    byClub.set(i, row)
  })
  for (const p of db.players) {
    const row = byClub.get(p.club)
    if (!row) continue
    row.players++
    const score = scores[p.index]
    if (score === undefined || Number.isNaN(score)) continue
    if (row.bestPlayer < 0 || score > row.bestScore) { row.bestPlayer = p.index; row.bestScore = score }
  }
  return byLeague
}

/** Textes de recherche normalisés des clubs et championnats (nom + nation). */
interface LeagueSearchTexts {
  clubs: string[]
  leagues: string[]
}

const searchTextsCache = new WeakMap<Pick<ScoutDb, 'clubs' | 'leagues'>, { lang: string; texts: LeagueSearchTexts }>()

/**
 * Textes de recherche de chaque club et championnat (nom + nation dans la langue demandée, normalisés),
 * calculés une fois par base et par langue : une frappe ne normalise ensuite que la requête, sur le même
 * principe que `normalizedNames` pour les joueurs.
 */
export function leagueSearchTexts(db: Pick<ScoutDb, 'clubs' | 'leagues'>, lang: string): LeagueSearchTexts {
  let entry = searchTextsCache.get(db)
  if (!entry || entry.lang !== lang) {
    entry = {
      lang,
      texts: {
        clubs: db.clubs.map((c) => normalizeText(`${c.name} ${c.nation ? nationName(c.nation, lang) : ''} ${c.nation}`)),
        leagues: db.leagues.map((l) => normalizeText(`${leagueLabel(l)} ${l.nation ? nationName(l.nation, lang) : ''} ${l.nation}`)),
      },
    }
    searchTextsCache.set(db, entry)
  }
  return entry.texts
}

/** Résultat d'une recherche dans les championnats et leurs clubs. */
export interface LeagueSearchResult {
  /** Championnats dont le nom ou la nation correspond à la recherche. */
  leagues: Set<number>
  /** Clubs correspondants (nom ou nation), groupés par championnat. */
  clubs: Map<number, Set<number>>
}

/**
 * Championnats et clubs correspondant à une recherche (nom ou nation, insensible aux accents et à la casse,
 * comme `matchesSearch`) ; null si la requête est vide. Les textes normalisés sont mis en cache par base
 * (`leagueSearchTexts`) : seule la requête est normalisée à chaque frappe. `only` limite la recherche aux
 * championnats listés (ceux affichés, à niveau connu) : les autres ne sont ni cherchés ni retournés.
 */
export function searchLeaguesAndClubs(
  db: Pick<ScoutDb, 'clubs' | 'leagues'>, query: string, lang: string, only?: ReadonlySet<number>,
): LeagueSearchResult | null {
  const words = searchWords(query)
  if (!words.length) return null
  const texts = leagueSearchTexts(db, lang)
  const leagues = new Set<number>()
  texts.leagues.forEach((text, i) => {
    if ((!only || only.has(i)) && matchesNormalized(words, text)) leagues.add(i)
  })
  const clubs = new Map<number, Set<number>>()
  db.clubs.forEach((c, i) => {
    if (c.league < 0 || c.league >= db.leagues.length || (only && !only.has(c.league)) || !matchesNormalized(words, texts.clubs[i])) return
    let set = clubs.get(c.league)
    if (!set) { set = new Set(); clubs.set(c.league, set) }
    set.add(i)
  })
  return { leagues, clubs }
}

/**
 * Championnats à déplier automatiquement après une recherche : ceux ayant des clubs correspondants, seulement
 * si leur total reste sous `max`. Au-delà, aucun dépliage automatique : une recherche large monterait des
 * milliers de lignes de clubs, chacune demandant son logo (cherché en fond sur Transfermarkt), et bloquerait
 * la fenêtre. Les championnats restent listés et se déplient au clic.
 */
export function autoExpandLeagues(hits: LeagueSearchResult, max: number): Set<number> {
  let matched = 0
  for (const clubs of hits.clubs.values()) matched += clubs.size
  return matched <= max ? new Set(hits.clubs.keys()) : new Set()
}

export type LeagueSort = 'rank' | 'name' | 'nation' | 'clubs' | 'players' | 'level' | 'gap' | 'factor' | 'bonus' | 'best'

/** Compare deux nombres (NaN toujours en dernier). */
function cmpNum(a: number, b: number, dir: number): number {
  const ua = Number.isNaN(a), ub = Number.isNaN(b)
  if (ua || ub) return ua === ub ? 0 : ua ? 1 : -1
  return dir * (a - b)
}

/**
 * Trie les clubs d'un championnat comme la liste des championnats (`clubs`, `rank`, `gap`, `factor`, `bonus` = par
 * niveau) ; valeurs inconnues toujours en dernier, égalités départagées par niveau puis par nom.
 */
export function sortLeagueClubs(rows: readonly LeagueClubRow[], sort: LeagueSort, desc = leagueDescending(sort), nationOf: (code: string) => string = (c) => c): LeagueClubRow[] {
  const dir = desc ? -1 : 1
  const byLevel = (a: LeagueClubRow, b: LeagueClubRow, d = -1) => cmpNum(a.level, b.level, d)
  const byName = (a: LeagueClubRow, b: LeagueClubRow) => a.name.localeCompare(b.name)
  const levelSort = (a: LeagueClubRow, b: LeagueClubRow) => byLevel(a, b, dir) || b.players - a.players || byName(a, b)
  const cmp: Record<LeagueSort, (a: LeagueClubRow, b: LeagueClubRow) => number> = {
    rank: levelSort,
    name: (a, b) => dir * byName(a, b),
    nation: (a, b) => dir * nationOf(a.nation).localeCompare(nationOf(b.nation)) || byLevel(a, b) || byName(a, b),
    clubs: (a, b) => byLevel(a, b, dir) || byName(a, b),
    players: (a, b) => dir * (a.players - b.players) || byLevel(a, b) || byName(a, b),
    level: levelSort,
    gap: levelSort,
    factor: levelSort,
    bonus: levelSort,
    best: (a, b) => cmpNum(a.bestScore, b.bestScore, dir) || byLevel(a, b) || byName(a, b),
  }
  return [...rows].sort(cmp[sort])
}

/** Ordre par défaut de chaque tri : décroissant pour les nombres. */
export const leagueDescending = (sort: LeagueSort) => sort !== 'name' && sort !== 'nation'

/**
 * Trie les championnats ; valeurs inconnues toujours en dernier.
 * `nationOf` donne le nom affiché d'une nation (tri par nation, puis du plus fort au plus faible).
 * `gap`, `factor`, `bonus` et `rank` suivent le niveau (fonctions monotones du niveau, avec départage par clubs / nom).
 */
export function sortLeagues(rows: readonly LeagueRow[], sort: LeagueSort, desc = leagueDescending(sort), nationOf: (code: string) => string = (c) => c): LeagueRow[] {
  const dir = desc ? -1 : 1
  const byLevel = (a: LeagueRow, b: LeagueRow, d = -1) => {
    const ua = Number.isNaN(a.level), ub = Number.isNaN(b.level)
    if (ua || ub) return ua === ub ? b.clubs - a.clubs : ua ? 1 : -1
    return d * (a.level - b.level)
  }
  const byName = (a: LeagueRow, b: LeagueRow) => a.label.localeCompare(b.label)
  const levelSort = (a: LeagueRow, b: LeagueRow) => byLevel(a, b, dir) || byName(a, b)
  const cmp: Record<LeagueSort, (a: LeagueRow, b: LeagueRow) => number> = {
    rank: levelSort,
    name: (a, b) => dir * byName(a, b) || dir * nationOf(a.nation).localeCompare(nationOf(b.nation)),
    nation: (a, b) => dir * nationOf(a.nation).localeCompare(nationOf(b.nation)) || byLevel(a, b),
    clubs: (a, b) => dir * (a.clubs - b.clubs) || byLevel(a, b),
    players: (a, b) => dir * (a.players - b.players) || byLevel(a, b),
    level: levelSort,
    gap: levelSort,
    factor: levelSort,
    bonus: levelSort,
    best: (a, b) => cmpNum(a.bestClubLevel, b.bestClubLevel, dir) || byLevel(a, b) || byName(a, b),
  }
  return [...rows].sort(cmp[sort])
}

/** Identité de chaque championnat, indépendante de son index ; les groupes d'une même règle sont numérotés. */
function leagueKeys(db: Pick<ScoutDb, 'leagues'>): string[] {
  const seen = new Map<string, number>()
  return db.leagues.map((l) => {
    const key = `${l.nation}|${l.rule}`
    const n = seen.get(key) ?? 0
    seen.set(key, n + 1)
    return `${key}|${n}`
  })
}

/** Mêmes championnats dans une base relue (ceux qui ont disparu sont retirés). */
export function remapLeagues(from: Pick<ScoutDb, 'leagues'>, to: Pick<ScoutDb, 'leagues'>, leagues: ReadonlySet<number>): Set<number> {
  const keys = leagueKeys(from)
  const index = new Map(leagueKeys(to).map((k, i) => [k, i]))
  return new Set([...leagues].flatMap((l) => index.get(keys[l]) ?? []))
}
