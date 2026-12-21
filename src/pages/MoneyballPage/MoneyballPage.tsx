import { ArrowDownIcon, ArrowUpIcon, Columns3Icon, Loader2Icon, SearchIcon, SlidersHorizontalIcon, StarIcon } from 'lucide-react'
import { useDeferredValue, useEffect, useMemo, useState } from 'react'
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
import { DetailPane, EmptyState, FilterBar, FilterToggleButton, PageHeader, SectionTitle } from '@/components/layout'
import { HistoryPanel } from '@/components/HistoryPanel'
import { ScoutStats } from '@/components/ScoutStats'
import { ShortlistStar } from '@/components/ShortlistStar'
import { usePlayerHistory } from '@/lib/usePlayerHistory'
import { useFilterBar } from '@/lib/windowMode'
import { PlayerDetail } from '@/components/PlayerDetail'
import { AbilityMinSelect } from '@/components/ui'
import { ratingParamsVersion } from '@/domain/rating'
import { getCachedMoneyballModel, getCachedMoneyballRows, setCachedMoneyballModel, setCachedMoneyballRows } from '@/lib/moneyballCache'
import { POSITIONS } from '@/domain/positions'
import { computeModel, computeRows, rankEvaluated, type Evaluated } from '@/lib/moneyballWorker'
import {
  DEFAULT_WEIGHTS, leagueOfClub, modelParamsKey, moneyballDescending, primaryPosition,
  reachOf, squadClubIndex, teamSlots,
  type MoneyballModel, type MoneyballRank, type MoneyballRow, type MoneyballSort, type MoneyballWeights, type TeamSlot,
} from '@/domain/moneyball'
import { clubName, parseValueFilter, parseWageFilter, scoutAsPlayer, scoutKey, scoutToday, type ScoutDb } from '@/domain/scouting'
import type { Player } from '@/domain/types'
import { setMoneyballSettings, useMoneyballSettings } from '@/lib/scoringParams'
import { useShortlist } from '@/lib/shortlist'
import { useValueFormat } from '@/lib/useValueFormat'
import { useScoutDb } from '@/lib/useScoutDb'
import { useSessionState } from '@/lib/useSessionState'
import { useI18n } from '@/i18n'
import { useStore } from '@/store'
import { CompareDialog } from '../CompareDialog'
import {
  ALL_SLOTS, CRITERIA, COLUMNS_KEY, HIDDEN_COLUMNS, LEGACY_COLUMNS_KEY, LIMIT, MONEYBALL_COLUMNS, WIDTHS_KEY,
  criterionHelp, isLocalSort,
  type LocalMoneyballSort,
} from './types'
import { buildColumnDefs } from './components/columnDefs'
import { useStableBy } from './hooks/useStableBy'

export function MoneyballPage() {
  const { t, lang, roleName } = useI18n()
  const { players, roles, tactics, activeClub } = useStore()
  const saveId = activeClub.saveId ?? null
  // les calculs portent sur `live` ; la page affiche `db`, la base du dernier classement (voir plus bas)
  const live = useScoutDb(saveId)
  const [builtModel, setBuiltModel] = useState<{ db: ScoutDb; key: string; model: MoneyballModel } | null>(null)
  const [tacticId, setTacticId] = useSessionState<number | null>(`moneyball.${activeClub.id}.tacticId`, tactics[0]?.id ?? null)
  const [savedSlotId, setSlotId] = useSessionState(`moneyball.${activeClub.id}.slotId`, ALL_SLOTS)
  const [search, setSearch] = useSessionState(`moneyball.${activeClub.id}.search`, '')
  const [minAge, setMinAge] = useSessionState(`moneyball.${activeClub.id}.minAge`, '')
  const [maxAge, setMaxAge] = useSessionState(`moneyball.${activeClub.id}.maxAge`, '')
  const [minCa, setMinCa] = useSessionState(`moneyball.${activeClub.id}.minCa`, '')
  const [minPa, setMinPa] = useSessionState(`moneyball.${activeClub.id}.minPa`, '')
  // indemnité en millions d'euros, salaire en milliers d'euros par semaine
  const [maxFee, setMaxFee] = useSessionState(`moneyball.${activeClub.id}.maxFee`, '')
  const [maxWage, setMaxWage] = useSessionState(`moneyball.${activeClub.id}.maxWage`, '')
  const [hideLoaned, setHideLoaned] = useSessionState(`moneyball.${activeClub.id}.hideLoaned`, false)
  const [onlyGain, setOnlyGain] = useSessionState(`moneyball.${activeClub.id}.onlyGain`, true)
  const [realistic, setRealistic] = useSessionState(`moneyball.${activeClub.id}.realistic`, true)
  const [onlyShortlist, setOnlyShortlist] = useSessionState(`moneyball.${activeClub.id}.onlyShortlist`, false)
  const params = useMoneyballSettings()
  const weights = params.weights
  const setWeights = (w: MoneyballWeights) => setMoneyballSettings({ ...params, weights: w })
  // le modèle n'est réappris que si un de ses réglages change, l'évaluation que si un réglage autre que les poids change
  const modelParams = useStableBy(params, modelParamsKey(params))
  const evalParams = useStableBy(params, JSON.stringify({ ...params, weights: null }))
  const [sort, setSort] = useSessionState<MoneyballSort>(`moneyball.${activeClub.id}.sort`, 'score')
  const [desc, setDesc] = useSessionState<boolean | null>(`moneyball.${activeClub.id}.desc`, null)
  /** Tri local des colonnes absentes de `MoneyballSort` (`position`, `club`, `slot`) sur les lignes affichées. */
  const [localSort, setLocalSort] = useSessionState<{ key: LocalMoneyballSort; desc: boolean } | null>(`moneyball.${activeClub.id}.localSort`, null)
  const [picked, setPicked] = useState<{ db: ScoutDb; row: MoneyballRow } | null>(null)
  const [comparing, setComparing] = useState<Player | null>(null)
  const shortlist = useShortlist()
  const valueText = useValueFormat()
  const [layout, setLayout] = useState(() => {
    // migration v2 → v3 : la colonne minutes devient visible par défaut
    try {
      if (!localStorage.getItem(COLUMNS_KEY) && localStorage.getItem(LEGACY_COLUMNS_KEY)) {
        const legacy = loadColumnLayout(LEGACY_COLUMNS_KEY, MONEYBALL_COLUMNS, HIDDEN_COLUMNS)
        return { order: legacy.order, hidden: legacy.hidden.filter((id) => id !== 'minutes') }
      }
    } catch { /* stockage indisponible */ }
    return loadColumnLayout(COLUMNS_KEY, MONEYBALL_COLUMNS, HIDDEN_COLUMNS)
  })
  const colWidths = useColumnWidths(WIDTHS_KEY)
  useEffect(() => saveColumnLayout(COLUMNS_KEY, layout), [layout])
  const [filtersOpen, toggleFilters] = useFilterBar()
  const activeFilterCount = [search, minAge, maxAge, minCa, minPa, maxFee, maxWage].filter((v) => v !== '').length + (hideLoaned ? 1 : 0) + (onlyShortlist ? 1 : 0) + (!realistic ? 1 : 0) + (!onlyGain ? 1 : 0)
  const resetSecondaryFilters = () => {
    setSearch(''); setMinAge(''); setMaxAge(''); setMinCa(''); setMinPa(''); setMaxFee(''); setMaxWage('')
    setHideLoaned(false); setOnlyShortlist(false); setRealistic(true); setOnlyGain(true)
  }

  const liveToday = useMemo(() => (live ? scoutToday(live) : null), [live])
  // mêmes rôles que la meilleure note du Scouting : rôles avec ballon et rôles perso
  const bestRoles = useMemo(() => roles.filter((r) => r.phase !== 'oop'), [roles])
  const modelKey = useMemo(
    () => `${ratingParamsVersion()}|${bestRoles.map((r) => `${r.id}:${JSON.stringify(r.weights)}`).join('|')}|${modelParamsKey(modelParams)}`,
    [bestRoles, modelParams])
  // cache mémoire : instantané au retour sur l'onglet, vidé uniquement quand la sauvegarde est rafraîchie
  const cachedModel = live ? getCachedMoneyballModel(live, modelKey) : null
  const liveModel = cachedModel ?? (builtModel && builtModel.db === live && builtModel.key === modelKey ? builtModel.model : null)
  const modelArgs = useMemo(() => ({ modelKey, roles: bestRoles, params: modelParams }), [modelKey, bestRoles, modelParams])
  // apprentissage du marché (≈ 1 s sur une base complète, dans le worker) : seulement si absent du cache
  useEffect(() => {
    if (!live || !liveToday || liveModel) return
    let cancelled = false
    computeModel(live, liveToday, modelArgs)
      .then((m) => {
        setCachedMoneyballModel(live, modelArgs.modelKey, m)
        if (!cancelled) setBuiltModel({ db: live, key: modelArgs.modelKey, model: m })
      })
      .catch((e) => { if (!cancelled) toast.error(String(e)) })
    return () => { cancelled = true }
  }, [live, liveToday, liveModel, modelArgs])

  const tactic = tactics.find((tc) => tc.id === tacticId) ?? tactics[0] ?? null
  const team = useMemo(() => (tactic ? teamSlots(tactic.slots, players, roles) : []), [tactic, players, roles])
  // poste retenu absent de la tactique (modifiée depuis) : tous les postes
  const slotId = team.some((s) => s.slotId === savedSlotId) ? savedSlotId : ALL_SLOTS
  const liveOwnClub = useMemo(() => (live ? squadClubIndex(live, players) : -1), [live, players])
  const reach = useMemo(() => (liveModel ? reachOf(liveModel.clubLevels, liveOwnClub, players, evalParams) : null), [liveModel, liveOwnClub, players, evalParams])
  const slotText = (s: TeamSlot) => `${t.positions[s.ip.position]} · ${roleName(s.ip.role)}`

  const filters = useDeferredValue(useMemo(() => {
    const num = (s: string, unit = 1) => {
      const n = Number(s.replace(',', '.'))
      return s.trim() === '' || !Number.isFinite(n) ? null : n * unit
    }
    return {
      search, slotId: slotId === ALL_SLOTS ? null : slotId, minAge: num(minAge), maxAge: num(maxAge),
      minCa: num(minCa), minPa: num(minPa),
      maxFee: parseValueFilter(maxFee), maxWage: parseWageFilter(maxWage), hideLoaned, onlyGain, ownClub: liveOwnClub, reach: realistic ? reach : null,
      only: onlyShortlist ? shortlist.keys : null,
    }
  }, [search, slotId, minAge, maxAge, minCa, minPa, maxFee, maxWage, hideLoaned, onlyGain, liveOwnClub, realistic, reach, onlyShortlist, shortlist.keys]))
  // partie lente (toute la base notée sur chaque poste) : mise en cache en mémoire tant que la sauvegarde n'est pas rafraîchie
  const evalCacheKey = useMemo(() => {
    const teamSig = team.map((s) => `${s.slotId}:${s.ip.role.id}:${s.oop.role.id}:${s.starter.toFixed(2)}:${s.backup.toFixed(2)}`).join('|')
    const onlySig = filters.only ? [...filters.only].sort().join(',') : ''
    const filterSig = JSON.stringify({ ...filters, only: onlySig })
    return `${modelKey}|${activeClub.id}|${tactic?.id ?? ''}|${teamSig}|${filterSig}|${JSON.stringify({ ...evalParams, weights: null })}`
  }, [modelKey, activeClub.id, tactic?.id, team, filters, evalParams])
  // évaluation en Rust (lignes gardées là-bas) ; l'ancien résultat reste affiché (atténué) pendant le calcul
  const [evaluated, setEvaluated] = useState<{ db: ScoutDb; key: string; ev: Evaluated } | null>(null)
  const cachedEv = live ? getCachedMoneyballRows(live, evalCacheKey) : null
  useEffect(() => {
    if (!live || !liveModel || !liveToday || !team.length || cachedEv) return
    let cancelled = false
    computeRows(live, liveModel, modelArgs, team, filters, liveToday, evalParams, evalCacheKey)
      .then((computed) => {
        setCachedMoneyballRows(live, evalCacheKey, computed)
        if (!cancelled) setEvaluated({ db: live, key: evalCacheKey, ev: computed })
      })
      .catch((e) => { if (!cancelled) toast.error(String(e)) })
    return () => { cancelled = true }
  }, [live, liveModel, liveToday, team, filters, evalParams, evalCacheKey, cachedEv, modelArgs])
  const ev = !team.length ? null : cachedEv ?? (evaluated?.db === live ? evaluated?.ev : null) ?? null
  // tri et poids : classement des lignes évaluées (quelques millisecondes), seules les lignes affichées reviennent
  const rank = useDeferredValue(useMemo(() => ({ weights, sort, desc, limit: LIMIT }), [weights, sort, desc]))
  const [ranked, setRanked] = useState<{ db: ScoutDb; model: MoneyballModel; ev: Evaluated; rank: MoneyballRank; result: { rows: MoneyballRow[]; total: number } } | null>(null)
  useEffect(() => {
    if (!live || !liveModel || !ev) return
    let cancelled = false
    rankEvaluated(ev, rank)
      .then((result) => { if (!cancelled) setRanked({ db: live, model: liveModel, ev, rank, result }) })
      .catch((e) => { if (!cancelled) toast.error(String(e)) })
    return () => { cancelled = true }
  }, [live, liveModel, ev, rank])
  // après une relecture, l'ancien classement reste affiché avec sa base et son modèle jusqu'au nouveau
  const view = live && team.length ? ranked : null
  const result = view?.result ?? null
  const db = view?.db ?? live
  const model = view?.model ?? liveModel
  const today = useMemo(() => (db ? scoutToday(db) : null), [db])
  const ownClub = useMemo(() => (db ? squadClubIndex(db, players) : -1), [db, players])
  const stale = (!cachedEv && evaluated !== null && evaluated.key !== evalCacheKey) || (ranked !== null && ranked.ev !== ev)
  // la ligne sélectionnée suit les nouveaux calculs (poids, poste visé…)
  const same = (r: MoneyballRow) => picked !== null
    && (picked.db === db ? r.player.index === picked.row.player.index : scoutKey(r.player) === scoutKey(picked.row.player))
  const current = picked && (result?.rows.find(same) ?? (picked.db === db ? picked.row : null))
  // base relue : la sélection passe à la nouvelle ligne du joueur (abandonnée s'il n'est plus classé)
  if (picked && db && picked.db !== db) setPicked(current && { db, row: current })
  const setSelected = (row: MoneyballRow | null) => setPicked(row && db ? { db, row } : null)
  const selectedPlayer = useMemo(() => (db && today && current ? scoutAsPlayer(current.player, db, today) : null), [db, today, current])
  const selectedHistory = usePlayerHistory({ subject: current ? scoutKey(current.player) : null })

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

  const columnDefs = buildColumnDefs({ t, lang, db, params, ownClub, slotText, level, levelOf, leagueLine, per90, shortlist, valueText })
  // ordre enregistré et colonnes affichées (le nom reste toujours affiché)
  const defOf = (id: string) => columnDefs.find((c) => c.id === id)!
  const columns = layout.order.filter((id) => !layout.hidden.includes(id)).map(defOf)
  const fixedTable = colWidths.tableProps(columns.map((c) => c.id))
  const toggleColumn = (id: string, show: boolean) =>
    setLayout((l) => ({ ...l, hidden: show ? l.hidden.filter((x) => x !== id) : [...l.hidden, id] }))
  const hiddenColumns = layout.hidden.map((id) => ({ id, label: defOf(id).label }))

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
                    <input type="range" min={0} max={2} step={0.25} value={weights[c]} className="accent-primary"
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
          className={cn('h-8', onlyShortlist && 'border-primary/50 bg-info-soft text-info-text hover:bg-info-soft/80 hover:text-info-text')}
          aria-pressed={onlyShortlist} onClick={() => setOnlyShortlist((v) => !v)}>
          <StarIcon className={cn(onlyShortlist && 'fill-current')} />{t.scouting.shortlist(shortlist.keys.size)}
        </Button>
      </FilterBar>

      <div className="relative flex min-h-0 flex-1 flex-col xl:flex-row">
        <div className={cn('min-h-0 w-full min-w-0 flex-1 overflow-auto bg-background transition-opacity', stale && 'opacity-60')} aria-busy={stale}>
          {stale && (
            <div className="pointer-events-none absolute top-2 right-4 z-30 flex items-center gap-1.5 rounded-md bg-card/95 px-2.5 py-1 text-xs text-muted-foreground shadow-md ring-1 ring-border">
              <Loader2Icon className="size-3.5 animate-spin text-primary" />{t.moneyball.computing}
            </div>
          )}
          {!result ? (
            <div className="flex items-center gap-2 p-6 text-muted-foreground"><Loader2Icon className="size-4 animate-spin" />{t.moneyball.computing}</div>
          ) : (
            <>
              <ColumnDnd onMove={(from, to) => setLayout((l) => ({ ...l, order: moveColumn(l.order, from, to) }))}
                labelOf={(id) => defOf(id).label}>
                <table {...fixedTable} className={cn('min-w-full w-full border-separate border-spacing-0 text-[13px]', fixedTable.className)}>
                  <thead className="sticky top-0 z-10 bg-surface-sunken text-left text-[10.5px] font-semibold tracking-wider text-subtlest uppercase">
                    <tr>
                      {columns.map((c) => {
                        const localKey = isLocalSort(c.id) ? c.id : null
                        const active = localKey ? localSort?.key === localKey : localSort === null && c.sort === sort
                        const down = localKey ? (localSort?.key === localKey ? localSort.desc : false) : (desc ?? moneyballDescending(sort))
                        const onClick = localKey ? () => sortByLocal(localKey) : c.sort ? () => sortBy(c.sort!) : undefined
                        return (
                          <ReorderableTh key={c.id} columnId={c.id} colWidths={colWidths} onClick={onClick}
                            onHide={c.id !== 'name' && columns.length > 1 ? () => toggleColumn(c.id, false) : undefined}
                            hiddenColumns={hiddenColumns}
                            onShow={(id) => toggleColumn(id, true)}
                            title={[c.title, t.columns.hint].filter(Boolean).join(' — ')}
                            className={cn(
                              'h-9 border-b border-border px-2.5 py-2 align-bottom leading-tight whitespace-nowrap',
                              c.right ? 'text-right' : 'text-left',
                              (c.sort || localKey) && 'cursor-pointer transition-colors hover:text-foreground',
                              active && 'text-info-text',
                              c.id === 'name' && 'sticky left-0 z-20 border-r border-border/70 bg-surface-sunken',
                            )}>
                            <span className={cn('inline-flex items-center gap-1', c.right && 'flex-row-reverse')}>
                              {c.label}
                              {active && (down ? <ArrowDownIcon className="size-3 text-primary" /> : <ArrowUpIcon className="size-3 text-primary" />)}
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
                          tabIndex={0}
                          onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setSelected(row) } }}
                          className={cn(
                            'group cursor-pointer transition-colors hover:bg-secondary/65',
                            isSel && 'bg-info-soft/60 shadow-[inset_3px_0_0_var(--color-primary)]',
                          )}>
                          {columns.map((c) => (
                            <td key={c.id} className={cn(
                              'h-11 border-b border-border/70 px-2.5 py-2 text-foreground/85',
                              colWidths.widthOf(c.id) && 'overflow-hidden text-ellipsis',
                              c.right && 'text-right',
                              c.id === 'name' && cn(
                                'sticky left-0 z-[1] border-r border-border/70 font-medium text-foreground transition-colors',
                                isSel ? 'bg-info-soft shadow-[inset_3px_0_0_var(--color-primary)]' : 'bg-background group-hover:bg-surface-raised',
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
        <DetailPane open={!!(current && selectedPlayer)} onClose={() => setSelected(null)} closeLabel={t.common.close} resizeLabel={t.common.resizePane}>
          {current && selectedPlayer && (
            <PlayerDetail player={selectedPlayer} roles={bestRoles} owner={clubName(db, current.player.owner)} onCompare={setComparing}
              extra={<>
                <ScoutStats db={db} player={current.player} />
                {selectedHistory.length > 1 && (
                  <div>
                    <SectionTitle>{t.history.shortlistHistory}</SectionTitle>
                    <HistoryPanel history={selectedHistory} roles={bestRoles} compact />
                  </div>
                )}
              </>}
              actions={<ShortlistStar on={shortlist.keys.has(scoutKey(current.player))} onToggle={() => shortlist.toggle(scoutKey(current.player))} />} />
          )}
        </DetailPane>
      </div>
      {comparing && <CompareDialog first={comparing} source="club" onClose={() => setComparing(null)} />}
    </div>
  )
}
