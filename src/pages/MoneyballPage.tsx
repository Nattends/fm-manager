import { ArrowDownIcon, ArrowUpIcon, Columns3Icon, Loader2Icon, SearchIcon, SlidersHorizontalIcon, StarIcon, XIcon } from 'lucide-react'
import { useDeferredValue, useEffect, useMemo, useState, type ReactNode } from 'react'
import { toast } from 'sonner'
import { loadColumnLayout, saveColumnLayout } from '@/lib/columnPrefs'
import { useColumnWidths } from '@/lib/useColumnWidths'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { ColumnDnd, ReorderableTh } from '@/components/ReorderableColumns'
import { moveColumn } from '@/domain/columnLayout'
import { Input } from '@/components/ui/input'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { ClubLogo } from '@/components/ClubLogo'
import { DetailPane, EmptyState, FilterBar, FilterToggleButton, PageHeader } from '@/components/layout'
import { useFilterBar } from '@/lib/windowMode'
import { Flag } from '@/components/Nationality'
import { PlayerDetail } from '@/components/PlayerDetail'
import { Ability, AbilityMinSelect, AvgRating } from '@/components/ui'
import { scoreColor } from '@/components/styles'
import { loadScouting, peekScouting } from '@/data/fmSave'
import { ratingParamsVersion } from '@/domain/rating'
import { getCachedMoneyballModel, getCachedMoneyballRows, setCachedMoneyballModel, setCachedMoneyballRows } from '@/lib/moneyballCache'
import { PositionChip } from '@/components/chips'
import { isoDate } from '@/domain/fmSave'
import { POSITIONS } from '@/domain/positions'
import { computeModel, computeRows, rankEvaluated, type Evaluated } from '@/lib/moneyballWorker'
import {
  DEFAULT_WEIGHTS, knownValue, leagueOfClub, modelParamsKey, moneyballDescending, OUTPUT_GROUP_OF, OUTPUT_LOWER_BETTER, OUTPUT_PCT_STATS, primaryPosition,
  reachOf,
  statValue, squadClubIndex, teamSlots,
  type MoneyballModel, type MoneyballParams, type MoneyballRank, type MoneyballRow, type MoneyballSort, type MoneyballWeights, type OutputStat, type TeamSlot,
} from '@/domain/moneyball'
import { clubName, parseValueFilter, parseWageFilter, scoutAsPlayer, scoutKey, scoutToday, type ScoutDb } from '@/domain/scouting'
import type { Player } from '@/domain/types'
import type { Messages } from '@/i18n/en'
import { setMoneyballSettings, useMoneyballSettings } from '@/lib/scoringParams'
import { useShortlist } from '@/lib/shortlist'
import { useValueFormat } from '@/lib/useValueFormat'
import { useI18n } from '@/i18n'
import { useStore } from '@/store'
import { CompareDialog } from './CompareDialog'

/** Lignes affichées au plus : au-delà, il faut affiner les filtres. */
const LIMIT = 200
const ALL_SLOTS = 'all'
const CRITERIA = ['gain', 'surplus', 'perf', 'contract', 'tier'] as const
// v2 : colonnes supplémentaires (masquées par défaut)
const COLUMNS_KEY = 'moneyball.columns.v2'
const WIDTHS_KEY = 'moneyball.columnWidths'
const MONEYBALL_COLUMNS = [
  'name', 'age', 'position', 'club', 'clubLevel', 'league', 'leagueLevel', 'slot', 'slotRating', 'rating', 'ca', 'pa', 'gain', 'surplus', 'perf', 'contract', 'tier',
  'avgRating', 'minutes', 'goals', 'assists', 'xg90', 'xa90', 'value', 'fee', 'contractEnd', 'wage', 'score',
] as const
type MoneyballColumn = (typeof MONEYBALL_COLUMNS)[number]
const HIDDEN_COLUMNS: MoneyballColumn[] = [
  'position', 'clubLevel', 'leagueLevel', 'rating', 'avgRating', 'minutes', 'goals', 'assists', 'xg90', 'xa90', 'value', 'contractEnd',
]
/** Colonnes triées localement sur les lignes affichées (absentes de `MoneyballSort` côté Rust). */
type LocalMoneyballSort = 'position' | 'club' | 'slot'
const isLocalSort = (id: MoneyballColumn): id is LocalMoneyballSort => id === 'position' || id === 'club' || id === 'slot'
type CriteriaSortKey = 'label' | 'raw' | 'weight' | 'weighted'
type OutputStatSortKey = 'label' | 'per90' | 'zscore' | 'mean'

const pct = (v: number) => `${Math.round(v * 100)} %`

/** Explication d'un critère, avec les paramètres réglés dans Settings. */
function criterionHelp(t: Messages, c: (typeof CRITERIA)[number], p: MoneyballParams): string {
  const h = t.moneyball.help
  if (c === 'gain') return h.gain(pct(p.depthShare))
  if (c === 'perf') return h.perf(String(p.outputPointsPerSd), String(p.outputCap), String(p.outputMinMinutes))
  if (c === 'contract') return h.contract(pct(p.fee.expired), p.fee.shortDays, pct(p.fee.short), p.fee.yearDays, pct(p.fee.year))
  if (c === 'tier') return h.tier(String(p.tierPerPoint), String(p.tierCap))
  return h.surplus
}

/** Nombre signé à une décimale (« +3,2 », « −1,0 »), coloré selon le signe. */
function Signed({ value, className }: { value: number | null; className?: string }) {
  const { lang } = useI18n()
  if (value === null) return <span className="text-[#738496]">–</span>
  const text = Math.abs(value).toLocaleString(lang, { minimumFractionDigits: 1, maximumFractionDigits: 1 })
  return (
    <span className={cn('tabular-nums', value > 0.05 ? 'text-emerald-300' : value < -0.05 ? 'text-rose-300' : 'text-[#738496]', className)}>
      {value > 0.05 ? '+' : value < -0.05 ? '−' : ''}{text}
    </span>
  )
}

/** Barre centrée sur la moyenne du poste : vers la droite (vert) quand le joueur fait mieux, vers la gauche (rouge) sinon. */
function VersusMean({ value, mean, lowerBetter }: { value: number | null | undefined; mean: number | undefined; lowerBetter: boolean }) {
  const { t } = useI18n()
  if (value === null || value === undefined || !mean) return null
  const ratio = value / mean
  // écart relatif, borné à ±100 % (demi-barre)
  const gap = Math.max(-1, Math.min(1, (lowerBetter ? -1 : 1) * (ratio - 1)))
  const pct = Math.round((ratio - 1) * 100)
  return (
    <span className="relative block h-1.5 rounded-full bg-[#2C333A]" title={t.moneyball.versusMean(`${pct > 0 ? '+' : pct < 0 ? '−' : ''}${Math.abs(pct)} %`)}>
      <span className="absolute inset-y-[-2px] left-1/2 w-px bg-[#738496]" />
      <span className={cn('absolute inset-y-0 rounded-full', gap >= 0 ? 'left-1/2 bg-emerald-400' : 'right-1/2 bg-rose-400')}
        style={{ width: `${Math.abs(gap) * 50}%` }} />
    </span>
  )
}

/** Détail du score d'un joueur : chaque critère, son poids et sa part du score. */
function Breakdown({ row, model, params, slotText, clubLine, leagueLine, onClose }: {
  row: MoneyballRow
  model: MoneyballModel
  params: MoneyballParams
  slotText: (s: TeamSlot) => string
  /** Niveau du club du joueur comparé à celui de l'effectif. */
  clubLine: string
  /** Championnat du joueur et son niveau comparés aux nôtres ('' si inconnu). */
  leagueLine: string
  /** Ferme le panneau (plus aucun joueur sélectionné). */
  onClose: () => void
}) {
  const { t, lang } = useI18n()
  const [critSort, setCritSort] = useState<{ key: CriteriaSortKey; desc: boolean } | null>(null)
  const [statSort, setStatSort] = useState<{ key: OutputStatSortKey; desc: boolean } | null>(null)
  const weights = params.weights
  const p = row.player
  const pos = primaryPosition(p)
  const group = pos ? OUTPUT_GROUP_OF[pos] : null
  const norms = group ? model.output.norms.get(group) : undefined
  // stats du rendement de son poste, avec la moyenne des joueurs du même poste
  const baseStats = useMemo(
    () => (group && p.stats ? (Object.keys(model.output.weights[group]) as OutputStat[]) : []),
    [group, p.stats, model.output.weights],
  )
  const toggleCrit = (key: CriteriaSortKey) =>
    setCritSort((prev) => (prev?.key === key ? { key, desc: !prev.desc } : { key, desc: key !== 'label' }))
  const toggleStat = (key: OutputStatSortKey) =>
    setStatSort((prev) => (prev?.key === key ? { key, desc: !prev.desc } : { key, desc: key !== 'label' }))
  const sortedCriteria = useMemo(() => {
    if (!critSort) return [...CRITERIA]
    const dir = critSort.desc ? -1 : 1
    return [...CRITERIA].sort((a, b) => {
      if (critSort.key === 'label') return t.moneyball.col[a].localeCompare(t.moneyball.col[b], lang) * dir
      const val = (c: (typeof CRITERIA)[number]): number | null => {
        if (critSort.key === 'weight') return weights[c]
        if (critSort.key === 'raw') return row[c]
        return row[c] === null ? null : row[c]! * weights[c]
      }
      const av = val(a)
      const bv = val(b)
      if (av === null || bv === null) return av === bv ? 0 : av === null ? 1 : -1
      return (av - bv) * dir
    })
  }, [critSort, row, weights, t, lang])
  const sortedStats = useMemo(() => {
    if (!statSort) return baseStats
    const dir = statSort.desc ? -1 : 1
    return [...baseStats].sort((a, b) => {
      if (statSort.key === 'label') return t.moneyball.stat[a].localeCompare(t.moneyball.stat[b], lang) * dir
      const val = (stat: OutputStat): number | null => {
        const v = statValue(p, stat)
        const norm = norms?.get(stat)
        if (statSort.key === 'per90') return v
        if (statSort.key === 'mean') return norm?.mean ?? null
        if (v === null || !norm || !norm.sd) return null
        return ((OUTPUT_LOWER_BETTER.includes(stat) ? -1 : 1) * (v - norm.mean)) / norm.sd
      }
      const av = val(a)
      const bv = val(b)
      if (av === null || bv === null) return av === bv ? 0 : av === null ? 1 : -1
      return (av - bv) * dir
    })
  }, [statSort, baseStats, p, norms, t, lang])
  const sortIcon = (active: boolean, desc: boolean) => active && (
    desc ? <ArrowDownIcon className="size-3 shrink-0 text-[#579DFF]" /> : <ArrowUpIcon className="size-3 shrink-0 text-[#579DFF]" />
  )
  const fmt = (stat: OutputStat, v: number | null | undefined) => v === null || v === undefined ? '–'
    : OUTPUT_PCT_STATS.includes(stat) ? `${Math.round(v)} %`
    : v.toLocaleString(lang, { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  return (
    <div className="space-y-3 border-b border-border bg-card p-4">
      <div className="flex items-baseline justify-between">
        <h2 className="text-[10.5px] font-semibold tracking-wider text-[#738496] uppercase">{t.moneyball.breakdown}</h2>
        <span className="ml-auto text-lg font-semibold text-foreground tabular-nums"><Signed value={row.score} /></span>
        <Button variant="ghost" size="icon-xs" onClick={onClose} title={t.common.close} aria-label={t.common.close}
          className="ml-2 self-center text-muted-foreground hover:text-foreground">
          <XIcon />
        </Button>
      </div>
      {row.slot && (
        <p className="text-xs text-foreground/85">
          {t.moneyball.breakdownAt(slotText(row.slot))} · {t.moneyball.col.slotRating} {row.slotRating}
          <br />
          <span className="text-[#9FADBC]">
            {row.slot.starterName ? t.moneyball.starterNow(row.slot.starterName, row.slot.starter) : t.moneyball.noStarter}
            <br />
            {clubLine}
            {leagueLine && <><br />{leagueLine}</>}
          </span>
        </p>
      )}
      {/* volet large (fenêtre verticale) : critères et stats côte à côte plutôt qu'étirés sur toute la largeur */}
      <div className="grid grid-cols-1 items-start gap-4 @[42rem]:grid-cols-2">
        <div className="space-y-2 rounded-lg border border-border bg-[#161A1D] px-3 py-2">
          <table className="w-full text-xs">
            <thead>
              <tr className="text-[#738496]">
                <th onClick={() => toggleCrit('label')}
                  className={cn('cursor-pointer py-1 text-left font-medium transition-colors hover:text-[#DEE4EA]', critSort?.key === 'label' && 'text-[#85B8FF]')}>
                  <span className="inline-flex items-center gap-1">{t.fmImport.nameCol}{sortIcon(critSort?.key === 'label', critSort?.desc ?? false)}</span>
                </th>
                <th onClick={() => toggleCrit('raw')} title={t.moneyball.weightsHint}
                  className={cn('cursor-pointer py-1 text-right font-medium transition-colors hover:text-[#DEE4EA]', critSort?.key === 'raw' && 'text-[#85B8FF]')}>
                  <span className="inline-flex flex-row-reverse items-center gap-1">±{sortIcon(critSort?.key === 'raw', critSort?.desc ?? false)}</span>
                </th>
                <th onClick={() => toggleCrit('weight')}
                  className={cn('cursor-pointer py-1 pl-2 text-right font-medium transition-colors hover:text-[#DEE4EA]', critSort?.key === 'weight' && 'text-[#85B8FF]')}>
                  <span className="inline-flex flex-row-reverse items-center gap-1">{t.moneyball.weights}{sortIcon(critSort?.key === 'weight', critSort?.desc ?? false)}</span>
                </th>
                <th onClick={() => toggleCrit('weighted')} title={t.moneyball.help.score}
                  className={cn('cursor-pointer py-1 pl-2 text-right font-medium transition-colors hover:text-[#DEE4EA]', critSort?.key === 'weighted' && 'text-[#85B8FF]')}>
                  <span className="inline-flex flex-row-reverse items-center gap-1">Σ{sortIcon(critSort?.key === 'weighted', critSort?.desc ?? false)}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {sortedCriteria.map((c) => (
                <tr key={c} title={criterionHelp(t, c, params)} className="border-t border-border/70 hover:bg-[#2C333A]/50">
                  <td className="py-1.5 text-foreground/85">{t.moneyball.col[c]}</td>
                  <td className="py-1.5 text-right"><Signed value={row[c]} /></td>
                  <td className="py-1.5 pl-2 text-right text-[#738496] tabular-nums">×{weights[c]}</td>
                  <td className="py-1.5 pl-2 text-right font-medium"><Signed value={row[c] === null ? null : row[c]! * weights[c]} /></td>
                </tr>
              ))}
            </tbody>
          </table>
          {row.perfRaw !== null && row.perfFactor !== 1 && (
            <p className="text-[11px] text-[#738496]">
              {t.moneyball.leagueWeighting(
                `${row.perfRaw > 0 ? '+' : row.perfRaw < 0 ? '−' : ''}${Math.abs(row.perfRaw).toLocaleString(lang, { minimumFractionDigits: 1, maximumFractionDigits: 1 })}`,
                row.perfFactor.toLocaleString(lang, { maximumFractionDigits: 2 }),
              )}
            </p>
          )}
        </div>
        {p.stats && (
          <div className="rounded-lg border border-border bg-[#161A1D] px-3 py-2">
            <table className="w-full text-xs" title={criterionHelp(t, 'perf', params)}>
              <thead>
                <tr className="text-[#738496]">
                  <th onClick={() => toggleStat('label')}
                    className={cn('cursor-pointer py-1 text-left font-medium transition-colors hover:text-[#DEE4EA]', statSort?.key === 'label' && 'text-[#85B8FF]')}>
                    <span className="inline-flex items-center gap-1">
                      <span>{t.moneyball.season(p.stats.minutes.toLocaleString(lang))} · {p.stats.goals} {t.moneyball.stat.goals.toLowerCase()}, {p.stats.assists} {t.moneyball.stat.assists.toLowerCase()}</span>
                      {sortIcon(statSort?.key === 'label', statSort?.desc ?? false)}
                    </span>
                  </th>
                  <th onClick={() => toggleStat('per90')}
                    className={cn('cursor-pointer py-1 text-right font-medium transition-colors hover:text-[#DEE4EA]', statSort?.key === 'per90' && 'text-[#85B8FF]')}>
                    <span className="inline-flex flex-row-reverse items-center gap-1">{t.moneyball.per90}{sortIcon(statSort?.key === 'per90', statSort?.desc ?? false)}</span>
                  </th>
                  <th onClick={() => toggleStat('zscore')} title={t.leagues.col.gap}
                    className={cn('w-16 cursor-pointer py-1 pl-2 text-right font-medium transition-colors hover:text-[#DEE4EA]', statSort?.key === 'zscore' && 'text-[#85B8FF]')}>
                    <span className="inline-flex flex-row-reverse items-center gap-1">{t.leagues.col.gap}{sortIcon(statSort?.key === 'zscore', statSort?.desc ?? false)}</span>
                  </th>
                  <th onClick={() => toggleStat('mean')}
                    className={cn('cursor-pointer py-1 pl-2 text-right font-medium transition-colors hover:text-[#DEE4EA]', statSort?.key === 'mean' && 'text-[#85B8FF]')}>
                    <span className="inline-flex flex-row-reverse items-center gap-1">{t.moneyball.groupMean}{sortIcon(statSort?.key === 'mean', statSort?.desc ?? false)}</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {sortedStats.map((stat) => {
                  const v = statValue(p, stat)
                  const mean = norms?.get(stat)?.mean
                  return (
                    <tr key={stat} className="border-t border-border/70 hover:bg-[#2C333A]/50">
                      <td className="py-1.5 text-foreground/85">{t.moneyball.stat[stat]}</td>
                      <td className="py-1.5 text-right text-foreground tabular-nums">{fmt(stat, v)}</td>
                      <td className="py-1.5 pl-2"><VersusMean value={v} mean={mean} lowerBetter={OUTPUT_LOWER_BETTER.includes(stat)} /></td>
                      <td className="py-1.5 pl-2 text-right text-[#738496] tabular-nums">{fmt(stat, mean)}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  )
}

/** Garde la même valeur tant que sa clé ne change pas (évite de relancer un calcul long pour un réglage sans effet dessus). */
function useStableBy<T>(value: T, key: string): T {
  const [kept, setKept] = useState({ value, key })
  if (kept.key !== key) {
    setKept({ value, key })
    return value
  }
  return kept.value
}

export function MoneyballPage() {
  const { t, lang, roleName } = useI18n()
  const { players, roles, tactics, activeClub } = useStore()
  const saveId = activeClub.saveId ?? null
  const [db, setDb] = useState<ScoutDb | null | undefined>(() => peekScouting(saveId))
  const [builtModel, setBuiltModel] = useState<{ db: ScoutDb; key: string; model: MoneyballModel } | null>(null)
  const [tacticId, setTacticId] = useState<number | null>(tactics[0]?.id ?? null)
  const [slotId, setSlotId] = useState(ALL_SLOTS)
  const [search, setSearch] = useState('')
  const [minAge, setMinAge] = useState('')
  const [maxAge, setMaxAge] = useState('')
  const [minCa, setMinCa] = useState('')
  const [minPa, setMinPa] = useState('')
  // indemnité en millions d'euros, salaire en milliers d'euros par semaine
  const [maxFee, setMaxFee] = useState('')
  const [maxWage, setMaxWage] = useState('')
  const [hideLoaned, setHideLoaned] = useState(false)
  const [onlyGain, setOnlyGain] = useState(true)
  const [realistic, setRealistic] = useState(true)
  const [onlyShortlist, setOnlyShortlist] = useState(false)
  const params = useMoneyballSettings()
  const weights = params.weights
  const setWeights = (w: MoneyballWeights) => setMoneyballSettings({ ...params, weights: w })
  // le modèle n'est réappris que si un de ses réglages change, l'évaluation que si un réglage autre que les poids change
  const modelParams = useStableBy(params, modelParamsKey(params))
  const evalParams = useStableBy(params, JSON.stringify({ ...params, weights: null }))
  const [sort, setSort] = useState<MoneyballSort>('score')
  const [desc, setDesc] = useState<boolean | null>(null)
  /** Tri local des colonnes absentes de `MoneyballSort` (`position`, `club`, `slot`) sur les lignes affichées. */
  const [localSort, setLocalSort] = useState<{ key: LocalMoneyballSort; desc: boolean } | null>(null)
  const [selected, setSelected] = useState<MoneyballRow | null>(null)
  const [comparing, setComparing] = useState<Player | null>(null)
  const shortlist = useShortlist()
  const valueText = useValueFormat()
  const [layout, setLayout] = useState(() => loadColumnLayout(COLUMNS_KEY, MONEYBALL_COLUMNS, HIDDEN_COLUMNS))
  const colWidths = useColumnWidths(WIDTHS_KEY)
  useEffect(() => saveColumnLayout(COLUMNS_KEY, layout), [layout])
  const [filtersOpen, toggleFilters] = useFilterBar()
  const activeFilterCount = [search, minAge, maxAge, minCa, minPa, maxFee, maxWage].filter((v) => v !== '').length + (hideLoaned ? 1 : 0) + (onlyShortlist ? 1 : 0) + (!realistic ? 1 : 0) + (!onlyGain ? 1 : 0)
  const resetSecondaryFilters = () => {
    setSearch(''); setMinAge(''); setMaxAge(''); setMinCa(''); setMinPa(''); setMaxFee(''); setMaxWage('')
    setHideLoaned(false); setOnlyShortlist(false); setRealistic(true); setOnlyGain(true)
  }

  useEffect(() => {
    if (db !== undefined) return
    let cancelled = false
    loadScouting(saveId)
      .then((d) => { if (!cancelled) setDb(d) })
      .catch((e) => { if (!cancelled) { setDb(null); toast.error(String(e)) } })
    return () => { cancelled = true }
  }, [db, saveId])

  const today = useMemo(() => (db ? scoutToday(db) : null), [db])
  // mêmes rôles que la meilleure note du Scouting : rôles avec ballon et rôles perso
  const bestRoles = useMemo(() => roles.filter((r) => r.phase !== 'oop'), [roles])
  const modelKey = useMemo(
    () => `${ratingParamsVersion()}|${bestRoles.map((r) => `${r.id}:${JSON.stringify(r.weights)}`).join('|')}|${modelParamsKey(modelParams)}`,
    [bestRoles, modelParams])
  // cache mémoire : instantané au retour sur l'onglet, vidé uniquement quand la sauvegarde est rafraîchie
  const cachedModel = db ? getCachedMoneyballModel(db, modelKey) : null
  const model = cachedModel ?? (builtModel && builtModel.db === db && builtModel.key === modelKey ? builtModel.model : null)
  const modelArgs = useMemo(() => ({ modelKey, roles: bestRoles, params: modelParams }), [modelKey, bestRoles, modelParams])
  // apprentissage du marché (≈ 1 s sur une base complète, dans le worker) : seulement si absent du cache
  useEffect(() => {
    if (!db || !today || model) return
    let cancelled = false
    computeModel(db, today, modelArgs)
      .then((m) => {
        setCachedMoneyballModel(db, modelArgs.modelKey, m)
        if (!cancelled) setBuiltModel({ db, key: modelArgs.modelKey, model: m })
      })
      .catch((e) => { if (!cancelled) toast.error(String(e)) })
    return () => { cancelled = true }
  }, [db, today, model, modelArgs])

  const tactic = tactics.find((tc) => tc.id === tacticId) ?? tactics[0] ?? null
  const team = useMemo(() => (tactic ? teamSlots(tactic.slots, players, roles) : []), [tactic, players, roles])
  const ownClub = useMemo(() => (db ? squadClubIndex(db, players) : -1), [db, players])
  const reach = useMemo(() => (model ? reachOf(model.clubLevels, ownClub, players, evalParams) : null), [model, ownClub, players, evalParams])
  const slotText = (s: TeamSlot) => `${t.positions[s.ip.position]} · ${roleName(s.ip.role)}`

  const filters = useDeferredValue(useMemo(() => {
    const num = (s: string, unit = 1) => {
      const n = Number(s.replace(',', '.'))
      return s.trim() === '' || !Number.isFinite(n) ? null : n * unit
    }
    return {
      search, slotId: slotId === ALL_SLOTS ? null : slotId, minAge: num(minAge), maxAge: num(maxAge),
      minCa: num(minCa), minPa: num(minPa),
      maxFee: parseValueFilter(maxFee), maxWage: parseWageFilter(maxWage), hideLoaned, onlyGain, ownClub, reach: realistic ? reach : null,
      only: onlyShortlist ? shortlist.keys : null,
    }
  }, [search, slotId, minAge, maxAge, minCa, minPa, maxFee, maxWage, hideLoaned, onlyGain, ownClub, realistic, reach, onlyShortlist, shortlist.keys]))
  // partie lente (toute la base notée sur chaque poste) : mise en cache en mémoire tant que la sauvegarde n'est pas rafraîchie
  const evalCacheKey = useMemo(() => {
    const teamSig = team.map((s) => `${s.slotId}:${s.ip.role.id}:${s.oop.role.id}:${s.starter.toFixed(2)}:${s.backup.toFixed(2)}`).join('|')
    const onlySig = filters.only ? [...filters.only].sort().join(',') : ''
    const filterSig = JSON.stringify({ ...filters, only: onlySig })
    return `${modelKey}|${activeClub.id}|${tactic?.id ?? ''}|${teamSig}|${filterSig}|${JSON.stringify({ ...evalParams, weights: null })}`
  }, [modelKey, activeClub.id, tactic?.id, team, filters, evalParams])
  // évaluation en Rust (lignes gardées là-bas) ; l'ancien résultat reste affiché (atténué) pendant le calcul
  const [evaluated, setEvaluated] = useState<{ key: string; ev: Evaluated } | null>(null)
  const cachedEv = db ? getCachedMoneyballRows(db, evalCacheKey) : null
  useEffect(() => {
    if (!db || !model || !today || !team.length || cachedEv) return
    let cancelled = false
    computeRows(db, model, modelArgs, team, filters, today, evalParams, evalCacheKey)
      .then((computed) => {
        setCachedMoneyballRows(db, evalCacheKey, computed)
        if (!cancelled) setEvaluated({ key: evalCacheKey, ev: computed })
      })
      .catch((e) => { if (!cancelled) toast.error(String(e)) })
    return () => { cancelled = true }
  }, [db, model, today, team, filters, evalParams, evalCacheKey, cachedEv, modelArgs])
  const ev = !team.length ? null : cachedEv ?? evaluated?.ev ?? null
  // tri et poids : classement des lignes évaluées (quelques millisecondes), seules les lignes affichées reviennent
  const rank = useDeferredValue(useMemo(() => ({ weights, sort, desc, limit: LIMIT }), [weights, sort, desc]))
  const [ranked, setRanked] = useState<{ ev: Evaluated; rank: MoneyballRank; result: { rows: MoneyballRow[]; total: number } } | null>(null)
  useEffect(() => {
    if (!ev) return
    let cancelled = false
    rankEvaluated(ev, rank)
      .then((result) => { if (!cancelled) setRanked({ ev, rank, result }) })
      .catch((e) => { if (!cancelled) toast.error(String(e)) })
    return () => { cancelled = true }
  }, [ev, rank])
  const result = ev ? ranked?.result ?? null : null
  const stale = (!cachedEv && evaluated !== null && evaluated.key !== evalCacheKey) || (ranked !== null && ranked.ev !== ev)
  // la ligne sélectionnée suit les nouveaux calculs (poids, poste visé…)
  const current = selected && result ? result.rows.find((r) => r.player.index === selected.player.index) ?? selected : selected
  const selectedPlayer = useMemo(() => (db && today && current ? scoutAsPlayer(current.player, db, today) : null), [db, today, current])

  const displayRows = useMemo(() => {
    if (!result) return []
    if (!localSort || !db) return result.rows
    const dir = localSort.desc ? -1 : 1
    const collator = new Intl.Collator(lang, { sensitivity: 'base' })
    return [...result.rows].sort((a, b) => {
      if (localSort.key === 'position') {
        const ap = primaryPosition(a.player)
        const bp = primaryPosition(b.player)
        if (!ap || !bp) return ap === bp ? 0 : !ap ? 1 : -1
        const diff = POSITIONS.indexOf(ap) - POSITIONS.indexOf(bp)
        if (diff !== 0) return diff * dir
      } else if (localSort.key === 'club') {
        const ac = clubName(db, a.player.club) || null
        const bc = clubName(db, b.player.club) || null
        if (ac === null || bc === null) return ac === bc ? 0 : ac === null ? 1 : -1
        const diff = collator.compare(ac, bc)
        if (diff !== 0) return diff * dir
      } else {
        const as = a.slot
        const bs = b.slot
        if (!as || !bs) return as === bs ? 0 : !as ? 1 : -1
        const posDiff = POSITIONS.indexOf(as.ip.position) - POSITIONS.indexOf(bs.ip.position)
        if (posDiff !== 0) return posDiff * dir
        const textDiff = collator.compare(
          `${t.positions[as.ip.position]} · ${roleName(as.ip.role)}`,
          `${t.positions[bs.ip.position]} · ${roleName(bs.ip.role)}`,
        )
        if (textDiff !== 0) return textDiff * dir
      }
      return b.score - a.score || a.player.index - b.player.index
    })
  }, [result, localSort, db, lang, t, roleName])

  const sortBy = (key: MoneyballSort) => {
    if (localSort !== null) {
      setLocalSort(null)
      if (key !== sort) {
        setSort(key)
        setDesc(null)
      }
      return
    }
    if (key === sort) setDesc(!(desc ?? moneyballDescending(key)))
    else {
      setSort(key)
      setDesc(null)
    }
  }
  const sortByLocal = (key: LocalMoneyballSort) =>
    setLocalSort((prev) => (prev?.key === key ? { key, desc: !prev.desc } : { key, desc: false }))

  if (db === undefined) {
    return <div className="flex items-center gap-2 p-6 text-muted-foreground"><Loader2Icon className="size-4 animate-spin" />{t.common.loading}</div>
  }
  if (!db || !today) {
    return <div className="flex h-full flex-col"><PageHeader title={t.moneyball.title} /><EmptyState message={t.moneyball.noDb} /></div>
  }
  if (!tactic) {
    return <div className="flex h-full flex-col"><PageHeader title={t.moneyball.title} /><EmptyState message={t.moneyball.noTactic} /></div>
  }

  const level = (v: number | null) => (v === null || Number.isNaN(v) ? '–' : v.toLocaleString(lang, { maximumFractionDigits: 1 }))
  const wageText = (v: number | null) => (v === null ? '–' : t.scouting.perWeek(Math.round(v).toLocaleString(lang)))
  const per90 = (v: number | null) => (v === null ? '–' : v.toLocaleString(lang, { minimumFractionDigits: 2, maximumFractionDigits: 2 }))
  const levelOf = (club: number) => (model && club >= 0 ? model.clubLevels[club] : NaN)
  const ownLeague = model ? leagueOfClub(model, ownClub) : null
  const leagueLine = (r: MoneyballRow) => (r.league < 0 ? '' : t.moneyball.leagueLevel(
    r.leagueLabel, level(r.leagueLevel), ownLeague && ownLeague.league >= 0 ? model!.leagueLabels[ownLeague.league] : '–', level(ownLeague?.level ?? NaN),
  ))

  const columnDefs: { id: MoneyballColumn; label: string; title?: string; sort?: MoneyballSort; right?: boolean; cell: (r: MoneyballRow) => ReactNode }[] = [
    {
      id: 'name', label: t.fmImport.nameCol, sort: 'name',
      cell: ({ player: p }) => {
        const on = shortlist.keys.has(scoutKey(p))
        return (
          <span className="inline-flex items-center gap-1.5 font-medium">
            <button type="button" title={on ? t.scouting.shortlistRemove : t.scouting.shortlistAdd} aria-pressed={on}
              onClick={(e) => { e.stopPropagation(); shortlist.toggle(scoutKey(p)) }}
              className={cn('shrink-0 rounded p-0.5 text-[#738496] hover:text-amber-300', on && 'text-amber-300')}>
              <StarIcon className={cn('size-4', on && 'fill-current')} />
            </button>
            {p.nationality && <Flag code={p.nationality} />}{p.name}
          </span>
        )
      },
    },
    { id: 'age', label: t.squad.col.age, sort: 'age', right: true, cell: (r) => <span className="tabular-nums">{r.age}</span> },
    {
      id: 'position', label: t.moneyball.col.position,
      cell: ({ player: p }) => {
        const pos = primaryPosition(p)
        return pos ? <PositionChip position={pos} /> : <span className="text-[#738496]">–</span>
      },
    },
    {
      id: 'club', label: t.squad.col.club,
      cell: ({ player: p }) => (
        <span className="flex max-w-48 min-w-0 items-center gap-1.5 text-muted-foreground" title={t.moneyball.clubLevel(level(levelOf(p.club)), level(levelOf(ownClub)))}>
          {clubName(db, p.club) && <ClubLogo name={clubName(db, p.club)} size={16} />}
          <span className="truncate">{clubName(db, p.club) || '–'}</span>
        </span>
      ),
    },
    {
      id: 'clubLevel', label: t.moneyball.col.clubLevel, title: t.moneyball.help.clubLevel, sort: 'clubLevel', right: true,
      cell: (r) => <span className="text-foreground/85 tabular-nums">{level(r.clubLevel)}</span>,
    },
    {
      id: 'league', label: t.moneyball.col.league, title: t.moneyball.help.league, sort: 'league',
      cell: (r) => (
        <span className="block max-w-40 truncate text-muted-foreground" title={leagueLine(r)}>
          {r.league >= 0 && db.leagues[r.league]?.nation && <Flag code={db.leagues[r.league].nation} />} {r.leagueLabel || '–'}
        </span>
      ),
    },
    {
      id: 'leagueLevel', label: t.moneyball.col.leagueLevel, title: t.moneyball.help.leagueLevel, sort: 'leagueLevel', right: true,
      cell: (r) => <span className="text-foreground/85 tabular-nums">{level(r.leagueLevel)}</span>,
    },
    {
      id: 'slot', label: t.moneyball.col.slot,
      cell: (r) => r.slot && <span className="block max-w-44 truncate text-xs text-muted-foreground">{slotText(r.slot)}</span>,
    },
    {
      id: 'slotRating', label: t.moneyball.col.slotRating, title: t.moneyball.help.slotRating, sort: 'slotRating', right: true,
      cell: (r) => (
        <span className={cn('inline-flex h-5 min-w-8 items-center justify-center rounded-md px-1 text-[11px] font-semibold tabular-nums ring-1', scoreColor(r.slotRating))}>
          {r.slotRating.toFixed(0)}
        </span>
      ),
    },
    {
      id: 'rating', label: t.moneyball.col.rating, title: t.moneyball.help.rating, sort: 'rating', right: true,
      cell: (r) => <span className="text-foreground/85 tabular-nums">{r.rating.toFixed(0)}</span>,
    },
    { id: 'ca', label: t.squad.col.ca, title: t.player.ca, sort: 'ca', right: true, cell: ({ player: p }) => <Ability value={p.ca} kind="ca" className="text-[11px]" /> },
    { id: 'pa', label: t.squad.col.pa, title: t.player.pa, sort: 'pa', right: true, cell: ({ player: p }) => <Ability value={p.pa} kind="pa" className="text-[11px]" /> },
    { id: 'gain', label: t.moneyball.col.gain, title: criterionHelp(t, 'gain', params), sort: 'gain', right: true, cell: (r) => <Signed value={r.gain} /> },
    { id: 'surplus', label: t.moneyball.col.surplus, title: t.moneyball.help.surplus, sort: 'surplus', right: true, cell: (r) => <Signed value={r.surplus} /> },
    {
      id: 'perf', label: t.moneyball.col.perf, title: criterionHelp(t, 'perf', params), sort: 'perf', right: true,
      cell: (r) => (
        <span className="inline-flex items-center gap-1.5">
          <AvgRating value={r.player.avgRating} matches={r.player.ratedMatches} className="text-[11px]" />
          <Signed value={r.perf} />
        </span>
      ),
    },
    { id: 'contract', label: t.moneyball.col.contract, title: criterionHelp(t, 'contract', params), sort: 'contract', right: true, cell: (r) => <Signed value={r.contract} /> },
    { id: 'tier', label: t.moneyball.col.tier, title: criterionHelp(t, 'tier', params), sort: 'tier', right: true, cell: (r) => <Signed value={r.tier} /> },
    {
      id: 'avgRating', label: t.squad.col.avgRating, sort: 'avgRating', right: true,
      cell: ({ player: p }) => <AvgRating value={p.avgRating} matches={p.ratedMatches} className="text-[11px]" />,
    },
    { id: 'minutes', label: t.moneyball.col.minutes, sort: 'minutes', right: true, cell: ({ player: p }) => <span className="text-foreground/85 tabular-nums">{p.stats ? p.stats.minutes.toLocaleString(lang) : '–'}</span> },
    { id: 'goals', label: t.moneyball.stat.goals, sort: 'goals', right: true, cell: ({ player: p }) => <span className="text-foreground/85 tabular-nums">{p.stats?.goals ?? '–'}</span> },
    { id: 'assists', label: t.moneyball.stat.assists, sort: 'assists', right: true, cell: ({ player: p }) => <span className="text-foreground/85 tabular-nums">{p.stats?.assists ?? '–'}</span> },
    { id: 'xg90', label: t.moneyball.col.xg90, sort: 'xg', right: true, cell: ({ player: p }) => <span className="text-foreground/85 tabular-nums">{per90(statValue(p, 'xg'))}</span> },
    { id: 'xa90', label: t.moneyball.col.xa90, sort: 'xa', right: true, cell: ({ player: p }) => <span className="text-foreground/85 tabular-nums">{per90(statValue(p, 'xa'))}</span> },
    { id: 'value', label: t.squad.col.value, sort: 'value', right: true, cell: ({ player: p }) => <span className="text-foreground/85 tabular-nums">{valueText(knownValue(p))}</span> },
    { id: 'fee', label: t.moneyball.col.fee, title: t.moneyball.help.fee, sort: 'fee', right: true, cell: (r) => <span className="text-foreground/85 tabular-nums">{valueText(r.fee)}</span> },
    {
      id: 'contractEnd', label: t.player.contractEnd, sort: 'contractEnd', right: true,
      cell: ({ player: p }) => <span className="text-foreground/85 tabular-nums">{p.contractEnd ? isoDate(p.contractEnd) : '–'}</span>,
    },
    {
      id: 'wage', label: t.player.wage, sort: 'wage', right: true,
      cell: ({ player: p }) => <span className="text-foreground/85 tabular-nums">{p.wage !== null ? t.scouting.perWeek(p.wage.toLocaleString(lang)) : '–'}</span>,
    },
    { id: 'score', label: t.moneyball.col.score, title: t.moneyball.help.score, sort: 'score', right: true, cell: (r) => <Signed value={r.score} className="font-semibold" /> },
  ]
  // ordre enregistré et colonnes affichées (le nom reste toujours affiché)
  const defOf = (id: string) => columnDefs.find((c) => c.id === id)!
  const columns = layout.order.filter((id) => !layout.hidden.includes(id)).map(defOf)
  const fixedTable = colWidths.tableProps(columns.map((c) => c.id))
  const toggleColumn = (id: string, show: boolean) =>
    setLayout((l) => ({ ...l, hidden: show ? l.hidden.filter((x) => x !== id) : [...l.hidden, id] }))

  return (
    <div className="flex h-full flex-col">
      <PageHeader title={t.moneyball.title} count={result ? t.scouting.count(result.rows.length, result.total) : undefined}
        actions={(
          <div className="flex items-center gap-2">
            <Popover>
              <PopoverTrigger asChild>
                <Button variant="outline" size="sm" className="h-8"><SlidersHorizontalIcon />{t.moneyball.weights}</Button>
              </PopoverTrigger>
              <PopoverContent align="end" className="w-80">
                <p className="text-xs text-muted-foreground">{t.moneyball.weightsHint}</p>
                {CRITERIA.map((c) => (
                  <label key={c} className="grid grid-cols-[5.5rem_1fr_2.5rem] items-center gap-2 text-xs" title={criterionHelp(t, c, params)}>
                    <span className="text-foreground/85">{t.moneyball.col[c]}</span>
                    <input type="range" min={0} max={2} step={0.25} value={weights[c]} className="accent-[#579DFF]"
                      onChange={(e) => setWeights({ ...weights, [c]: Number(e.target.value) })} />
                    <span className="text-right tabular-nums">×{weights[c]}</span>
                  </label>
                ))}
                <Button variant="ghost" size="sm" className="self-end" onClick={() => setWeights(DEFAULT_WEIGHTS)}>{t.moneyball.resetWeights}</Button>
              </PopoverContent>
            </Popover>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="outline" size="sm" className="h-8"><Columns3Icon />{t.squad.columns}</Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-56">
                {layout.order.map((id) => (
                  <DropdownMenuCheckboxItem key={id} checked={!layout.hidden.includes(id)} disabled={id === 'name'}
                    onSelect={(e) => e.preventDefault()} onCheckedChange={(on) => toggleColumn(id, on === true)}>
                    {defOf(id).label}
                  </DropdownMenuCheckboxItem>
                ))}
                <DropdownMenuSeparator />
                <DropdownMenuItem onSelect={() => { setLayout({ order: [...MONEYBALL_COLUMNS], hidden: [...HIDDEN_COLUMNS] }); colWidths.reset() }}>{t.columns.reset}</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        )}>
        <Select value={String(tactic.id)} onValueChange={(v) => { setTacticId(Number(v)); setSlotId(ALL_SLOTS) }}>
          <SelectTrigger size="sm" className="h-8 w-36 sm:w-40" title={t.moneyball.tactic}><SelectValue /></SelectTrigger>
          <SelectContent>
            {tactics.map((tc) => <SelectItem key={tc.id} value={String(tc.id)}>{tc.name}</SelectItem>)}
          </SelectContent>
        </Select>
        <Select value={slotId} onValueChange={setSlotId}>
          <SelectTrigger size="sm" className="h-8 w-48 sm:w-60"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL_SLOTS}>{t.moneyball.allSlots}</SelectItem>
            {team.map((s) => (
              <SelectItem key={s.slotId} value={s.slotId}>
                {t.moneyball.slotLabel(t.positions[s.ip.position], roleName(s.ip.role), s.starterName)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <FilterToggleButton open={filtersOpen} onToggle={toggleFilters} activeCount={activeFilterCount}
          label={activeFilterCount > 0 ? t.common.filtersCount(activeFilterCount) : t.common.filters}
          title={filtersOpen ? t.common.hideFilters : t.common.showFilters} />
      </PageHeader>

      <FilterBar open={filtersOpen}
        onReset={activeFilterCount > 0 ? resetSecondaryFilters : undefined}
        resetLabel={t.squad.resetFilters}
        meta={<span className="max-w-72 text-[11px] leading-tight text-muted-foreground">{t.moneyball.limits}</span>}>
        <div className="relative">
          <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input className="h-8 w-44 pl-8" placeholder={t.scouting.search} value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        <Input className="h-8 w-20" type="number" min={14} max={45} placeholder={t.scouting.minAge} value={minAge} onChange={(e) => setMinAge(e.target.value)} />
        <Input className="h-8 w-20" type="number" min={14} max={45} placeholder={t.scouting.maxAge} value={maxAge} onChange={(e) => setMaxAge(e.target.value)} />
        <AbilityMinSelect label={t.squad.col.ca} title={t.player.caTitle} value={minCa} onChange={setMinCa} />
        <AbilityMinSelect label={t.squad.col.pa} title={t.player.paTitle} value={minPa} onChange={setMinPa} />
        <Input className="h-8 w-32" inputMode="decimal" placeholder={t.moneyball.maxFee} title={t.moneyball.maxFeeTitle} value={maxFee} onChange={(e) => setMaxFee(e.target.value)} />
        <Input className="h-8 w-36" inputMode="decimal" placeholder={t.moneyball.maxWage} title={t.moneyball.maxWageTitle} value={maxWage} onChange={(e) => setMaxWage(e.target.value)} />
        <label className="flex items-center gap-2 text-xs text-muted-foreground"
          title={reach ? t.moneyball.realisticTitle(level(reach.clubLevel), level(reach.level), valueText(reach.fee), wageText(reach.wage),
            params.clubTop, params.reachFeeTop, String(params.reachWageFactor)) : undefined}>
          <Switch checked={realistic} onCheckedChange={setRealistic} />{t.moneyball.realistic}
        </label>
        <label className="flex items-center gap-2 text-xs text-muted-foreground" title={t.moneyball.onlyGainTitle(String(params.minGain))}>
          <Switch checked={onlyGain} onCheckedChange={setOnlyGain} />{t.moneyball.onlyGain}
        </label>
        <label className="flex items-center gap-2 text-xs text-muted-foreground">
          <Switch checked={hideLoaned} onCheckedChange={setHideLoaned} />{t.scouting.hideLoaned}
        </label>
        <Button variant="outline" size="sm"
          className={cn('h-8', onlyShortlist && 'border-[#579DFF]/50 bg-[#1C2B41] text-[#85B8FF] hover:bg-[#1C2B41]/80 hover:text-[#85B8FF]')}
          aria-pressed={onlyShortlist} onClick={() => setOnlyShortlist((v) => !v)}>
          <StarIcon className={cn(onlyShortlist && 'fill-current')} />{t.scouting.shortlist(shortlist.keys.size)}
        </Button>
      </FilterBar>

      <div className="relative flex min-h-0 flex-1 flex-col xl:flex-row">
        <div className={cn('min-h-0 w-full min-w-0 flex-1 overflow-auto bg-background transition-opacity', stale && 'opacity-60')} aria-busy={stale}>
          {stale && (
            <div className="pointer-events-none absolute top-2 right-4 z-30 flex items-center gap-1.5 rounded-md bg-card/95 px-2.5 py-1 text-xs text-[#9FADBC] shadow-md ring-1 ring-border">
              <Loader2Icon className="size-3.5 animate-spin text-[#579DFF]" />{t.moneyball.computing}
            </div>
          )}
          {!result ? (
            <div className="flex items-center gap-2 p-6 text-muted-foreground"><Loader2Icon className="size-4 animate-spin" />{t.moneyball.computing}</div>
          ) : (
            <>
              <ColumnDnd onMove={(from, to) => setLayout((l) => ({ ...l, order: moveColumn(l.order, from, to) }))}
                labelOf={(id) => defOf(id).label}>
                <table {...fixedTable} className={cn('min-w-full w-full border-separate border-spacing-0 text-[13px]', fixedTable.className)}>
                  <thead className="sticky top-0 z-10 bg-[#161A1D] text-left text-[10.5px] font-semibold tracking-wider text-[#738496] uppercase">
                    <tr>
                      {columns.map((c) => {
                        const localKey = isLocalSort(c.id) ? c.id : null
                        const active = localKey ? localSort?.key === localKey : localSort === null && c.sort === sort
                        const down = localKey ? (localSort?.key === localKey ? localSort.desc : false) : (desc ?? moneyballDescending(sort))
                        const onClick = localKey ? () => sortByLocal(localKey) : c.sort ? () => sortBy(c.sort!) : undefined
                        return (
                          <ReorderableTh key={c.id} columnId={c.id} colWidths={colWidths} onClick={onClick}
                            title={[c.title, t.columns.hint].filter(Boolean).join(' — ')}
                            className={cn(
                              'h-9 border-b border-border px-2.5 py-2 align-bottom leading-tight whitespace-nowrap',
                              c.right ? 'text-right' : 'text-left',
                              (c.sort || localKey) && 'cursor-pointer transition-colors hover:text-[#DEE4EA]',
                              active && 'text-[#85B8FF]',
                              c.id === 'name' && 'sticky left-0 z-20 border-r border-border/70 bg-[#161A1D]',
                            )}>
                            <span className={cn('inline-flex items-center gap-1', c.right && 'flex-row-reverse')}>
                              {c.label}
                              {active && (down ? <ArrowDownIcon className="size-3 text-[#579DFF]" /> : <ArrowUpIcon className="size-3 text-[#579DFF]" />)}
                            </span>
                          </ReorderableTh>
                        )
                      })}
                    </tr>
                  </thead>
                  <tbody>
                    {displayRows.map((row) => {
                      const isSel = current?.player.index === row.player.index
                      return (
                        <tr key={row.player.index} onClick={() => setSelected(row)}
                          className={cn(
                            'group cursor-pointer transition-colors hover:bg-[#2C333A]/65',
                            isSel && 'bg-[#1C2B41]/60 shadow-[inset_3px_0_0_#579DFF]',
                          )}>
                          {columns.map((c) => (
                            <td key={c.id} className={cn(
                              'h-11 border-b border-border/70 px-2.5 py-2 text-foreground/85',
                              colWidths.widthOf(c.id) && 'overflow-hidden text-ellipsis',
                              c.right && 'text-right',
                              c.id === 'name' && cn(
                                'sticky left-0 z-[1] border-r border-border/70 font-medium text-foreground transition-colors',
                                isSel ? 'bg-[#1C2B41] shadow-[inset_3px_0_0_#579DFF]' : 'bg-background group-hover:bg-[#262C32]',
                              ),
                            )}>{c.cell(row)}</td>
                          ))}
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </ColumnDnd>
              {result.total > result.rows.length && (
                <p className="px-5 py-3 text-xs text-muted-foreground">{t.scouting.more(result.total - result.rows.length)}</p>
              )}
            </>
          )}
        </div>
        {/* panneau détail seulement quand un joueur est sélectionné */}
        {current && selectedPlayer && model && (
          <DetailPane open onClose={() => setSelected(null)} closeLabel={t.common.close} resizeLabel={t.common.resizePane} closeButton={false}>
            <Breakdown row={current} model={model} params={params} slotText={slotText} onClose={() => setSelected(null)}
              clubLine={t.moneyball.clubLevel(level(levelOf(current.player.club)), level(levelOf(ownClub)))} leagueLine={leagueLine(current)} />
            <PlayerDetail player={selectedPlayer} roles={bestRoles} owner={clubName(db, current.player.owner)} onCompare={setComparing} />
          </DetailPane>
        )}
      </div>
      {comparing && <CompareDialog first={comparing} source="club" onClose={() => setComparing(null)} />}
    </div>
  )
}
