import { clubLogoKey } from './clubMatch'

/**
 * File des logos de club à chercher sur Transfermarkt (logique pure de `lib/clubLogos.ts`) :
 * d'abord les logos affichés à l'écran (le plus récemment demandé en premier), puis le téléchargement de tous les clubs.
 */

/** Logo demandé par des composants affichés. */
export interface LogoDemand {
  name: string
  /** Composants qui l'affichent encore. */
  count: number
  /** Lot de la dernière demande (plus grand = plus récent ; logos montés ensemble = même lot). */
  at: number
}

export interface LogoJob {
  key: string
  name: string
  /** Vient du téléchargement de tous les clubs (pas d'un logo affiché). */
  bulk: boolean
}

/**
 * Prochain logo à chercher : un logo affiché du lot de demandes le plus récent (le premier dans l'ordre de `demands`
 * à égalité), sinon le suivant de `bulk`,
 * en sautant ceux déjà en cache (`known`) ou déjà tentés pendant la session ; null s'il n'y a plus rien.
 */
export function nextLogoJob(
  demands: ReadonlyMap<string, LogoDemand>,
  bulk: readonly { key: string; name: string }[],
  known: (key: string) => boolean,
  attempted: ReadonlySet<string>,
): LogoJob | null {
  let best: LogoJob | null = null
  let bestAt = -Infinity
  for (const [key, d] of demands) {
    if (d.count <= 0 || known(key) || attempted.has(key) || d.at <= bestAt) continue
    best = { key, name: d.name, bulk: false }
    bestAt = d.at
  }
  if (best) return best
  const next = bulk.find((b) => !known(b.key) && !attempted.has(b.key))
  return next ? { key: next.key, name: next.name, bulk: true } : null
}

/**
 * Clubs dont il faut télécharger le logo (tous les clubs de la base qui ont des joueurs), du plus fourni au moins fourni,
 * un seul par clé de cache.
 */
export function clubsToPrefetch(clubs: readonly { name: string }[], players: readonly { club: number }[]): { key: string; name: string }[] {
  const count = new Uint32Array(clubs.length)
  for (const p of players) if (p.club >= 0 && p.club < clubs.length) count[p.club]++
  const order = clubs.map((_, i) => i).filter((i) => count[i] > 0).sort((a, b) => count[b] - count[a] || a - b)
  const seen = new Set<string>()
  const list: { key: string; name: string }[] = []
  for (const i of order) {
    const name = clubs[i].name.trim()
    const key = clubLogoKey(name)
    if (!key || seen.has(key)) continue
    seen.add(key)
    list.push({ key, name })
  }
  return list
}
