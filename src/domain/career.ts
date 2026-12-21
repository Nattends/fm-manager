import type { HistoryEntry } from './history'
import type { SeasonStats } from './scouting'

/**
 * Carrière d'un joueur, saison par saison : club(s) et stats cumulées de chaque saison.
 * La saison change au 1er juillet (comme dans `planning.ts`) ; les stats d'un instantané sont cumulées
 * depuis le début de la saison en cours, donc celles de la saison sont lues sur son dernier instantané
 * qui les connaît.
 */

export interface CareerSeason {
  /** « 2026/27 ». */
  label: string
  /** Premier jour de la saison (1er juillet), AAAA-MM-JJ. */
  start: string
  /** Clubs du joueur pendant la saison, dans l'ordre chronologique ('' ignoré). */
  clubs: string[]
  /** Premier instantané de la saison. */
  first: HistoryEntry
  /** Dernier instantané de la saison. */
  last: HistoryEntry
  /**
   * Instantané retenu pour les stats : le dernier de la saison qui connaît les stats détaillées,
   * sinon le dernier qui connaît des minutes, sinon le dernier. Different de `last` quand les dernières
   * lectures ne savent pas (encore) ces chiffres.
   */
  ref: HistoryEntry
  /** Stats détaillées au moment de `ref`, null si aucune lecture de la saison ne les connaît. */
  stats: SeasonStats | null
}

/** Date de jeu (AAAA-MM-JJ) → premier jour de la saison qui la contient (1er juillet). */
export function seasonStartOf(gameDate: string): string {
  const year = Number(gameDate.slice(0, 4))
  const month = Number(gameDate.slice(5, 7))
  return `${month >= 7 ? year : year - 1}-07-01`
}

/** Premier jour de saison (AAAA-07-01) → libellé « 2026/27 ». */
export function seasonLabel(start: string): string {
  const y = Number(start.slice(0, 4))
  return `${y}/${String((y + 1) % 100).padStart(2, '0')}`
}

/** Saisons d'un historique, de la plus récente à la plus ancienne. */
export function careerSeasons(entries: HistoryEntry[]): CareerSeason[] {
  const byStart = new Map<string, HistoryEntry[]>()
  for (const e of [...entries].sort((a, b) => a.gameDate.localeCompare(b.gameDate))) {
    const start = seasonStartOf(e.gameDate)
    const group = byStart.get(start)
    if (group) group.push(e)
    else byStart.set(start, [e])
  }
  return [...byStart.entries()]
    .map(([start, group]) => {
      const clubs: string[] = []
      for (const e of group) if (e.data.club && !clubs.includes(e.data.club)) clubs.push(e.data.club)
      const last = group[group.length - 1]
      const backwards = [...group].reverse()
      const ref = backwards.find((e) => e.data.stats != null) ?? backwards.find((e) => e.data.minutes != null) ?? last
      return { label: seasonLabel(start), start, clubs, first: group[0], last, ref, stats: ref.data.stats ?? null }
    })
    .sort((a, b) => b.start.localeCompare(a.start))
}
