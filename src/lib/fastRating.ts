import { invoke } from '@tauri-apps/api/core'
import { useEffect, useState } from 'react'
import type { GameDate } from '@/domain/fmSave'
import {
  bestScoresKey, bestScoresPayload, cachedBestScores, partsPayload, searchFromRust, searchRequest, searchScouts, setBestScores, type BestScores,
  type RolePart, type ScoutDb, type ScoutFilters, type ScoutRow,
} from '@/domain/scouting'
import type { RoleDefinition } from '@/domain/types'

/**
 * Notes de toute la base de scouting calculées en Rust (`scout_rating.rs`, sur tous les cœurs, une vingtaine de fois
 * plus vite), identiques à celles du calcul TypeScript. En cas d'échec (base d'un ancien format, fichier remplacé,
 * hors de Tauri), on laisse le calcul TypeScript se faire.
 */

/** Évite de redemander une liste de rôles en cours de calcul. */
const pending = new WeakMap<ScoutDb, Map<string, Promise<BestScores | null>>>()

/** Meilleures notes calculées en Rust et mises en cache (voir `bestScores`) ; null si le calcul Rust a échoué. */
export function computeBestScores(db: ScoutDb, roles: readonly RoleDefinition[]): Promise<BestScores | null> {
  const hit = cachedBestScores(db, roles)
  if (hit) return Promise.resolve(hit)
  const key = bestScoresKey(roles)
  const byKey = pending.get(db) ?? new Map<string, Promise<BestScores | null>>()
  pending.set(db, byKey)
  let promise = byKey.get(key)
  if (!promise) {
    promise = invoke<ArrayBuffer>('fm_scout_best', { request: bestScoresPayload(db, roles) })
      .then((buf) => {
        const n = db.players.length
        if (buf.byteLength !== n * 6) throw new Error('réponse inattendue')
        // copies alignées : notes (f32) puis rôles (i16), petit-boutiste comme les processeurs x86
        const value = { scores: new Float32Array(buf.slice(0, n * 4)), best: new Int16Array(buf.slice(n * 4)) }
        if (bestScoresKey(roles) === key) setBestScores(db, roles, value)
        return value
      })
      .catch((e: unknown) => {
        console.warn('Notes en Rust indisponibles, calcul TypeScript', e)
        return null
      })
      .finally(() => byKey.delete(key))
    byKey.set(key, promise)
  }
  return promise
}

/** Notes de chaque joueur sur des couples rôle / poste, en dixièmes (voir `scoutRater`) ; null si le calcul Rust a échoué. */
export async function computePartScores(db: ScoutDb, parts: readonly RolePart[]): Promise<Uint16Array | null> {
  if (!parts.length) return null
  try {
    const buf = await invoke<ArrayBuffer>('fm_scout_rate', partsPayload(db, parts))
    return buf.byteLength === db.players.length * parts.length * 2 ? new Uint16Array(buf) : null
  } catch (e) {
    console.warn('Notes en Rust indisponibles, calcul TypeScript', e)
    return null
  }
}

/** Recherche dans la base (`searchScouts`) calculée en Rust ; en cas d'échec, calcul TypeScript. */
export async function searchScoutsFast(db: ScoutDb, f: ScoutFilters, today: GameDate, freeLabel = ''): Promise<{ rows: ScoutRow[]; total: number }> {
  try {
    const buf = await invoke<ArrayBuffer>('fm_scout_search', { request: searchRequest(db, f, today, freeLabel) })
    return searchFromRust(db, f, today, buf)
  } catch (e) {
    console.warn('Recherche en Rust indisponible, calcul TypeScript', e)
    return searchScouts(db, f, today, freeLabel)
  }
}

/**
 * Vrai quand les meilleures notes de la base pour ces rôles sont prêtes (calculées en Rust, ou calcul Rust impossible :
 * la page les calculera elle-même). Sans base, vrai tout de suite.
 */
export function useBestScoresReady(db: ScoutDb | null | undefined, roles: readonly RoleDefinition[]): boolean {
  const key = bestScoresKey(roles)
  const cached = !!db && cachedBestScores(db, roles) !== null
  const [done, setDone] = useState<{ db: ScoutDb; key: string } | null>(null)
  useEffect(() => {
    if (!db || cached) return
    let cancelled = false
    void computeBestScores(db, roles).then(() => {
      if (!cancelled) setDone({ db, key })
    })
    return () => { cancelled = true }
  }, [db, roles, key, cached])
  return !db || cached || (done?.db === db && done.key === key)
}
