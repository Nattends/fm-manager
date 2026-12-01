import type { ScoutDb, ScoutLeague } from './scouting'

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

/** Nom affiché d'un championnat, avec le numéro du groupe quand la division en a plusieurs ; '' si inconnu. */
export function leagueLabel(league: ScoutLeague | undefined): string {
  if (!league) return ''
  const name = leagueName(league.rule)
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
