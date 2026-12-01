import type { MoneyballModel, MoneyballRow } from '@/domain/moneyball'
import type { ScoutDb } from '@/domain/scouting'

/**
 * Cache mémoire des calculs Moneyball (modèle de marché et évaluations par tactique/filtres).
 * Conservé entre les changements d'onglets et vidé automatiquement quand la sauvegarde est rafraîchie
 * (`refreshScouting` dans `src/data/fmSave.ts`) ou que la référence `ScoutDb` change.
 */
const MAX_EVAL_ENTRIES = 6

let cachedDb: ScoutDb | null = null
let cachedModelKey: string | null = null
let cachedModel: MoneyballModel | null = null
const cachedEvals = new Map<string, MoneyballRow[]>()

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

export function getCachedMoneyballRows(db: ScoutDb, key: string): MoneyballRow[] | null {
  if (cachedDb !== db) return null
  const hit = cachedEvals.get(key)
  if (!hit) return null
  // Rafraîchit l'ordre LRU
  cachedEvals.delete(key)
  cachedEvals.set(key, hit)
  return hit
}

export function setCachedMoneyballRows(db: ScoutDb, key: string, rows: MoneyballRow[]): void {
  ensureDb(db)
  cachedEvals.delete(key)
  cachedEvals.set(key, rows)
  if (cachedEvals.size > MAX_EVAL_ENTRIES) {
    const oldest = cachedEvals.keys().next().value
    if (oldest !== undefined) cachedEvals.delete(oldest)
  }
}
