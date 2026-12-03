import { invoke } from '@tauri-apps/api/core'
import { rawScouting } from '@/data/fmSave'
import type { GameDate } from '@/domain/fmSave'
import { computeBestScores, computePartScores } from '@/lib/fastRating'
import {
  buildModel, evalRequest, evaluatedSlots, evaluateMoneyball, hydrateRows, modelFromView, modelRequest, rowsFromEval, slotParts, type CompactRow,
  type MoneyballFilters, type MoneyballModel, type MoneyballParams, type MoneyballRow, type ModelView, type TeamSlot,
} from '@/domain/moneyball'
import { getRatingParams } from '@/domain/rating'
import type { ScoutDb } from '@/domain/scouting'
import type { ModelArgs, WorkerRequest, WorkerResponse } from '@/workers/moneyball.worker'

/**
 * Calculs Moneyball en Rust (`scout_moneyball.rs`, hors du fil de l'interface, sur tous les cœurs). En repli (base
 * d'un ancien format, fichier remplacé, hors de Tauri) : dans un worker, sinon sur place.
 */

type Pending = { resolve: (v: unknown) => void; reject: (e: Error) => void }

let worker: Worker | null | undefined
let nextId = 1
const pending = new Map<number, Pending>()
const stamps = new WeakMap<ScoutDb, number>()
let nextStamp = 1
/** Base actuellement chargée dans le worker (son numéro) et promesse de son envoi. */
let sent: { stamp: number; ready: Promise<unknown> } | null = null

function getWorker(): Worker | null {
  if (worker !== undefined) return worker
  try {
    worker = new Worker(new URL('../workers/moneyball.worker.ts', import.meta.url), { type: 'module' })
    worker.onmessage = (e: MessageEvent<WorkerResponse>) => {
      const p = pending.get(e.data.id)
      if (!p) return
      pending.delete(e.data.id)
      if (e.data.ok) p.resolve(e.data.result)
      else p.reject(new Error(e.data.error))
    }
    worker.onerror = (e) => {
      // worker cassé : les demandes en cours échouent, les suivantes se font sur place
      for (const p of pending.values()) p.reject(new Error(e.message || 'worker Moneyball arrêté'))
      pending.clear()
      worker?.terminate()
      worker = null
      sent = null
    }
  } catch (e) {
    console.warn('Worker Moneyball indisponible, calcul sur place', e)
    worker = null
  }
  return worker
}

type Body = WorkerRequest extends infer R ? R extends unknown ? Omit<R, 'id'> : never : never

function post<T>(w: Worker, body: Body, transfer: Transferable[] = []): Promise<T> {
  const id = nextId++
  return new Promise<T>((resolve, reject) => {
    pending.set(id, { resolve: resolve as (v: unknown) => void, reject })
    w.postMessage({ ...body, id }, transfer)
  })
}

/** Worker prêt avec cette base (envoyée une seule fois), ou null s'il faut calculer sur place. */
async function ready(db: ScoutDb): Promise<{ w: Worker; stamp: number } | null> {
  const bytes = rawScouting(db)
  const w = bytes ? getWorker() : null
  if (!w || !bytes) return null
  let stamp = stamps.get(db)
  if (stamp === undefined) {
    stamp = nextStamp++
    stamps.set(db, stamp)
  }
  if (sent?.stamp !== stamp) {
    // copie : la base de la page garde ses octets (les joueurs pointent dedans)
    sent = { stamp, ready: post(w, { kind: 'db', stamp, bytes: bytes.slice() }) }
  }
  await sent.ready
  return { w, stamp }
}

/** Modèle de marché et de rendement appris sur la base. */
export async function computeModel(db: ScoutDb, today: GameDate, args: ModelArgs): Promise<MoneyballModel> {
  try {
    const view = await invoke<ModelView>('fm_moneyball_model', { request: modelRequest(db, args.roles, today, args.params, args.modelKey) })
    return modelFromView(db, view, args.params)
  } catch (e) {
    console.warn('Moneyball en Rust indisponible, calcul TypeScript', e)
  }
  // meilleures notes en Rust (le worker n'y a pas accès), en même temps que l'envoi de la base au worker
  const [r, best] = await Promise.all([ready(db), computeBestScores(db, args.roles)])
  if (!r) return buildModel(db, args.roles, today, args.params)
  return post<MoneyballModel>(r.w, { kind: 'model', stamp: r.stamp, ratingParams: getRatingParams(), today, model: args, best })
}

/** Joueurs de la base évalués pour l'équipe (voir `evaluateMoneyball`). */
export async function computeRows(
  db: ScoutDb, model: MoneyballModel, args: ModelArgs, team: TeamSlot[], filters: MoneyballFilters, today: GameDate, params: MoneyballParams,
): Promise<MoneyballRow[]> {
  try {
    const request = evalRequest(db, modelRequest(db, args.roles, today, args.params, args.modelKey), team, filters, params)
    const buf = await invoke<ArrayBuffer>('fm_moneyball_eval', { request })
    return rowsFromEval(db, model, team, filters, new Float64Array(buf))
  } catch (e) {
    console.warn('Moneyball en Rust indisponible, calcul TypeScript', e)
  }
  const [r, tenths] = await Promise.all([ready(db), computePartScores(db, slotParts(evaluatedSlots(team, filters)))])
  if (!r) return evaluateMoneyball(db, model, team, filters, today, params, tenths)
  const rows = await post<CompactRow[]>(r.w, {
    kind: 'eval', stamp: r.stamp, ratingParams: getRatingParams(), today, model: args, team, filters, params, tenths,
  }, tenths ? [tenths.buffer] : [])
  return hydrateRows(db, team, rows)
}
