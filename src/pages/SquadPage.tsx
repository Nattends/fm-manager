import {
  createColumnHelper, flexRender, getCoreRowModel, getSortedRowModel, useReactTable,
  type ColumnOrderState, type SortingState, type VisibilityState,
} from '@tanstack/react-table'
import { ArrowDownIcon, ArrowUpIcon, ChevronDownIcon, Columns3Icon, HardDriveDownloadIcon, MonitorDownIcon, PlusIcon, SearchIcon, XIcon } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel,
  DropdownMenuSeparator, DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { EmptyState, FilterBar, FilterToggleButton, PageHeader } from '@/components/layout'
import { useFilterBar } from '@/lib/windowMode'
import { PositionChip, StatusBadge } from '@/components/chips'
import { ColumnDnd, ReorderableTh } from '@/components/ReorderableColumns'
import { useColumnWidths } from '@/lib/useColumnWidths'
import { PlayerClub } from '@/components/ClubLogo'
import { Nationality } from '@/components/Nationality'
import { Ability, AbilityMinSelect, AvgRating, PlayerAvatar, RatingBadge, Stars } from '@/components/ui'
import { attrColor } from '@/components/styles'
import { ATTRIBUTE_GROUP_IDS, attributesOf, type AttributeGroup, type AttributeKey } from '@/domain/attributes'
import { moveColumn } from '@/domain/columnLayout'
import { nationalityLabel } from '@/domain/nationalities'
import { POSITIONS, type Position } from '@/domain/positions'
import { bestRole, type BestRole } from '@/domain/rating'
import { matchesSearch } from '@/domain/search'
import type { Player, PlayerStatus } from '@/domain/types'
import { loadColumnOrder, saveColumnOrder } from '@/lib/columnPrefs'
import { useSessionState } from '@/lib/useSessionState'
import { useI18n } from '@/i18n'
import { useStore } from '@/store'
import { FmImportDialog } from './FmImportDialog'
import { FmSaveImportDialog } from './FmSaveImportDialog'
import { PlayerForm } from './PlayerForm'
import { PlayerSheet } from './PlayerSheet'

interface Row {
  player: Player
  best: BestRole | undefined
}

/** Familiarité minimale pour considérer qu'un joueur « joue » à un poste (Compétent). */
const PLAYS_AT = 14
const VISIBILITY_KEY = 'squad.columns'
const ORDER_KEY = 'squad.columnOrder'
const WIDTHS_KEY = 'squad.columnWidths'
const INCLUDE_LOANED_KEY = 'squad.includeLoaned'
/** Sous-onglet affiché : joueurs présents au club, ou prêtés (hors effectif). */
export type SquadView = 'squad' | 'loaned'

function loadIncludeLoaned(): boolean {
  try { return localStorage.getItem(INCLUDE_LOANED_KEY) === '1' } catch { return false }
}
const ALL = 'all'
const STATUSES: PlayerStatus[] = ['key', 'rotation', 'prospect', 'for_sale', 'unavailable']
const BASE_COLUMNS = ['age', 'nationality', 'club', 'positions', 'status', 'ca', 'pa', 'bestRole', 'avgRating', 'minutes', 'contract', 'value', 'wage'] as const
/** Colonnes alignées à droite (nombres). */
const NUMERIC = new Set<string>(['age', 'ca', 'pa', 'avgRating', 'minutes', 'value', 'wage', ...ATTRIBUTE_GROUP_IDS.flatMap((g) => attributesOf(g))])

const col = createColumnHelper<Row>()

/** Ordre par défaut des colonnes : nom, colonnes générales, puis les attributs par groupe. */
const DEFAULT_ORDER: string[] = ['name', ...BASE_COLUMNS, ...ATTRIBUTE_GROUP_IDS.flatMap((g) => attributesOf(g))]
const STATUS_ORDER = new Map<PlayerStatus, number>(STATUSES.map((s, i) => [s, i]))

/** Index du poste principal dans `POSITIONS` (familiarité la plus élevée), undefined si aucun poste renseigné. */
function primaryPositionIndex(p: Player): number | undefined {
  let best: number | undefined
  let bestFam = 0
  for (let i = 0; i < POSITIONS.length; i++) {
    const fam = p.positions[POSITIONS[i]] ?? 0
    if (fam >= PLAYS_AT && fam > bestFam) {
      bestFam = fam
      best = i
    }
  }
  if (best !== undefined) return best
  for (let i = 0; i < POSITIONS.length; i++) {
    const fam = p.positions[POSITIONS[i]] ?? 0
    if (fam > bestFam) {
      bestFam = fam
      best = i
    }
  }
  return best
}

/** Comparateur numérique strict pour les colonnes dont les valeurs absentes sont `undefined` (placées en dernier via `sortUndefined: 'last'`). */
const numVal = (v: unknown): number => (typeof v === 'number' ? v : 0)

function defaultVisibility(): VisibilityState {
  const hidden: VisibilityState = { wage: false, nationality: false }
  for (const g of ATTRIBUTE_GROUP_IDS) for (const a of attributesOf(g)) hidden[a] = false
  return hidden
}

function loadVisibility(): VisibilityState {
  try {
    const raw = localStorage.getItem(VISIBILITY_KEY)
    if (raw) return JSON.parse(raw)
  } catch { /* stockage indisponible */ }
  return defaultVisibility()
}

export function SquadPage({ view }: { view: SquadView }) {
  const { players, roles, activeClub } = useStore()
  const { t, lang, roleName, money, date } = useI18n()
  const [search, setSearch] = useSessionState(`squad.${view}.${activeClub.id}.search`, '')
  const [position, setPosition] = useSessionState<Position | typeof ALL>(`squad.${view}.${activeClub.id}.position`, ALL)
  const [status, setStatus] = useSessionState<PlayerStatus | typeof ALL>(`squad.${view}.${activeClub.id}.status`, ALL)
  const [ageMax, setAgeMax] = useSessionState(`squad.${view}.${activeClub.id}.ageMax`, '')
  const [minCa, setMinCa] = useSessionState(`squad.${view}.${activeClub.id}.minCa`, '')
  const [minPa, setMinPa] = useSessionState(`squad.${view}.${activeClub.id}.minPa`, '')
  const [sorting, setSorting] = useSessionState<SortingState>(`squad.${view}.${activeClub.id}.sorting`, [{ id: 'name', desc: false }])
  const [visibility, setVisibility] = useState<VisibilityState>(loadVisibility)
  const [columnOrder, setColumnOrder] = useState<ColumnOrderState>(() => loadColumnOrder(ORDER_KEY, DEFAULT_ORDER))
  const colWidths = useColumnWidths(WIDTHS_KEY)
  const [creating, setCreating] = useState(false)
  const [importing, setImporting] = useState(false)
  const [importingSave, setImportingSave] = useState(false)
  const [openId, setOpenId] = useState<number | null>(null)
  const [filtersOpen, toggleFilters] = useFilterBar()
  /** Équipe première : ajoute aussi les joueurs prêtés (ancienne vue « Tous »). */
  const [includeLoaned, setIncludeLoaned] = useState(loadIncludeLoaned)
  const changeIncludeLoaned = (on: boolean) => {
    setIncludeLoaned(on)
    try { localStorage.setItem(INCLUDE_LOANED_KEY, on ? '1' : '0') } catch { /* ignoré */ }
  }
  const loanedCount = players.filter((p) => p.onLoan).length
  const squadCount = players.length - loanedCount

  useEffect(() => {
    try { localStorage.setItem(VISIBILITY_KEY, JSON.stringify(visibility)) } catch { /* ignoré */ }
  }, [visibility])
  useEffect(() => saveColumnOrder(ORDER_KEY, columnOrder), [columnOrder])

  const activeFilterCount = (position !== ALL ? 1 : 0) + (status !== ALL ? 1 : 0) + (ageMax !== '' ? 1 : 0) + (minCa !== '' ? 1 : 0) + (minPa !== '' ? 1 : 0)
  const filtered = search !== '' || activeFilterCount > 0
  const resetFilters = () => {
    setSearch('')
    setPosition(ALL)
    setStatus(ALL)
    setAgeMax('')
    setMinCa('')
    setMinPa('')
  }

  const rows = useMemo<Row[]>(() => {
    const max = Number(ageMax)
    const caMin = minCa ? Number(minCa) : null
    const paMin = minPa ? Number(minPa) : null
    return players
      .filter((p) => (view === 'loaned' ? p.onLoan : includeLoaned || !p.onLoan))
      .filter((p) => matchesSearch(search, p.name, nationalityLabel(p.nationality, lang), p.club))
      .filter((p) => position === ALL || (p.positions[position] ?? 0) >= PLAYS_AT)
      .filter((p) => status === ALL || p.status === status)
      .filter((p) => !ageMax || p.age <= max)
      .filter((p) => caMin === null || (p.ca != null && p.ca >= caMin))
      .filter((p) => paMin === null || (p.pa != null && p.pa >= paMin))
      .map((player) => ({ player, best: bestRole(player, roles) }))
  }, [players, roles, view, includeLoaned, lang, search, position, status, ageMax, minCa, minPa])

  const columns = useMemo(() => [
    col.accessor((r) => r.player.name, {
      id: 'name', header: t.squad.col.name,
      cell: (c) => {
        const p = c.row.original.player
        const loanOwner = !p.onLoan && p.contractOwner ? p.contractOwner : null
        return (
          <span className="flex min-w-0 items-center gap-2.5">
            <PlayerAvatar player={p} size={30} />
            <span className="min-w-0">
              <span title={loanOwner ? t.player.loanedFrom(loanOwner) : undefined}
                className={cn('block truncate font-medium', loanOwner ? 'text-info-text' : 'text-foreground')}>
                {p.name}
              </span>
              <Nationality value={p.nationality} className="flex text-[11px] text-muted-foreground" />
            </span>
          </span>
        )
      },
      sortingFn: (a, b) => a.original.player.name.localeCompare(b.original.player.name, t.locale),
    }),
    col.accessor((r) => r.player.age, { id: 'age', header: t.squad.col.age, sortingFn: 'basic' }),
    col.accessor((r) => nationalityLabel(r.player.nationality, lang) || undefined, {
      id: 'nationality', header: t.squad.col.nationality, sortUndefined: 'last',
      cell: (c) => <Nationality value={c.row.original.player.nationality} />,
      sortingFn: (a, b) => String(a.getValue('nationality') ?? '').localeCompare(String(b.getValue('nationality') ?? ''), t.locale),
    }),
    col.accessor((r) => (r.player.onLoan && r.player.club ? r.player.club : undefined), {
      id: 'club', header: t.squad.col.club, sortUndefined: 'last',
      cell: (c) => <PlayerClub player={c.row.original.player} className="max-w-56 text-muted-foreground" />,
      sortingFn: (a, b) => String(a.getValue('club') ?? '').localeCompare(String(b.getValue('club') ?? ''), t.locale),
    }),
    col.accessor((r) => primaryPositionIndex(r.player), {
      id: 'positions', header: t.squad.col.positions, sortUndefined: 'last',
      cell: (c) => (
        <span className="flex flex-wrap gap-1">
          {POSITIONS.filter((p) => (c.row.original.player.positions[p] ?? 0) >= PLAYS_AT).map((p) => (
            <PositionChip key={p} position={p} familiarity={c.row.original.player.positions[p]} />
          ))}
        </span>
      ),
      sortingFn: (a, b) => numVal(a.getValue('positions')) - numVal(b.getValue('positions')),
    }),
    col.accessor((r) => r.player.status, {
      id: 'status', header: t.squad.col.status,
      cell: (c) => <StatusBadge status={c.getValue()} />,
      sortingFn: (a, b) => (STATUS_ORDER.get(a.original.player.status) ?? 99) - (STATUS_ORDER.get(b.original.player.status) ?? 99),
    }),
    // CA / PA lus dans la sauvegarde ; à défaut les étoiles (saisie manuelle, import par captures) ; inconnu toujours en dernier
    col.accessor((r) => r.player.ca ?? (r.player.caStars > 0 ? r.player.caStars * 40 - 1000 : undefined), {
      id: 'ca', header: t.squad.col.ca, sortDescFirst: true, sortUndefined: 'last', sortingFn: 'basic',
      cell: (c) => {
        const p = c.row.original.player
        return p.ca != null ? <Ability value={p.ca} kind="ca" className="text-xs" /> : <Stars value={p.caStars} className="text-xs" />
      },
    }),
    col.accessor((r) => r.player.pa ?? (r.player.paStars > 0 ? r.player.paStars * 40 - 1000 : undefined), {
      id: 'pa', header: t.squad.col.pa, sortDescFirst: true, sortUndefined: 'last', sortingFn: 'basic',
      cell: (c) => {
        const p = c.row.original.player
        return p.pa != null ? <Ability value={p.pa} kind="pa" className="text-xs" /> : <Stars value={p.paStars} className="text-xs" />
      },
    }),
    col.accessor((r) => (r.best?.rating.rated ? r.best.rating.score : undefined), {
      id: 'bestRole', header: t.squad.col.bestRole, sortDescFirst: true, sortUndefined: 'last', sortingFn: 'basic',
      cell: (c) => {
        const best = c.row.original.best
        return best ? (
          <span className="flex min-w-0 items-center gap-2">
            <RatingBadge rating={best.rating} />
            {best.rating.rated && <span className="truncate text-muted-foreground">{roleName(best.role)}</span>}
          </span>
        ) : <span className="text-muted-foreground">{t.common.none}</span>
      },
    }),
    col.accessor((r) => r.player.avgRating ?? undefined, {
      id: 'avgRating', header: t.squad.col.avgRating, sortDescFirst: true, sortUndefined: 'last', sortingFn: 'basic',
      cell: (c) => <AvgRating value={c.row.original.player.avgRating} matches={c.row.original.player.ratedMatches} />,
    }),
    col.accessor((r) => r.player.minutes ?? undefined, {
      id: 'minutes', header: t.squad.col.minutes, sortDescFirst: true, sortUndefined: 'last', sortingFn: 'basic',
      cell: (c) => {
        const v = c.row.original.player.minutes
        return <span className="tabular-nums">{v ? v.toLocaleString(lang) : '–'}</span>
      },
    }),
    col.accessor((r) => r.player.contractEnd || undefined, {
      id: 'contract', header: t.squad.col.contract, sortUndefined: 'last', sortingFn: 'basic',
      cell: (c) => date(c.getValue() ?? null),
    }),
    col.accessor((r) => r.player.value ?? undefined, {
      id: 'value', header: t.squad.col.value, sortUndefined: 'last', sortingFn: 'basic',
      cell: (c) => money(c.row.original.player.value),
    }),
    col.accessor((r) => r.player.wage ?? undefined, {
      id: 'wage', header: t.squad.col.wage, sortUndefined: 'last', sortingFn: 'basic',
      cell: (c) => money(c.row.original.player.wage),
    }),
    ...ATTRIBUTE_GROUP_IDS.flatMap((g) =>
      attributesOf(g).map((a: AttributeKey) =>
        col.accessor((r) => r.player.attributes[a] ?? undefined, {
          id: a,
          header: t.attributes[a],
          sortDescFirst: true,
          sortUndefined: 'last',
          sortingFn: 'basic',
          cell: (c) => {
            const v = c.row.original.player.attributes[a]
            return <span className={cn('font-semibold tabular-nums', attrColor(v))}>{v ?? '–'}</span>
          },
        }),
      ),
    ),
  ], [t, lang, roleName, money, date])

  // oxlint-disable-next-line react/incompatible-library -- TanStack Table v8, mémoïsation gérée par la table
  const table = useReactTable({
    data: rows,
    columns,
    state: { sorting, columnVisibility: visibility, columnOrder },
    enableSortingRemoval: false,
    onSortingChange: setSorting,
    onColumnVisibilityChange: setVisibility,
    onColumnOrderChange: setColumnOrder,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
  })

  const fixedTable = colWidths.tableProps(table.getVisibleLeafColumns().map((c) => c.id))
  const resetColumns = () => {
    setVisibility(defaultVisibility())
    setColumnOrder([...DEFAULT_ORDER])
    colWidths.reset()
  }
  const setGroup = (g: AttributeGroup, visible: boolean) =>
    table.setColumnVisibility((v) => ({ ...v, ...Object.fromEntries(attributesOf(g).map((a) => [a, visible])) }))
  // colonnes masquées proposées à la réaffichage dans le menu clic droit des en-têtes
  // (sous-menus par groupe d'attributs, comme le menu « Columns »)
  const hiddenColumns = table.getAllLeafColumns()
    .filter((c) => !c.getIsVisible())
    .map((c) => {
      const g = ATTRIBUTE_GROUP_IDS.find((gr) => attributesOf(gr).includes(c.id as AttributeKey))
      return { id: c.id, label: String(c.columnDef.header ?? c.id), group: g ? t.attributeGroups[g] : undefined }
    })

  return (
    <div className="flex h-full flex-col">
      <PageHeader title={view === 'loaned' ? t.nav.sub.loaned : t.nav.sub.first}
        count={t.squad.count(view === 'loaned' ? loanedCount : squadCount)}
        actions={(
          <div className="flex items-center gap-2">
            {/* Sur écran large (≥ xl) : les deux boutons d'import restent directs ; sous xl : menu Import regroupé. */}
            <Button variant="outline" className="max-xl:hidden" onClick={() => setImportingSave(true)}><HardDriveDownloadIcon />{t.fmSave.button}</Button>
            <Button variant="outline" className="max-xl:hidden" onClick={() => setImporting(true)}><MonitorDownIcon />{t.fmImport.button}</Button>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="outline" size="sm" className="h-8 xl:hidden"><HardDriveDownloadIcon />{t.common.import}<ChevronDownIcon className="size-3.5 opacity-70" /></Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem onSelect={() => setImportingSave(true)}><HardDriveDownloadIcon />{t.fmSave.button}</DropdownMenuItem>
                <DropdownMenuItem onSelect={() => setImporting(true)}><MonitorDownIcon />{t.fmImport.button}</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
            <Button size="sm" className="h-8 xl:h-9" onClick={() => setCreating(true)}><PlusIcon />{t.squad.addPlayer}</Button>
          </div>
        )}>
        <div className="relative">
          <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input className="h-8 w-44 pl-8 sm:w-56" placeholder={t.squad.search} value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        <FilterToggleButton open={filtersOpen} onToggle={toggleFilters} activeCount={activeFilterCount}
          label={activeFilterCount > 0 ? t.common.filtersCount(activeFilterCount) : t.common.filters}
          title={filtersOpen ? t.common.hideFilters : t.common.showFilters} />
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="outline" size="sm" className="h-8"><Columns3Icon />{t.squad.columns}</Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="w-56">
            <DropdownMenuLabel>{t.squad.general}</DropdownMenuLabel>
            {BASE_COLUMNS.map((id) => {
              const c = table.getColumn(id)
              return c && (
                <DropdownMenuCheckboxItem key={id} checked={c.getIsVisible()} onSelect={(e) => e.preventDefault()}
                  onCheckedChange={(v) => c.toggleVisibility(!!v)}>
                  {t.squad.col[id]}
                </DropdownMenuCheckboxItem>
              )
            })}
            <DropdownMenuSeparator />
            {ATTRIBUTE_GROUP_IDS.map((g) => (
              <DropdownMenuSub key={g}>
                <DropdownMenuSubTrigger>{t.attributeGroups[g]}</DropdownMenuSubTrigger>
                <DropdownMenuSubContent className="max-h-96 w-56 overflow-y-auto">
                  <DropdownMenuItem onSelect={(e) => { e.preventDefault(); setGroup(g, true) }}>{t.squad.showAll}</DropdownMenuItem>
                  <DropdownMenuItem onSelect={(e) => { e.preventDefault(); setGroup(g, false) }}>{t.squad.hideAll}</DropdownMenuItem>
                  <DropdownMenuSeparator />
                  {attributesOf(g).map((a) => {
                    const c = table.getColumn(a)
                    return c && (
                      <DropdownMenuCheckboxItem key={a} checked={c.getIsVisible()} onSelect={(e) => e.preventDefault()}
                        onCheckedChange={(v) => c.toggleVisibility(!!v)}>
                        {t.attributes[a]}
                      </DropdownMenuCheckboxItem>
                    )
                  })}
                </DropdownMenuSubContent>
              </DropdownMenuSub>
            ))}
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={resetColumns}>{t.columns.reset}</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </PageHeader>

      <FilterBar open={filtersOpen} onReset={filtered ? resetFilters : undefined} resetLabel={t.squad.resetFilters}>
        <Select value={position} onValueChange={(v) => setPosition(v as Position | typeof ALL)}>
          <SelectTrigger size="sm" className="w-36"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>{t.squad.allPositions}</SelectItem>
            {POSITIONS.map((p) => <SelectItem key={p} value={p}>{t.positions[p]}</SelectItem>)}
          </SelectContent>
        </Select>
        <Select value={status} onValueChange={(v) => setStatus(v as PlayerStatus | typeof ALL)}>
          <SelectTrigger size="sm" className="w-36"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>{t.squad.allStatuses}</SelectItem>
            {STATUSES.map((k) => <SelectItem key={k} value={k}>{t.status[k]}</SelectItem>)}
          </SelectContent>
        </Select>
        <Input className="h-8 w-24" type="number" min={14} max={45} placeholder={t.squad.maxAge} value={ageMax}
          onChange={(e) => setAgeMax(e.target.value)} />
        <AbilityMinSelect label={t.squad.col.ca} title={t.player.caTitle} value={minCa} onChange={setMinCa} />
        <AbilityMinSelect label={t.squad.col.pa} title={t.player.paTitle} value={minPa} onChange={setMinPa} />
        {view === 'squad' && loanedCount > 0 && (
          <label className="flex items-center gap-2 text-xs text-muted-foreground">
            <Switch checked={includeLoaned} onCheckedChange={changeIncludeLoaned} />{t.squad.includeLoaned(loanedCount)}
          </label>
        )}
      </FilterBar>

      <div className="min-h-0 w-full min-w-0 flex-1 overflow-auto bg-background">
        {players.length === 0 ? (
          <EmptyState message={t.squad.empty}
            action={<Button onClick={() => setCreating(true)}><PlusIcon />{t.squad.addFirst}</Button>} />
        ) : rows.length === 0 && !filtered ? (
          <EmptyState message={view === 'loaned' ? t.squad.loanedEmpty : t.squad.empty} />
        ) : rows.length === 0 ? (
          <EmptyState message={t.squad.noMatch}
            action={<Button variant="outline" onClick={resetFilters}><XIcon />{t.squad.resetFilters}</Button>} />
        ) : (
          <ColumnDnd onMove={(from, to) => setColumnOrder((o) => moveColumn(o, from, to))}
            labelOf={(id) => String(table.getColumn(id)?.columnDef.header ?? id)}>
          <table {...fixedTable} className={cn('min-w-full w-full border-separate border-spacing-0 text-[13px]', fixedTable.className)}>
            <thead className="sticky top-0 z-10 bg-surface-sunken">
              {table.getHeaderGroups().map((hg) => (
                <tr key={hg.id}>
                  {hg.headers.map((h) => {
                    const sorted = h.column.getIsSorted()
                    return (
                      <ReorderableTh key={h.id} columnId={h.column.id} colWidths={colWidths} onClick={h.column.getToggleSortingHandler()} title={t.columns.hint}
                        onHide={table.getVisibleLeafColumns().length > 1 ? () => h.column.toggleVisibility(false) : undefined}
                        hiddenColumns={hiddenColumns}
                        onShow={(id) => table.getColumn(id)?.toggleVisibility(true)}
                        className={cn(
                          'h-9 border-b border-border px-3 text-[10.5px] font-semibold tracking-wider whitespace-nowrap text-subtlest uppercase',
                          NUMERIC.has(h.column.id) ? 'text-right' : 'text-left',
                          h.column.getCanSort() && 'cursor-pointer transition-colors hover:text-foreground',
                          sorted && 'text-info-text',
                          h.column.id === 'name' && 'sticky left-0 z-20 border-r border-border/70 bg-surface-sunken',
                        )}>
                        <span className={cn('inline-flex items-center gap-1', NUMERIC.has(h.column.id) && 'flex-row-reverse')}>
                          {flexRender(h.column.columnDef.header, h.getContext())}
                          {sorted === 'asc' && <ArrowUpIcon className="size-3 text-primary" />}
                          {sorted === 'desc' && <ArrowDownIcon className="size-3 text-primary" />}
                        </span>
                      </ReorderableTh>
                    )
                  })}
                </tr>
              ))}
            </thead>
            <tbody>
              {table.getRowModel().rows.map((row) => {
                const isSel = openId === row.original.player.id
                return (
                  <tr key={row.id} onClick={() => setOpenId(row.original.player.id)}
                    tabIndex={0}
                    onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setOpenId(row.original.player.id) } }}
                    className={cn(
                      'group cursor-pointer transition-colors hover:bg-secondary/65',
                      isSel && 'bg-info-soft/60 shadow-[inset_3px_0_0_var(--color-primary)]',
                    )}>
                    {row.getVisibleCells().map((cell) => (
                      <td key={cell.id}
                        className={cn(
                          'h-12 border-b border-border/70 px-3 py-2 whitespace-nowrap text-foreground/85',
                          colWidths.widthOf(cell.column.id) && 'overflow-hidden text-ellipsis',
                          NUMERIC.has(cell.column.id) && 'text-right tabular-nums',
                          cell.column.id === 'name' && cn(
                            'sticky left-0 z-[1] border-r border-border/70 transition-colors',
                            isSel ? 'bg-info-soft shadow-[inset_3px_0_0_var(--color-primary)]' : 'bg-background group-hover:bg-surface-raised',
                          ),
                        )}>
                        {flexRender(cell.column.columnDef.cell, cell.getContext())}
                      </td>
                    ))}
                  </tr>
                )
              })}
            </tbody>
          </table>
          </ColumnDnd>
        )}
      </div>

      {creating && <PlayerForm onClose={() => setCreating(false)} />}
      {importing && <FmImportDialog onClose={() => setImporting(false)} />}
      {importingSave && <FmSaveImportDialog onClose={() => setImportingSave(false)} />}
      {openId !== null && <PlayerSheet playerId={openId} onClose={() => setOpenId(null)} />}
    </div>
  )
}

