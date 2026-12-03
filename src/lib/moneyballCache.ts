import { clubLevels, type MoneyballModel } from '@/domain/moneyball'
import { ratingParamsVersion } from '@/domain/rating'
import { bestScores, type ScoutDb } from '@/domain/scouting'
import type { RoleDefinition } from '@/domain/types'
import type { Evaluated } from '@/lib/moneyballWorker'

/**
 * Cache mémoire des calculs Moneyball (modèle de marché et évaluations par tactique/filtres).
 * Conservé entre les changements d'onglets et vidé automatiquement quand la sauvegarde est rafraîchie
 * (`refreshScouting` dans `src/data/fmSave.ts`) ou que la référence `ScoutDb` change.
 */
const MAX_EVAL_ENTRIES = 6

let cachedDb: ScoutDb | null = null
let cachedModelKey: string | null = null
let cachedModel: MoneyballModel | null = null
const cachedEvals = new Map<string, Evaluated>()

export interface ClubScoresCache {
  scores: Float32Array
  levels: Float32Array
  order: number[]
}

let cachedClubScoresKey: string | null = null
let cachedClubScores: ClubScoresCache | null = null
const cachedYouth = new Map<string, unknown>()

function ensureDb(db: ScoutDb) {
  if (cachedDb !== db) {
    cachedDb = db
    cachedModelKey = null
    cachedModel = null
    cachedClubScoresKey = null
    cachedClubScores = null
    cachedEvals.clear()
  }
}

/** Vide entièrement les caches mémoire (appelé lors d'un rafraîchissement de la sauvegarde). */
export function clearMoneyballCache(): void {
  cachedDb = null
  cachedModelKey = null
  cachedModel = null
  cachedClubScoresKey = null
  cachedClubScores = null
  cachedEvals.clear()
  cachedYouth.clear()
}

/**
 * Meilleure note de chaque joueur (`bestRoles` : rôles avec ballon et rôles perso, comme le Scouting), niveau de chaque
 * club (réglages par défaut de `clubLevels`) et clubs du plus fort au plus faible ; calculé une fois par base et par rôles.
 */
export function clubScores(db: ScoutDb, bestRoles: RoleDefinition[]): ClubScoresCache {
  const key = `${ratingParamsVersion()}|${bestRoles.map((r) => `${r.id}:${JSON.stringify(r.weights)}`).join('|')}`
  const hit = getCachedClubScores(db, key)
  if (hit) return hit
  const scores = bestScores(db, bestRoles).scores
  const levels = clubLevels(db, scores)
  const lv = (i: number) => (Number.isNaN(levels[i]) ? -1 : levels[i])
  const order = db.clubs.map((_, i) => i).sort((a, b) => lv(b) - lv(a))
  const value = { scores, levels, order }
  setCachedClubScores(db, key, value)
  return value
}

export function getCachedClubScores(db: ScoutDb, key: string): ClubScoresCache | null {
  return cachedDb === db && cachedClubScoresKey === key ? cachedClubScores : null
}

export function setCachedClubScores(db: ScoutDb, key: string, value: ClubScoresCache): void {
  ensureDb(db)
  cachedClubScoresKey = key
  cachedClubScores = value
}

export function getCachedYouth<T>(key: string): T | null {
  return (cachedYouth.get(key) as T | undefined) ?? null
}

export function setCachedYouth<T>(key: string, value: T): void {
  cachedYouth.set(key, value)
}

export function clearYouthCache(key?: string): void {
  if (key) cachedYouth.delete(key)
  else cachedYouth.clear()
}

export function getCachedMoneyballModel(db: ScoutDb, key: string): MoneyballModel | null {
  return cachedDb === db && cachedModelKey === key ? cachedModel : null
}

export function setCachedMoneyballModel(db: ScoutDb, key: string, model: MoneyballModel): void {
  ensureDb(db)
  if (cachedModelKey !== key) cachedEvals.clear()
  cachedModelKey = key
  cachedModel = model
}

export function getCachedMoneyballRows(db: ScoutDb, key: string): Evaluated | null {
  if (cachedDb !== db) return null
  const hit = cachedEvals.get(key)
  if (!hit) return null
  // Rafraîchit l'ordre LRU
  cachedEvals.delete(key)
  cachedEvals.set(key, hit)
  return hit
}

export function setCachedMoneyballRows(db: ScoutDb, key: string, rows: Evaluated): void {
  ensureDb(db)
  cachedEvals.delete(key)
  cachedEvals.set(key, rows)
  if (cachedEvals.size > MAX_EVAL_ENTRIES) {
    const oldest = cachedEvals.keys().next().value
    if (oldest !== undefined) cachedEvals.delete(oldest)
  }
}
