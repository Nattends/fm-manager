import type { ScoutDb, ScoutLeague, ScoutPlayer } from './scouting'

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

/** Liste des championnats de la base avec leur taille et leur niveau. */
export function leagueTable(db: Pick<ScoutDb, 'clubs' | 'leagues'> & { players: readonly Pick<ScoutPlayer, 'club'>[] }, clubLevels: Float32Array, minClubs = LEAGUE_MIN_CLUBS): LeagueRow[] {
  const levels = leagueLevels(db, clubLevels, minClubs)
  const rows: LeagueRow[] = db.leagues.map((l, i) => ({
    league: i, label: leagueLabel(l), nation: l.nation, clubs: 0, ratedClubs: 0, players: 0, level: levels[i], bestClub: -1, bestClubLevel: NaN,
  }))
  db.clubs.forEach((c, i) => {
    const row = rows[c.league]
    if (c.league < 0 || !row) return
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
    if (league >= 0 && rows[league]) rows[league].players++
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
