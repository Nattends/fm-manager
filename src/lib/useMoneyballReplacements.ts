import { useEffect, useMemo, useState } from 'react'
import { toast } from 'sonner'
import {
  modelParamsKey, reachOf, squadClubIndex, teamSlots,
  type MoneyballFilters, type MoneyballModel, type MoneyballRank, type MoneyballRow, type TeamSlot,
} from '@/domain/moneyball'
import { ratingParamsVersion, rateRole } from '@/domain/rating'
import type { ReplacementSortKey, TacticTarget } from '@/domain/replacements'
import { scoutToday, type ScoutDb } from '@/domain/scouting'
import type { Player, RoleDefinition, Tactic } from '@/domain/types'
import {
  getCachedMoneyballModel, getCachedMoneyballRows, setCachedMoneyballModel, setCachedMoneyballRows,
} from '@/lib/moneyballCache'
import { computeModel, computeRows, rankEvaluated, type Evaluated } from '@/lib/moneyballWorker'
import { useMoneyballSettings } from '@/lib/scoringParams'

interface Options {
  db: ScoutDb | null | undefined
  player: Player
  squad: Player[]
  roles: RoleDefinition[]
  tactics: Tactic[]
  clubId: number
  slot: TacticTarget | null
  freeRole: RoleDefinition | null
  maxAge: number | null
  hideLoaned: boolean
  limit: number
  sort: ReplacementSortKey
  desc: boolean
}

interface Result {
  rows: MoneyballRow[]
  total: number
}

/** Garde la même valeur tant que sa clé ne change pas (évite de relancer un calcul long pour un réglage sans effet). */
function useStableBy<T>(value: T, key: string): T {
  const [kept, setKept] = useState({ value, key })
  if (kept.key !== key) {
    setKept({ value, key })
    return value
  }
  return kept.value
}

/** Postes équivalents à un rôle libre : le joueur sert de titulaire et les coéquipiers de doublures. */
export function freeRoleTeam(player: Player, squad: Player[], role: RoleDefinition): TeamSlot[] {
  const others = squad.filter((p) => p.id !== player.id && !p.onLoan)
  const rating = (p: Player, position: (typeof role.positions)[number]) => {
    const r = rateRole(p, role, position)
    return r.rated ? r.score : 0
  }
  return role.positions.map((position) => ({
    slotId: `free:${position}`,
    ip: { role, position },
    oop: { role, position },
    starter: rating(player, position),
    starterName: player.name,
    backup: others.reduce((best, p) => Math.max(best, rating(p, position)), 0),
  }))
}

/** Remplaçants de la base classés selon le tri Moneyball demandé, avec les plafonds « realistic for my club » toujours actifs. */
export function useMoneyballReplacements({ db, player, squad, roles, tactics, clubId, slot, freeRole, maxAge, hideLoaned, limit, sort, desc }: Options) {
  const params = useMoneyballSettings()
  const modelParams = useStableBy(params, modelParamsKey(params))
  const evalParams = useStableBy(params, JSON.stringify({ ...params, weights: null }))
  const bestRoles = useMemo(() => roles.filter((r) => r.phase !== 'oop'), [roles])
  const modelKey = useMemo(
    () => `${ratingParamsVersion()}|${bestRoles.map((r) => `${r.id}:${JSON.stringify(r.weights)}`).join('|')}|${modelParamsKey(modelParams)}`,
    [bestRoles, modelParams])
  const today = useMemo(() => (db ? scoutToday(db) : null), [db])
  const [builtModel, setBuiltModel] = useState<{ db: ScoutDb; key: string; model: MoneyballModel } | null>(null)
  const cachedModel = db ? getCachedMoneyballModel(db, modelKey) : null
  const model = cachedModel ?? (builtModel && builtModel.db === db && builtModel.key === modelKey ? builtModel.model : null)
  const modelArgs = useMemo(() => ({ modelKey, roles: bestRoles, params: modelParams }), [modelKey, bestRoles, modelParams])
  const [failure, setFailure] = useState<{ key: string; message: string } | null>(null)

  useEffect(() => {
    if (!db || !today || model) return
    let cancelled = false
    computeModel(db, today, modelArgs)
      .then((m) => {
        setCachedMoneyballModel(db, modelArgs.modelKey, m)
        if (!cancelled) {
          setBuiltModel({ db, key: modelArgs.modelKey, model: m })
          setFailure(null)
        }
      })
      .catch((e) => {
        if (!cancelled) {
          setFailure({ key: modelKey, message: String(e) })
          toast.error(String(e))
        }
      })
    return () => { cancelled = true }
  }, [db, today, model, modelArgs, modelKey])

  const tactic = slot ? tactics.find((t) => t.id === slot.tacticId) ?? null : null
  const team = useMemo<TeamSlot[]>(() => {
    if (slot && tactic) return teamSlots(tactic.slots, squad, roles)
    if (!slot && freeRole) return freeRoleTeam(player, squad, freeRole)
    return []
  }, [slot, tactic, freeRole, player, squad, roles])
  const ownClub = useMemo(() => (db ? squadClubIndex(db, squad) : -1), [db, squad])
  const reach = useMemo(() => (model ? reachOf(model.clubLevels, ownClub, squad, evalParams) : null), [model, ownClub, squad, evalParams])
  const filters = useMemo<MoneyballFilters>(() => ({
    search: '',
    slotId: slot?.slotId ?? null,
    minAge: null,
    maxAge,
    minCa: null,
    minPa: null,
    maxFee: null,
    maxWage: null,
    hideLoaned,
    onlyGain: true,
    ownClub,
    reach,
    only: null,
  }), [slot?.slotId, maxAge, hideLoaned, ownClub, reach])

  const evalCacheKey = useMemo(() => {
    const teamSig = team.map((s) => `${s.slotId}:${s.ip.role.id}:${s.oop.role.id}:${s.starter.toFixed(2)}:${s.backup.toFixed(2)}`).join('|')
    const onlySig = filters.only ? [...filters.only].sort().join(',') : ''
    const filterSig = JSON.stringify({ ...filters, only: onlySig })
    return `${modelKey}|${clubId}|${tactic?.id ?? ''}|${teamSig}|${filterSig}|${JSON.stringify({ ...evalParams, weights: null })}`
  }, [modelKey, clubId, tactic?.id, team, filters, evalParams])
  const [evaluated, setEvaluated] = useState<{ db: ScoutDb; key: string; ev: Evaluated } | null>(null)
  const cachedEv = db ? getCachedMoneyballRows(db, evalCacheKey) : null

  useEffect(() => {
    if (!db || !model || !today || !team.length || cachedEv) return
    let cancelled = false
    computeRows(db, model, modelArgs, team, filters, today, evalParams, evalCacheKey)
      .then((computed) => {
        setCachedMoneyballRows(db, evalCacheKey, computed)
        if (!cancelled) {
          setEvaluated({ db, key: evalCacheKey, ev: computed })
          setFailure(null)
        }
      })
      .catch((e) => {
        if (!cancelled) {
          setFailure({ key: evalCacheKey, message: String(e) })
          toast.error(String(e))
        }
      })
    return () => { cancelled = true }
  }, [db, model, today, team, filters, evalParams, evalCacheKey, cachedEv, modelArgs])

  const ev = !db || !team.length ? null : cachedEv ?? (evaluated?.db === db && evaluated.key === evalCacheKey ? evaluated.ev : null)
  const rank = useMemo<MoneyballRank>(() => ({ weights: params.weights, sort, desc, limit }), [params.weights, sort, desc, limit])
  const [ranked, setRanked] = useState<{ db: ScoutDb; key: string; rank: MoneyballRank; result: Result } | null>(null)
  useEffect(() => {
    if (!db || !ev) return
    let cancelled = false
    rankEvaluated(ev, rank)
      .then((result) => {
        if (!cancelled) {
          setRanked({ db, key: evalCacheKey, rank, result })
          setFailure(null)
        }
      })
      .catch((e) => {
        if (!cancelled) {
          setFailure({ key: evalCacheKey, message: String(e) })
          toast.error(String(e))
        }
      })
    return () => { cancelled = true }
  }, [db, ev, rank, evalCacheKey])

  const result = db && ranked && ranked.db === db && ranked.key === evalCacheKey && ranked.rank === rank ? ranked.result : null
  const error = failure && (failure.key === modelKey || failure.key === evalCacheKey) ? failure.message : null
  const loading = db === undefined || (!!db && !error && team.length > 0 && (!model || !ev || !result))
  return { result, loading, error }
}
