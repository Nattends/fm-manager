import { open } from '@tauri-apps/plugin-dialog'
import { ArrowDownIcon, ArrowUpIcon, ChevronsUpDownIcon, Columns3Icon, DatabaseIcon, Loader2Icon, SearchIcon, StarIcon } from 'lucide-react'
import { useDeferredValue, useEffect, useMemo, useState, type ReactNode } from 'react'
import { toast } from 'sonner'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Switch } from '@/components/ui/switch'
import { ClubLogo } from '@/components/ClubLogo'
import { DetailPane, EmptyState, FilterBar, FilterToggleButton, PageHeader, SectionTitle } from '@/components/layout'
import { HistoryPanel } from '@/components/HistoryPanel'
import { usePlayerHistory } from '@/lib/usePlayerHistory'
import { searchScoutsFast } from '@/lib/fastRating'
import { useFilterBar } from '@/lib/windowMode'
import { PositionChip } from '@/components/chips'
import { Flag, NationalityPicker } from '@/components/Nationality'
import { ColumnDnd, ReorderableTh } from '@/components/ReorderableColumns'
import { useColumnWidths } from '@/lib/useColumnWidths'
import { PlayerDetail } from '@/components/PlayerDetail'
import { ScoutStats } from '@/components/ScoutStats'
import { ShortlistStar } from '@/components/ShortlistStar'
import { formatStat, isSeasonStat, SEASON_STATS, seasonStat, type SeasonStat } from '@/domain/seasonStats'
import { useValueFormat } from '@/lib/useValueFormat'
import { RoleSelect } from '@/components/RoleSelect'
import { Ability, AbilityMinSelect, AvgRating, RatingBadge } from '@/components/ui'
import { loadScouting, peekScouting, refreshScouting } from '@/data/fmSave'
import { moveColumn } from '@/domain/columnLayout'
import { ageAt, isoDate, type GameDate } from '@/domain/fmSave'
import { nationalityLabel } from '@/domain/nationalities'
import { POSITIONS, type Position } from '@/domain/positions'
import {
  clubName, defaultDescending, findScout, parseValueFilter, parseWageFilter, playedPositions, scoutAsPlayer, scoutFoot, scoutKey, scoutSuggestions, scoutToday,
  type ScoutDb, type ScoutPlayer, type ScoutRef, type ScoutRow, type ScoutSort,
} from '@/domain/scouting'
import { clubLeague, leagueLabel } from '@/domain/leagues'
import type { Player, RoleDefinition } from '@/domain/types'
import { loadColumnLayout, saveColumnLayout } from '@/lib/columnPrefs'
import { useShortlist } from '@/lib/shortlist'
import { lastSavePath } from '@/lib/saveLink'
import { useSessionState } from '@/lib/useSessionState'
import { useI18n } from '@/i18n'
import { useStore } from '@/store'
import { CompareDialog } from './CompareDialog'

/** Lignes affichées au plus : au-delà, il faut affiner les filtres. */
const LIMIT = 200

/** Colonnes du tableau ; toutes sont triables (`positions` en local sur les lignes affichées, sans modifier `fm_scout_search`). */
type BaseColumn = 'name' | 'age' | 'club' | 'league' | 'positions' | 'foot' | 'contract' | 'wage' | 'value' | 'ca' | 'pa' | 'avgRating' | 'rating'
type ScoutColumn = BaseColumn | SeasonStat
const BASE_COLUMNS: BaseColumn[] = ['name', 'age', 'club', 'league', 'positions', 'foot', 'contract', 'wage', 'value', 'ca', 'pa', 'avgRating', 'rating']
const SCOUT_COLUMNS: ScoutColumn[] = [...BASE_COLUMNS, ...SEASON_STATS]
/** Stats affichées par défaut ; les autres s'ajoutent depuis le menu « Columns ». */
const DEFAULT_STATS: SeasonStat[] = ['minutes', 'goals', 'assists']
const HIDDEN_COLUMNS = SEASON_STATS.filter((s) => !DEFAULT_STATS.includes(s))
const COLUMNS_KEY = 'scouting.columns'
const WIDTHS_KEY = 'scouting.columnWidths'
const sortOf = (c: ScoutColumn): ScoutSort | null => (c === 'positions' ? null : c)

/** Index du poste principal affiché dans `POSITIONS`, null si le joueur n'a aucun poste Compétent. */
function scoutPrimaryPosIndex(p: ScoutPlayer): number | null {
  const first = playedPositions(p, 1)[0]
  return first ? POSITIONS.indexOf(first.pos) : null
}

/** Deux bornes (min, max) d'un montant, sous un même libellé. */
function RangeInputs({ label, title, min, max, onMin, onMax }: {
  label: string
  title: string
  min: string
  max: string
  onMin: (v: string) => void
  onMax: (v: string) => void
}) {
  const { t } = useI18n()
  return (
    <div className="flex items-center gap-1" title={title}>
      <span className="text-xs whitespace-nowrap text-muted-foreground">{label}</span>
      <Input className="h-8 w-16" inputMode="decimal" placeholder={t.scouting.min} value={min} onChange={(e) => onMin(e.target.value)} />
      <span className="text-xs text-muted-foreground">–</span>
      <Input className="h-8 w-16" inputMode="decimal" placeholder={t.scouting.max} value={max} onChange={(e) => onMax(e.target.value)} />
    </div>
  )
}

/** Nombre de suggestions affichées sous le champ de recherche. */
const SUGGESTIONS_LIMIT = 8

/**
 * Champ de recherche par nom avec suggestions (nationalité, âge, club) dès 2 lettres ; un clic
 * ou Entrée sur une suggestion ouvre la fiche du joueur (`onPick`), Échap ferme la liste.
 */
function PlayerSearchInput({ db, today, value, onChange, onPick }: {
  db: ScoutDb
  today: GameDate
  value: string
  onChange: (v: string) => void
  onPick: (p: ScoutPlayer) => void
}) {
  const { t, lang } = useI18n()
  const [focused, setFocused] = useState(false)
  const [dismissed, setDismissed] = useState(false)
  const [active, setActive] = useState(0)
  // différé pour garder la saisie fluide : la suggestion parcourt toute la base
  const query = useDeferredValue(value)
  const suggestions = useMemo(() => scoutSuggestions(db, query, SUGGESTIONS_LIMIT), [db, query])
  const open = focused && !dismissed && value.trim().length >= 2
  const current = suggestions.length ? Math.min(active, suggestions.length - 1) : 0
  const pick = (p: ScoutPlayer) => {
    onPick(p)
    setDismissed(true)
  }

  return (
    <div className="relative">
      <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
      <Input className="h-8 w-44 pl-8 sm:w-52" placeholder={t.scouting.search} value={value}
        onChange={(e) => { onChange(e.target.value); setDismissed(false); setActive(0) }}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        onKeyDown={(e) => {
          if (!open) return
          if (e.key === 'Escape') { setDismissed(true); return }
          if (suggestions.length === 0) return
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault()
            setActive((a) => (Math.min(a, suggestions.length - 1) + (e.key === 'ArrowDown' ? 1 : -1) + suggestions.length) % suggestions.length)
          } else if (e.key === 'Enter') {
            e.preventDefault()
            pick(suggestions[current])
          }
        }} />
      {open && (
        <div className="absolute top-full left-0 z-50 mt-1 w-72 overflow-hidden rounded-md border border-border bg-popover shadow-lg">
          {suggestions.length === 0 ? (
            <p className="px-3 py-2 text-xs text-muted-foreground">{t.scouting.noSuggestion}</p>
          ) : suggestions.map((p, i) => {
            const club = clubName(db, p.club)
            const owner = clubName(db, p.owner)
            const meta = [
              p.nationality ? nationalityLabel(p.nationality, lang) : '',
              t.player.ageValue(ageAt(p.birth, today)),
              club || t.scouting.free,
              owner ? t.scouting.loanFrom(owner) : '',
            ].filter(Boolean).join(' · ')
            return (
              <button type="button" key={p.index}
                onMouseDown={(e) => { e.preventDefault(); pick(p) }}
                onMouseEnter={() => setActive(i)}
                className={cn('flex w-full items-center gap-2 px-3 py-1.5 text-left text-[13px] transition-colors',
                  i === current ? 'bg-secondary' : 'hover:bg-secondary/50')}>
                {p.nationality ? <Flag code={p.nationality} /> : <span className="w-4 shrink-0" />}
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium text-foreground">{p.name}</span>
                  <span className="block truncate text-[11px] text-muted-foreground">{meta}</span>
                </span>
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}


export function ScoutingPage() {
  const { t, lang, roleName } = useI18n()
  const { roles, activeClub, activeSave, linkClubToSave } = useStore()
  const saveId = activeClub.saveId ?? null
  const [db, setDb] = useState<ScoutDb | null | undefined>(() => peekScouting(saveId))
  const [reading, setReading] = useState(false)
  const [search, setSearch] = useSessionState(`scouting.${activeClub.id}.search`, '')
  const [positions, setPositions] = useSessionState<Position[]>(`scouting.${activeClub.id}.positions`, [])
  const [hideLoaned, setHideLoaned] = useSessionState(`scouting.${activeClub.id}.hideLoaned`, false)
  const [clubNation, setClubNation] = useSessionState(`scouting.${activeClub.id}.clubNation`, '')
  const [roleId, setRoleId] = useSessionState<string | null>(`scouting.${activeClub.id}.role`, null)
  const role = useMemo(() => roles.find((r) => r.id === roleId) ?? null, [roles, roleId])
  const setRole = (r: RoleDefinition | null) => setRoleId(r?.id ?? null)
  const [minAge, setMinAge] = useSessionState(`scouting.${activeClub.id}.minAge`, '')
  const [maxAge, setMaxAge] = useSessionState(`scouting.${activeClub.id}.maxAge`, '')
  // salaire en milliers d'euros par semaine, valeur en millions d'euros
  const [minWage, setMinWage] = useSessionState(`scouting.${activeClub.id}.minWage`, '')
  const [maxWage, setMaxWage] = useSessionState(`scouting.${activeClub.id}.maxWage`, '')
  const [minValue, setMinValue] = useSessionState(`scouting.${activeClub.id}.minValue`, '')
  const [maxValue, setMaxValue] = useSessionState(`scouting.${activeClub.id}.maxValue`, '')
  const [nationality, setNationality] = useSessionState(`scouting.${activeClub.id}.nationality`, '')
  const [club, setClub] = useSessionState(`scouting.${activeClub.id}.club`, '')
  const [sort, setSort] = useSessionState<ScoutSort>(`scouting.${activeClub.id}.sort`, 'rating')
  /** Sens du tri choisi en cliquant à nouveau sur la colonne ; null = sens par défaut de la colonne. */
  const [desc, setDesc] = useSessionState<boolean | null>(`scouting.${activeClub.id}.desc`, null)
  /** Tri local de la colonne `positions` sur les lignes affichées (non supporté par `fm_scout_search`). */
  const [positionsSort, setPositionsSort] = useSessionState<'asc' | 'desc' | null>(`scouting.${activeClub.id}.positionsSort`, null)
  const [layout, setLayout] = useState(() => loadColumnLayout(COLUMNS_KEY, SCOUT_COLUMNS, HIDDEN_COLUMNS))
  const [minMinutes, setMinMinutes] = useSessionState(`scouting.${activeClub.id}.minMinutes`, '')
  const [minCa, setMinCa] = useSessionState(`scouting.${activeClub.id}.minCa`, '')
  const [maxCa, setMaxCa] = useSessionState(`scouting.${activeClub.id}.maxCa`, '')
  const [minPa, setMinPa] = useSessionState(`scouting.${activeClub.id}.minPa`, '')
  const [maxPa, setMaxPa] = useSessionState(`scouting.${activeClub.id}.maxPa`, '')
  const colWidths = useColumnWidths(WIDTHS_KEY)
  const shortlist = useShortlist()
  const [onlyShortlist, setOnlyShortlist] = useSessionState(`scouting.${activeClub.id}.onlyShortlist`, false)
  useEffect(() => saveColumnLayout(COLUMNS_KEY, layout), [layout])
  const [selectedRef, setSelectedRef] = useSessionState<ScoutRef | null>(`scouting.${activeClub.id}.selected`, null)
  const selected = useMemo(() => (db ? findScout(db, selectedRef) : null), [db, selectedRef])
  const setSelected = (p: ScoutPlayer | null) => setSelectedRef(p && { index: p.index, key: scoutKey(p) })
  const [comparing, setComparing] = useState<Player | null>(null)
  const [filtersOpen, toggleFilters] = useFilterBar()
  const activeFilterCount = [minAge, maxAge, minWage, maxWage, minValue, maxValue, minCa, maxCa, minPa, maxPa, nationality, club, clubNation, minMinutes].filter((v) => v !== '').length + (hideLoaned ? 1 : 0)
  const resetSecondaryFilters = () => {
    setMinAge(''); setMaxAge(''); setMinWage(''); setMaxWage(''); setMinValue(''); setMaxValue('')
    setMinCa(''); setMaxCa(''); setMinPa(''); setMaxPa(''); setNationality(''); setClub(''); setClubNation(''); setMinMinutes(''); setHideLoaned(false)
  }

  useEffect(() => {
    if (db !== undefined) return
    let cancelled = false
    loadScouting(saveId)
      .then((d) => { if (!cancelled) setDb(d) })
      .catch((e) => { if (!cancelled) { setDb(null); toast.error(String(e)) } })
    return () => { cancelled = true }
  }, [db, saveId])

  /** Première base : lit la sauvegarde liée au club actif, ou en demande une. */
  const build = async () => {
    let targetSave = activeSave
    if (!targetSave) {
      const picked = await open({ title: t.fmSave.pickTitle, defaultPath: lastSavePath(), filters: [{ name: 'Football Manager', extensions: ['fm'] }] })
      if (typeof picked !== 'string') return
      targetSave = await linkClubToSave(activeClub.id, picked, null)
    }
    setReading(true)
    try {
      await refreshScouting(targetSave.path, { saveId: targetSave.id, clubId: activeClub.id })
      setDb(await loadScouting(targetSave.id))
    } catch (e) {
      toast.error(t.settings.refreshFailed(String(e)))
    } finally {
      setReading(false)
    }
  }

  const today = useMemo(() => (db ? scoutToday(db) : null), [db])
  const selectedPlayer = useMemo(() => (db && today && selected ? scoutAsPlayer(selected, db, today) : null), [db, today, selected])
  const selectedHistory = usePlayerHistory({ subject: selected ? scoutKey(selected) : null })
  // joueurs de la shortlist absents de la base (après une actualisation, par exemple)
  const missing = useMemo(() => {
    if (!db || !shortlist.keys.size) return 0
    const present = new Set(db.players.map(scoutKey))
    return [...shortlist.keys].filter((k) => !present.has(k)).length
  }, [db, shortlist.keys])
  // base lue avant la v0.15 : pas de valeurs tant qu'elle n'est pas actualisée
  // base lue avant la v0.16 : pas de notes moyennes tant qu'elle n'est pas actualisée
  const hasValues = useMemo(() => !!db?.players.some((p) => p.value !== null) && !!db?.players.some((p) => p.avgRating !== null), [db])
  // meilleure note : rôles avec ballon (les rôles sans ballon n'ont que 2-3 attributs clés) et rôles perso
  const bestRoles = useMemo(() => roles.filter((r) => r.phase !== 'oop'), [roles])
  const positionRoles = useMemo(
    () => (positions.length ? roles.filter((r) => r.positions.some((p) => positions.includes(p))) : roles), [roles, positions])
  // objet stable (sinon la recherche repartirait à chaque rendu), différé pour garder la saisie fluide
  const filters = useDeferredValue(useMemo(() => {
    const num = (s: string, unit = 1) => {
      const n = Number(s.replace(',', '.'))
      return s.trim() === '' || !Number.isFinite(n) ? null : n * unit
    }
    return {
      search, positions, role, roles: bestRoles, minAge: num(minAge), maxAge: num(maxAge),
      minWage: parseWageFilter(minWage), maxWage: parseWageFilter(maxWage), minValue: parseValueFilter(minValue), maxValue: parseValueFilter(maxValue),
      nationality: nationality || null, club, clubNation: clubNation || null, hideLoaned, minMinutes: num(minMinutes),
      minCa: num(minCa), maxCa: num(maxCa), minPa: num(minPa), maxPa: num(maxPa),
      only: onlyShortlist ? shortlist.keys : null, sort, desc, limit: LIMIT,
    }
  }, [search, positions, role, bestRoles, minAge, maxAge, minWage, maxWage, minValue, maxValue, nationality, club, clubNation, hideLoaned, minMinutes,
    minCa, maxCa, minPa, maxPa, onlyShortlist, shortlist.keys, sort, desc]))
  /** Clic sur une colonne serveur : annule le tri local des postes ; un second clic inverse le sens. */
  const sortBy = (key: ScoutSort) => {
    if (positionsSort !== null) {
      setPositionsSort(null)
      if (key !== sort) {
        setSort(key)
        setDesc(null)
      }
      return
    }
    if (key === sort) setDesc(!(desc ?? defaultDescending(key)))
    else {
      setSort(key)
      setDesc(null)
    }
  }
  /** Clic sur `positions` : trie les lignes chargées selon le poste principal dans `POSITIONS` (inconnus en dernier). */
  const sortByPositions = () => setPositionsSort((prev) => (prev === 'asc' ? 'desc' : 'asc'))
  const valueText = useValueFormat()
  // recherche calculée en Rust (repli TypeScript) ; le résultat précédent reste affiché pendant le calcul
  const [found, setFound] = useState<{ db: ScoutDb; result: { rows: ScoutRow[]; total: number } } | null>(null)
  useEffect(() => {
    if (!db || !today) return
    let cancelled = false
    void searchScoutsFast(db, filters, today, t.scouting.free).then((result) => { if (!cancelled) setFound({ db, result }) })
    return () => { cancelled = true }
  }, [db, today, filters, t])
  const result = found && found.db === db ? found.result : null
  const displayRows = useMemo(() => {
    if (!result) return []
    if (!positionsSort) return result.rows
    const dir = positionsSort === 'desc' ? -1 : 1
    return [...result.rows].sort((a, b) => {
      const ai = scoutPrimaryPosIndex(a.player)
      const bi = scoutPrimaryPosIndex(b.player)
      if (ai === null || bi === null) return ai === bi ? 0 : ai === null ? 1 : -1
      if (ai !== bi) return (ai - bi) * dir
      return a.player.name.localeCompare(b.player.name, lang)
    })
  }, [result, positionsSort, lang])
  const togglePosition = (p: Position, on: boolean) => {
    const next = POSITIONS.filter((x) => (x === p ? on : positions.includes(x)))
    setPositions(next)
    if (role && next.length && !role.positions.some((x) => next.includes(x))) setRole(null)
  }

  const dateLabel = (d: GameDate) => new Date(`${isoDate(d)}T00:00:00`).toLocaleDateString(lang, { day: 'numeric', month: 'long', year: 'numeric' })

  if (db === undefined || (db && today && !result)) {
    return <div className="flex items-center gap-2 p-6 text-muted-foreground"><Loader2Icon className="size-4 animate-spin" />{t.common.loading}</div>
  }
  if (!db || !today || !result) {
    return (
      <div className="flex h-full flex-col">
        <PageHeader title={t.scouting.title} />
        <EmptyState message={t.scouting.empty}
          action={(
            <Button onClick={() => void build()} disabled={reading}>
              {reading ? <Loader2Icon className="animate-spin" /> : <DatabaseIcon />}{reading ? t.scouting.reading : t.scouting.emptyAction}
            </Button>
          )} />
      </div>
    )
  }

  type ColumnDef = { label: string; title?: string; right?: boolean; cellClass?: string; cell: (r: ScoutRow) => ReactNode }
  const statColumns = Object.fromEntries(SEASON_STATS.map((stat): [SeasonStat, ColumnDef] => [stat, {
    label: t.scouting.stat[stat].short, title: t.scouting.stat[stat].long, right: true, cellClass: 'tabular-nums text-foreground/85',
    cell: ({ player: p }) => formatStat(stat, seasonStat(p, stat), lang),
  }])) as Record<SeasonStat, ColumnDef>
  /** Contenu de chaque colonne du tableau. */
  const columnDefs: Record<ScoutColumn, ColumnDef> = {
    ...statColumns,
    name: {
      label: t.fmImport.nameCol, cellClass: 'font-medium text-foreground',
      cell: ({ player: p }) => (
        <span className="inline-flex items-center gap-1.5">
          <ShortlistStar on={shortlist.keys.has(scoutKey(p))} onToggle={() => shortlist.toggle(scoutKey(p))} />
          {p.nationality && <Flag code={p.nationality} />}{p.name}
        </span>
      ),
    },
    age: { label: t.squad.col.age, right: true, cellClass: 'tabular-nums', cell: (r) => r.age },
    club: {
      label: t.squad.col.club, cellClass: 'max-w-56',
      cell: ({ player: p }) => {
        const owner = clubName(db, p.owner)
        const club = clubName(db, p.club)
        return (
          <span className="flex min-w-0 items-center gap-1.5 text-muted-foreground" title={owner ? t.scouting.loanFrom(owner) : undefined}>
            {club && <ClubLogo name={club} size={16} />}
            <span className="truncate">
              {club || <span className="text-subtlest">{t.scouting.free}</span>}
              {owner && <span className="text-subtlest"> · {t.scouting.loanFrom(owner)}</span>}
            </span>
          </span>
        )
      },
    },
    league: {
      label: t.moneyball.col.league, title: t.moneyball.help.league, cellClass: 'max-w-44',
      cell: ({ player: p }) => {
        const l = clubLeague(db, p.club)
        return l < 0 ? <span className="text-subtlest">–</span> : (
          <span className="inline-flex max-w-full items-center gap-1.5 text-muted-foreground">
            {db.leagues[l].nation && <Flag code={db.leagues[l].nation} />}
            <span className="truncate">{leagueLabel(db.leagues[l])}</span>
          </span>
        )
      },
    },
    positions: {
      label: t.squad.col.positions,
      cell: ({ player: p }) => <span className="inline-flex gap-1">{playedPositions(p).map((x) => <PositionChip key={x.pos} position={x.pos} familiarity={x.v} />)}</span>,
    },
    foot: { label: t.player.foot, cell: ({ player: p }) => t.foot[scoutFoot(p)] },
    contract: { label: t.player.contractEnd, cellClass: 'tabular-nums text-foreground/85', cell: ({ player: p }) => (p.contractEnd ? isoDate(p.contractEnd) : '–') },
    wage: {
      label: t.player.wage, right: true, cellClass: 'tabular-nums text-foreground/85',
      cell: ({ player: p }) => (p.wage !== null ? t.scouting.perWeek(p.wage.toLocaleString(lang)) : '–'),
    },
    value: { label: t.scouting.value, title: t.scouting.valueTitle, right: true, cellClass: 'tabular-nums text-foreground/85', cell: ({ player: p }) => valueText(p.value) },
    ca: { label: t.squad.col.ca, title: t.player.ca, right: true, cell: ({ player: p }) => <Ability value={p.ca} kind="ca" className="text-xs" /> },
    pa: { label: t.squad.col.pa, title: t.player.pa, right: true, cell: ({ player: p }) => <Ability value={p.pa} kind="pa" className="text-xs" /> },
    avgRating: {
      label: t.rating.avgShort, title: t.rating.avg, right: true,
      cell: ({ player: p }) => <AvgRating value={p.avgRating} matches={p.ratedMatches} className="text-xs" />,
    },
    rating: {
      label: role ? t.scouting.rating : t.scouting.bestRating, right: true,
      cell: ({ rating, ratedRole }) => rating && ratedRole && (
        <span className="flex items-center justify-end gap-2">
          {!role && <span className="max-w-40 truncate text-[11px] text-muted-foreground">{roleName(ratedRole)}</span>}
          <RatingBadge rating={rating} size="sm" />
        </span>
      ),
    },
  }
  // ordre enregistré et colonnes affichées (le nom reste toujours affiché)
  const order = layout.order as ScoutColumn[]
  const visible = order.filter((c) => !layout.hidden.includes(c))
  const fixedTable = colWidths.tableProps(visible)
  const toggleColumn = (id: string, show: boolean) =>
    setLayout((l) => ({ ...l, hidden: show ? l.hidden.filter((x) => x !== id) : [...l.hidden, id] }))
  const hiddenColumns = layout.hidden.map((id) => ({
    id, label: columnDefs[id as ScoutColumn].label, group: isSeasonStat(id) ? t.scouting.statColumns : undefined,
  }))

  return (
    <div className="flex h-full flex-col">
      <PageHeader title={t.scouting.title} count={t.scouting.count(result.rows.length, result.total)}
        actions={(
          <div className="flex items-center gap-2">
            <Button variant="outline" size="sm"
              className={cn('h-8', onlyShortlist && 'border-primary/50 bg-info-soft text-info-text hover:bg-info-soft/80 hover:text-info-text')}
              aria-pressed={onlyShortlist} onClick={() => setOnlyShortlist((v) => !v)}>
              <StarIcon className={cn(onlyShortlist && 'fill-current')} />{t.scouting.shortlist(shortlist.keys.size)}
            </Button>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="outline" size="sm" className="h-8"><Columns3Icon />{t.squad.columns}</Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="max-h-[70vh] w-64 overflow-y-auto">
                {order.filter((id) => !isSeasonStat(id)).map((id) => (
                  <DropdownMenuCheckboxItem key={id} checked={!layout.hidden.includes(id)} disabled={id === 'name'}
                    onSelect={(e) => e.preventDefault()} onCheckedChange={(on) => toggleColumn(id, on === true)}>
                    {columnDefs[id].label}
                  </DropdownMenuCheckboxItem>
                ))}
                <DropdownMenuSeparator />
                <DropdownMenuLabel>{t.scouting.statColumns}</DropdownMenuLabel>
                {order.filter(isSeasonStat).map((id) => (
                  <DropdownMenuCheckboxItem key={id} checked={!layout.hidden.includes(id)}
                    onSelect={(e) => e.preventDefault()} onCheckedChange={(on) => toggleColumn(id, on === true)}>
                    {t.scouting.stat[id].long}
                  </DropdownMenuCheckboxItem>
                ))}
                <DropdownMenuSeparator />
                <DropdownMenuItem onSelect={() => { setLayout({ order: [...SCOUT_COLUMNS], hidden: [...HIDDEN_COLUMNS] }); colWidths.reset() }}>{t.columns.reset}</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        )}>
        <PlayerSearchInput db={db} today={today} value={search} onChange={setSearch} onPick={setSelected} />
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="outline" size="sm" className="h-8 w-40 justify-between font-normal sm:w-44">
              <span className="truncate">{positions.length ? positions.map((p) => t.positions[p]).join(', ') : t.squad.allPositions}</span>
              <ChevronsUpDownIcon className="size-3.5 opacity-50" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="w-48">
            <DropdownMenuCheckboxItem checked={!positions.length} onSelect={(e) => e.preventDefault()}
              onCheckedChange={() => setPositions([])}>{t.squad.allPositions}</DropdownMenuCheckboxItem>
            <DropdownMenuSeparator />
            {POSITIONS.map((p) => (
              <DropdownMenuCheckboxItem key={p} checked={positions.includes(p)} onSelect={(e) => e.preventDefault()}
                onCheckedChange={(on) => togglePosition(p, on === true)}>{t.positions[p]}</DropdownMenuCheckboxItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
        <RoleSelect roles={positionRoles} value={role} onChange={setRole} />
        <FilterToggleButton open={filtersOpen} onToggle={toggleFilters} activeCount={activeFilterCount}
          label={activeFilterCount > 0 ? t.common.filtersCount(activeFilterCount) : t.common.filters}
          title={filtersOpen ? t.common.hideFilters : t.common.showFilters} />
      </PageHeader>

      <FilterBar open={filtersOpen}
        onReset={activeFilterCount > 0 ? resetSecondaryFilters : undefined}
        resetLabel={t.squad.resetFilters}
        meta={(
          <span className="text-[11px] text-muted-foreground">
            {!hasValues && <span className="mr-2 text-amber-300">{t.scouting.noValues}</span>}
            {t.scouting.updated(db.refreshedAt.toLocaleString(lang, { dateStyle: 'short', timeStyle: 'short' }), db.gameDate && dateLabel(db.gameDate))}
          </span>
        )}>
        <Input className="h-8 w-20" type="number" min={14} max={45} placeholder={t.scouting.minAge} value={minAge} onChange={(e) => setMinAge(e.target.value)} />
        <Input className="h-8 w-20" type="number" min={14} max={45} placeholder={t.scouting.maxAge} value={maxAge} onChange={(e) => setMaxAge(e.target.value)} />
        <RangeInputs label={t.scouting.wageRange} title={t.scouting.wageRangeTitle} min={minWage} max={maxWage} onMin={setMinWage} onMax={setMaxWage} />
        <RangeInputs label={t.scouting.valueRange} title={t.scouting.valueRangeTitle} min={minValue} max={maxValue} onMin={setMinValue} onMax={setMaxValue} />
        <div className="flex items-center gap-1" title={t.player.caTitle}>
          <AbilityMinSelect label={t.squad.col.ca} title={t.player.caTitle} value={minCa} onChange={setMinCa} />
          <Input className="h-8 w-16" inputMode="numeric" placeholder={`${t.squad.col.ca} ${t.scouting.max}`} value={maxCa} onChange={(e) => setMaxCa(e.target.value)} />
        </div>
        <div className="flex items-center gap-1" title={t.player.paTitle}>
          <AbilityMinSelect label={t.squad.col.pa} title={t.player.paTitle} value={minPa} onChange={setMinPa} />
          <Input className="h-8 w-16" inputMode="numeric" placeholder={`${t.squad.col.pa} ${t.scouting.max}`} value={maxPa} onChange={(e) => setMaxPa(e.target.value)} />
        </div>
        <NationalityPicker value={nationality} onChange={setNationality} className="h-8 w-44" />
        <Input className="h-8 w-36" placeholder={t.scouting.club} value={club} onChange={(e) => setClub(e.target.value)} />
        <NationalityPicker value={clubNation} onChange={setClubNation} placeholder={t.scouting.clubNation} className="h-8 w-44" />
        <Input className="h-8 w-24" type="number" min={0} step={90} placeholder={t.scouting.minMinutes} title={t.scouting.minMinutesTitle}
          value={minMinutes} onChange={(e) => setMinMinutes(e.target.value)} />
        <label className="flex items-center gap-2 text-xs text-muted-foreground">
          <Switch checked={hideLoaned} onCheckedChange={setHideLoaned} />{t.scouting.hideLoaned}
        </label>
      </FilterBar>

      <div className="relative flex min-h-0 flex-1 flex-col xl:flex-row">
        <div className="min-h-0 w-full min-w-0 flex-1 overflow-auto bg-background">
          <ColumnDnd onMove={(from, to) => setLayout((l) => ({ ...l, order: moveColumn(l.order, from, to) }))}
            labelOf={(id) => columnDefs[id as ScoutColumn].label}>
            <table {...fixedTable} className={cn('min-w-full w-full border-separate border-spacing-0 text-[13px]', fixedTable.className)}>
              <thead className="sticky top-0 z-10 bg-surface-sunken text-left text-[10.5px] font-semibold tracking-wider text-subtlest uppercase">
                <tr>
                  {visible.map((id) => {
                    const def = columnDefs[id]
                    const key = sortOf(id)
                    const isPos = id === 'positions'
                    const active = isPos ? positionsSort !== null : positionsSort === null && key !== null && key === sort
                    const down = isPos ? positionsSort === 'desc' : key !== null && (desc ?? defaultDescending(key))
                    return (
                      <ReorderableTh key={id} columnId={id} colWidths={colWidths} onClick={isPos ? sortByPositions : key ? () => sortBy(key) : undefined}
                        onHide={id !== 'name' && visible.length > 1 ? () => toggleColumn(id, false) : undefined}
                        hiddenColumns={hiddenColumns}
                        onShow={(h) => toggleColumn(h, true)}
                        title={[def.title, t.columns.hint].filter(Boolean).join(' — ')}
                        className={cn(
                          'h-9 border-b border-border px-2.5 py-2 whitespace-nowrap',
                          def.right ? 'text-right' : 'text-left',
                          (key || isPos) && 'cursor-pointer transition-colors hover:text-foreground',
                          active && 'text-info-text',
                          id === 'name' && 'sticky left-0 z-20 border-r border-border/70 bg-surface-sunken',
                        )}>
                        <span className={cn('inline-flex items-center gap-1', def.right && 'flex-row-reverse')}>
                          {def.label}
                          {active && down && <ArrowDownIcon className="size-3 text-primary" />}
                          {active && !down && <ArrowUpIcon className="size-3 text-primary" />}
                        </span>
                      </ReorderableTh>
                    )
                  })}
                </tr>
              </thead>
              <tbody>
                {displayRows.map((row) => {
                  const isSel = selected?.index === row.player.index
                  return (
                    <tr key={row.player.index} onClick={() => setSelected(row.player)}
                      tabIndex={0}
                      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setSelected(row.player) } }}
                      className={cn(
                        'group cursor-pointer transition-colors hover:bg-secondary/65',
                        isSel && 'bg-info-soft/60 shadow-[inset_3px_0_0_var(--color-primary)]',
                      )}>
                      {visible.map((id) => (
                        <td key={id} className={cn(
                          'h-11 border-b border-border/70 px-2.5 py-2 text-foreground/85',
                          colWidths.widthOf(id) && 'overflow-hidden text-ellipsis',
                          columnDefs[id].right && 'text-right',
                          columnDefs[id].cellClass,
                          id === 'name' && cn(
                            'sticky left-0 z-[1] border-r border-border/70 transition-colors',
                            isSel ? 'bg-info-soft shadow-[inset_3px_0_0_var(--color-primary)]' : 'bg-background group-hover:bg-surface-raised',
                          ),
                        )}>{columnDefs[id].cell(row)}</td>
                      ))}
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </ColumnDnd>
          {onlyShortlist && (
            <p className="px-5 py-3 text-xs text-muted-foreground">
              {shortlist.keys.size === 0 ? t.scouting.shortlistEmpty : missing > 0 ? t.scouting.shortlistMissing(missing) : null}
            </p>
          )}
          {result.total > result.rows.length && (
            <p className="px-5 py-3 text-xs text-muted-foreground">{t.scouting.more(result.total - result.rows.length)}</p>
          )}
        </div>
        <DetailPane open={!!selected} onClose={() => setSelected(null)} closeLabel={t.common.close} resizeLabel={t.common.resizePane}>
          {selected && selectedPlayer && (
            <PlayerDetail player={selectedPlayer} roles={bestRoles} owner={clubName(db, selected.owner)} onCompare={setComparing}
              extra={<>
                <ScoutStats db={db} player={selected} />
                {selectedHistory.length > 1 && (
                  <div>
                    <SectionTitle>{t.history.shortlistHistory}</SectionTitle>
                    <HistoryPanel history={selectedHistory} roles={bestRoles} compact />
                  </div>
                )}
              </>}
              actions={<ShortlistStar on={shortlist.keys.has(scoutKey(selected))} onToggle={() => shortlist.toggle(scoutKey(selected))} />} />
          )}
        </DetailPane>
      </div>
      {comparing && <CompareDialog first={comparing} source="club" onClose={() => setComparing(null)} />}
    </div>
  )
}

