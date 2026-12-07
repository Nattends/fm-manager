// Effectif d'un club de la base de scouting (onglet Leagues) : joueurs groupés par ligne, prêts entrants et sortants.
import { primaryPosition } from './moneyball'
import type { Position } from './positions'
import type { ScoutPlayer } from './scouting'

export type SquadLine = 'gk' | 'def' | 'mid' | 'att'
/** Groupes affichés, dans l'ordre : lignes, puis joueurs prêtés ailleurs. */
export type SquadGroup = SquadLine | 'out'
export const SQUAD_GROUPS: SquadGroup[] = ['gk', 'def', 'mid', 'att', 'out']

const LINE_OF: Record<Position, SquadLine> = {
  GK: 'gk',
  DL: 'def', DC: 'def', DR: 'def', WBL: 'def', WBR: 'def',
  DM: 'mid', ML: 'mid', MC: 'mid', MR: 'mid',
  AML: 'att', AMC: 'att', AMR: 'att', ST: 'att',
}

export function lineOfPosition(pos: Position | null): SquadLine | null {
  return pos ? LINE_OF[pos] : null
}

export interface ClubSquadRow {
  player: ScoutPlayer
  /** Meilleure note (NaN si inconnue). */
  score: number
  /** Index du rôle de cette note dans la liste de rôles, -1 = aucun. */
  role: number
  /** Ligne du poste principal (milieu à défaut de poste connu). */
  line: SquadLine
  /** Prêté au club (`in`), prêté ailleurs par le club (`out`), ou non. */
  loan: 'in' | 'out' | null
}

export function groupOf(row: ClubSquadRow): SquadGroup {
  return row.loan === 'out' ? 'out' : row.line
}

/**
 * Joueurs d'un club : ceux qui y jouent (prêtés au club compris) et ceux qu'il a prêtés ailleurs.
 * `scores` / `best` : meilleure note et son rôle par index de joueur (`bestScores`).
 */
export function clubSquad(
  players: readonly ScoutPlayer[], club: number, scores: ArrayLike<number>, best?: ArrayLike<number>,
): ClubSquadRow[] {
  if (club < 0) return []
  const rows: ClubSquadRow[] = []
  for (const p of players) {
    const here = p.club === club
    if (!here && p.owner !== club) continue
    const score = scores[p.index]
    rows.push({
      player: p,
      score: score === undefined ? NaN : score,
      role: best?.[p.index] ?? -1,
      line: lineOfPosition(primaryPosition(p)) ?? 'mid',
      loan: here ? (p.owner >= 0 && p.owner !== club ? 'in' : null) : 'out',
    })
  }
  return sortClubSquad(rows, 'line')
}

export type ClubSquadSort = 'line' | 'name' | 'age' | 'rating' | 'ca' | 'pa' | 'value' | 'wage' | 'contract' | 'avgRating' | 'minutes'

/** Sens d'un premier clic : meilleures valeurs d'abord ; lignes, noms, plus jeunes et contrats les plus courts d'abord. */
export function squadDescending(sort: ClubSquadSort): boolean {
  return !(sort === 'line' || sort === 'name' || sort === 'age' || sort === 'contract')
}

const dateKey = (d: { year: number; day: number } | null) => (d ? d.year * 400 + d.day : null)

/** Valeur triée d'une ligne (null = inconnue, toujours en dernier). L'âge se trie par date de naissance inversée. */
function keyOf(r: ClubSquadRow, sort: Exclude<ClubSquadSort, 'line' | 'name'>): number | null {
  const p = r.player
  switch (sort) {
    case 'age': return -(dateKey(p.birth) ?? 0)
    case 'rating': return Number.isNaN(r.score) ? null : r.score
    case 'ca': return p.ca
    case 'pa': return p.pa
    case 'value': return p.value
    case 'wage': return p.wage
    case 'contract': return dateKey(p.contractEnd)
    case 'avgRating': return p.avgRating
    case 'minutes': return p.stats?.minutes ?? null
  }
}

/** Trie l'effectif ; `line` = par groupe (lignes puis prêtés ailleurs), meilleure note d'abord dans chaque groupe. */
export function sortClubSquad(rows: readonly ClubSquadRow[], sort: ClubSquadSort, desc = squadDescending(sort)): ClubSquadRow[] {
  const dir = desc ? -1 : 1
  const byScore = (a: ClubSquadRow, b: ClubSquadRow) => {
    const ua = Number.isNaN(a.score), ub = Number.isNaN(b.score)
    if (ua || ub) return ua === ub ? 0 : ua ? 1 : -1
    return b.score - a.score
  }
  const byName = (a: ClubSquadRow, b: ClubSquadRow) => a.player.name.localeCompare(b.player.name)
  let cmp: (a: ClubSquadRow, b: ClubSquadRow) => number
  if (sort === 'line') {
    cmp = (a, b) => dir * (SQUAD_GROUPS.indexOf(groupOf(a)) - SQUAD_GROUPS.indexOf(groupOf(b))) || byScore(a, b) || byName(a, b)
  } else if (sort === 'name') {
    cmp = (a, b) => dir * byName(a, b)
  } else {
    cmp = (a, b) => {
      const ka = keyOf(a, sort), kb = keyOf(b, sort)
      if (ka === null || kb === null) return ka === kb ? byScore(a, b) || byName(a, b) : ka === null ? 1 : -1
      return dir * (ka - kb) || byScore(a, b) || byName(a, b)
    }
  }
  return [...rows].sort(cmp)
}
