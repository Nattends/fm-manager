import {
  buildModel, compactRows, evaluateMoneyball, type MoneyballFilters, type MoneyballModel, type MoneyballParams, type TeamSlot,
} from '@/domain/moneyball'
import type { GameDate } from '@/domain/fmSave'
import { getRatingParams, setRatingParams, type RatingParams } from '@/domain/rating'
import { decodeScouting, type ScoutDb } from '@/domain/scouting'
import type { RoleDefinition } from '@/domain/types'

/**
 * Worker du Moneyball : apprentissage du modèle et évaluation de toute la base hors du fil de l'interface.
 * La base est décodée ici à partir de ses octets (envoyés une fois par base) ; les lignes repartent sans
 * leurs objets (`CompactRow`), recomposées côté page par `hydrateRows`.
 */

export interface ModelArgs {
  modelKey: string
  roles: RoleDefinition[]
  params: MoneyballParams
}

export type WorkerRequest =
  | { id: number; kind: 'db'; stamp: number; bytes: Uint8Array }
  | { id: number; kind: 'model'; stamp: number; ratingParams: RatingParams; today: GameDate; model: ModelArgs }
  | {
    id: number; kind: 'eval'; stamp: number; ratingParams: RatingParams; today: GameDate; model: ModelArgs
    team: TeamSlot[]; filters: MoneyballFilters; params: MoneyballParams
  }

export type WorkerResponse =
  | { id: number; ok: true; result: unknown }
  | { id: number; ok: false; error: string }

const ctx = self as unknown as {
  onmessage: ((e: MessageEvent<WorkerRequest>) => void) | null
  postMessage(message: WorkerResponse): void
}

let db: { stamp: number; db: ScoutDb } | null = null
/** Derniers modèles appris (clé du modèle → modèle), pour la base courante. */
const models = new Map<string, MoneyballModel>()

function applyRatingParams(next: RatingParams) {
  if (JSON.stringify(next) !== JSON.stringify(getRatingParams())) setRatingParams(next)
}

function modelFor(today: GameDate, args: ModelArgs): MoneyballModel {
  let m = models.get(args.modelKey)
  if (!m) {
    m = buildModel(db!.db, args.roles, today, args.params)
    models.set(args.modelKey, m)
    if (models.size > 3) models.delete(models.keys().next().value!)
  }
  return m
}

ctx.onmessage = (e) => {
  const req = e.data
  try {
    if (req.kind === 'db') {
      const decoded = decodeScouting(req.bytes)
      if (!decoded) throw new Error('base de scouting illisible')
      db = { stamp: req.stamp, db: decoded }
      models.clear()
      ctx.postMessage({ id: req.id, ok: true, result: null })
      return
    }
    if (db?.stamp !== req.stamp) throw new Error('base de scouting absente du worker')
    applyRatingParams(req.ratingParams)
    const model = modelFor(req.today, req.model)
    if (req.kind === 'model') {
      ctx.postMessage({ id: req.id, ok: true, result: model })
      return
    }
    const rows = evaluateMoneyball(db.db, model, req.team, req.filters, req.today, req.params)
    ctx.postMessage({ id: req.id, ok: true, result: compactRows(rows) })
  } catch (err) {
    ctx.postMessage({ id: req.id, ok: false, error: String(err) })
  }
}
