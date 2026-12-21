import { ArrowDownIcon, ArrowUpIcon, HourglassIcon, TrendingDownIcon } from 'lucide-react'
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { cn } from '@/lib/utils'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { LoanBadge, PositionChip } from '@/components/chips'
import { EmptyState, PageHeader, SectionTitle } from '@/components/layout'
import { Flag } from '@/components/Nationality'
import { ReorderableTh } from '@/components/ReorderableColumns'
import { RISK_STYLES, scoreColor } from '@/components/styles'
import { peekScouting } from '@/data/fmSave'
import { todayGameDate } from '@/domain/fmSave'
import { historyDates } from '@/domain/history'
import { contractTable, DEFAULT_PLAN, gameDateOf, seasonsFrom, squadPlan, type PlanOptions, type PlanSlot, type Risk } from '@/domain/planning'
import { bestRole } from '@/domain/rating'
import { compareNullable, toggleSort, type SortState } from '@/domain/tableSort'
import { useColumnWidths } from '@/lib/useColumnWidths'
import { useHiddenColumns } from '@/lib/useHiddenColumns'
import { useSessionState } from '@/lib/useSessionState'
import { useI18n } from '@/i18n'
import { useStore } from '@/store'
import { PlayerSheet } from './PlayerSheet'

const OPTIONS_KEY = 'planning.options'
const MATRIX_WIDTHS_KEY = 'planning.matrix.columnWidths'
const CONTRACT_WIDTHS_KEY = 'planning.contracts.columnWidths'
const MATRIX_HIDDEN_KEY = 'planning.matrix.hiddenColumns'
const CONTRACT_HIDDEN_KEY = 'planning.contracts.hiddenColumns'

type MatrixSortKey = 'position' | `season:${number}`
type ContractSortKey = 'name' | 'age' | 'contractEnd' | 'lastSeason' | 'starts' | 'bestRating' | 'minutes'

const CONTRACT_COLUMNS: readonly ContractSortKey[] = ['name', 'age', 'contractEnd', 'lastSeason', 'starts', 'bestRating', 'minutes']

const RISK_ORDER: Record<Risk, number> = { gap: 0, thin: 1, ok: 2 }
const CONTRACT_DESC_BY_DEFAULT: ReadonlySet<ContractSortKey> = new Set(['age', 'starts', 'bestRating', 'minutes'])

function matrixDefaultDesc(): boolean {
  return false
}

function contractDefaultDesc(key: ContractSortKey): boolean {
  return CONTRACT_DESC_BY_DEFAULT.has(key)
}

/** Compare deux postes selon la gravité de couverture d'une saison (gap < thin < ok, puis nb solides, puis total). */
function compareSeasonCell(a: PlanSlot['seasons'][number] | undefined, b: PlanSlot['seasons'][number] | undefined, desc: boolean): number {
  if (!a && !b) return 0
  if (!a) return 1
  if (!b) return -1
  const aSolid = a.players.filter((c) => !c.old && !c.lastYear).length
  const bSolid = b.players.filter((c) => !c.old && !c.lastYear).length
  const cmp = (RISK_ORDER[a.risk] - RISK_ORDER[b.risk])
    || (aSolid - bSolid)
    || (a.players.length - b.players.length)
  if (cmp === 0) return 0
  return desc ? -cmp : cmp
}

function loadOptions(): PlanOptions {
  try {
    const raw = JSON.parse(localStorage.getItem(OPTIONS_KEY) ?? 'null') as Partial<PlanOptions> | null
    if (raw && typeof raw === 'object') {
      const n = (v: unknown, lo: number, hi: number, d: number) => (typeof v === 'number' && v >= lo && v <= hi ? v : d)
      return {
        seasons: n(raw.seasons, 1, 5, DEFAULT_PLAN.seasons),
        declineAge: n(raw.declineAge, 25, 40, DEFAULT_PLAN.declineAge),
        coverMargin: n(raw.coverMargin, 0, 30, DEFAULT_PLAN.coverMargin),
      }
    }
  } catch { /* stockage indisponible */ }
  return DEFAULT_PLAN
}

/** Planification : couverture de chaque poste d'une tactique au fil des saisons (contrats, âge), et contrats de l'effectif. */
export function PlanningPage() {
  const { t, lang, roleName, date } = useI18n()
  const { players, roles, tactics, history, activeClub } = useStore()
  const saveId = activeClub.saveId ?? null
  const [tacticId, setTacticId] = useSessionState<number | null>(`planning.${activeClub.id}.tacticId`, tactics[0]?.id ?? null)
  const [opts, setOpts] = useState(loadOptions)
  const [openId, setOpenId] = useState<number | null>(null)
  const [matrixSort, setMatrixSort] = useSessionState<SortState<MatrixSortKey>>(`planning.${activeClub.id}.matrixSort`, { key: 'position', desc: false })
  const [contractSort, setContractSort] = useSessionState<SortState<ContractSortKey>>(`planning.${activeClub.id}.contractSort`, { key: 'contractEnd', desc: false })
  const matrixColWidths = useColumnWidths(MATRIX_WIDTHS_KEY)
  const contractColWidths = useColumnWidths(CONTRACT_WIDTHS_KEY)
  useEffect(() => {
    try { localStorage.setItem(OPTIONS_KEY, JSON.stringify(opts)) } catch { /* ignoré */ }
  }, [opts])
  const tactic = tactics.find((x) => x.id === tacticId) ?? tactics[0] ?? null
  // date du jeu : dernière lecture de la sauvegarde (historique), sinon base de scouting, sinon aujourd'hui
  const today = useMemo(() => {
    const last = historyDates(history).at(-1)
    return last ? gameDateOf(last) : peekScouting(saveId)?.gameDate ?? todayGameDate()
  }, [history, saveId])
  const seasons = useMemo(() => seasonsFrom(today, opts.seasons), [today, opts.seasons])
  const matrixColumns = ['position', ...seasons.map((s) => `season:${s.index}`)]
  const matrixFixedTable = matrixColWidths.tableProps(matrixColumns)
  const contractFixedTable = contractColWidths.tableProps(CONTRACT_COLUMNS)
  const matrixHidden = useHiddenColumns(MATRIX_HIDDEN_KEY, matrixColumns)
  const contractHidden = useHiddenColumns(CONTRACT_HIDDEN_KEY, CONTRACT_COLUMNS)
  const plan = useMemo(() => (tactic ? squadPlan(tactic.slots, players, roles, today, opts) : []), [tactic, players, roles, today, opts])
  const bestRoles = useMemo(() => roles.filter((r) => r.phase !== 'oop'), [roles])
  const contracts = useMemo(() => contractTable(players, plan, today, opts.seasons), [players, plan, today, opts.seasons])
  const slotName = useMemo(() => new Map(plan.map((s) => [s.slotId, t.positions[s.position]])), [plan, t])
  const sortedPlan = useMemo(() => {
    const indexed = plan.map((slot, index) => ({ slot, index }))
    if (matrixSort.key === 'position') {
      return (matrixSort.desc ? indexed.reverse() : indexed).map((e) => e.slot)
    }
    const seasonIndex = Number(matrixSort.key.slice('season:'.length))
    if (!Number.isInteger(seasonIndex) || seasonIndex < 0 || seasonIndex >= seasons.length) {
      return plan
    }
    return indexed
      .sort((a, b) => compareSeasonCell(a.slot.seasons[seasonIndex], b.slot.seasons[seasonIndex], matrixSort.desc)
        || (a.index - b.index))
      .map((e) => e.slot)
  }, [plan, seasons.length, matrixSort])
  const sortedContracts = useMemo(() => {
    const rows = contracts.map((row) => ({ row, best: bestRole(row.player, bestRoles) }))
    const valueOf = (entry: (typeof rows)[number], key: ContractSortKey): number | string | null | undefined => {
      switch (key) {
        case 'name': return entry.row.player.name
        case 'age': return entry.row.player.age
        case 'contractEnd': return entry.row.player.contractEnd
        case 'lastSeason': return entry.row.leaves
        case 'starts': return entry.row.starts.length
        case 'bestRating': return entry.best?.rating.rated ? entry.best.rating.score : null
        case 'minutes': return entry.row.player.minutes ?? null
      }
    }
    return rows.sort((a, b) => {
      const primary = compareNullable(valueOf(a, contractSort.key), valueOf(b, contractSort.key), contractSort.desc, lang)
      if (primary !== 0) return primary
      if (contractSort.key === 'lastSeason') {
        const byEnd = compareNullable(a.row.player.contractEnd, b.row.player.contractEnd, false, lang)
        if (byEnd !== 0) return byEnd
      }
      return compareNullable(a.row.player.name, b.row.player.name, false, lang)
    })
  }, [contracts, bestRoles, contractSort, lang])

  const matrixLabelOf = (id: string): string => (id === 'position' ? t.planning.position : seasons[Number(id.slice('season:'.length))]?.label ?? id)
  const matrixHiddenColumns = matrixHidden.hiddenList(matrixLabelOf)
  const matrixShownCount = matrixColumns.length - matrixHidden.hidden.length
  const contractLabelOf = (id: string): string => ({
    name: t.fmImport.nameCol, age: t.squad.col.age, contractEnd: t.planning.contractEnd,
    lastSeason: t.planning.lastSeason, starts: t.planning.starts, bestRating: t.planning.bestRating, minutes: t.squad.col.minutes,
  })[id as ContractSortKey]
  const contractHiddenColumns = contractHidden.hiddenList(contractLabelOf)
  const contractShownCount = CONTRACT_COLUMNS.length - contractHidden.hidden.length
  const matrixTh = (content: ReactNode, key: MatrixSortKey) => {
    const active = matrixSort.key === key
    return (
      <ReorderableTh
        key={key}
        columnId={key}
        colWidths={matrixColWidths}
        resizeOnly
        onHide={matrixShownCount > 1 ? () => matrixHidden.toggle(key, false) : undefined}
        hiddenColumns={matrixHiddenColumns}
        onShow={(id) => matrixHidden.toggle(id, true)}
        aria-sort={active ? (matrixSort.desc ? 'descending' : 'ascending') : 'none'}
        onClick={() => setMatrixSort((cur) => toggleSort(cur, key, matrixDefaultDesc))}
        className={cn(
          'cursor-pointer rounded-sm bg-surface-sunken px-2 py-1.5 select-none hover:text-foreground',
          active && 'text-info-text',
          matrixHidden.isHidden(key) && 'hidden',
        )}
      >
        <span className="inline-flex items-center gap-1">
          {content}
          {active && (matrixSort.desc
            ? <ArrowDownIcon className="size-3 shrink-0 text-primary" />
            : <ArrowUpIcon className="size-3 shrink-0 text-primary" />)}
        </span>
      </ReorderableTh>
    )
  }

  const contractTh = (label: string, key: ContractSortKey, opts?: { right?: boolean }) => {
    const active = contractSort.key === key
    return (
      <ReorderableTh
        columnId={key}
        colWidths={contractColWidths}
        resizeOnly
        onHide={contractShownCount > 1 ? () => contractHidden.toggle(key, false) : undefined}
        hiddenColumns={contractHiddenColumns}
        onShow={(id) => contractHidden.toggle(id, true)}
        aria-sort={active ? (contractSort.desc ? 'descending' : 'ascending') : 'none'}
        onClick={() => setContractSort((cur) => toggleSort(cur, key, contractDefaultDesc))}
        className={cn(
          'cursor-pointer bg-surface-sunken px-2.5 py-2 select-none hover:text-foreground',
          opts?.right ? 'text-right' : 'text-left',
          active && 'text-info-text',
          contractHidden.isHidden(key) && 'hidden',
        )}
      >
        <span className={cn('inline-flex items-center gap-1', opts?.right && 'flex-row-reverse')}>
          {label}
          {active && (contractSort.desc
            ? <ArrowDownIcon className="size-3 shrink-0 text-primary" />
            : <ArrowUpIcon className="size-3 shrink-0 text-primary" />)}
        </span>
      </ReorderableTh>
    )
  }
  const matrixCellWidth = (id: MatrixSortKey) => cn(matrixColWidths.widthOf(id) && 'overflow-hidden text-ellipsis', matrixHidden.isHidden(id) && 'hidden')
  const contractCellWidth = (id: ContractSortKey) => cn(contractColWidths.widthOf(id) && 'overflow-hidden text-ellipsis', contractHidden.isHidden(id) && 'hidden')

  if (!tactic) {
    return <div className="flex h-full flex-col"><PageHeader title={t.planning.title} /><EmptyState message={t.planning.noTactic} /></div>
  }

  const num = (key: keyof PlanOptions, lo: number, hi: number) => (e: React.ChangeEvent<HTMLInputElement>) => {
    const v = Number(e.target.value)
    if (Number.isFinite(v) && v >= lo && v <= hi) setOpts((o) => ({ ...o, [key]: v }))
  }

  return (
    <div className="flex h-full flex-col">
      <PageHeader title={t.planning.title}>
        <Select value={String(tactic.id)} onValueChange={(v) => setTacticId(Number(v))}>
          <SelectTrigger size="sm" className="h-8 w-40" title={t.planning.tactic}><SelectValue /></SelectTrigger>
          <SelectContent>
            {tactics.map((x) => <SelectItem key={x.id} value={String(x.id)}>{x.name}</SelectItem>)}
          </SelectContent>
        </Select>
        <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
          {t.planning.seasons}
          <Input className="h-8 w-14" type="number" min={1} max={5} value={opts.seasons} onChange={num('seasons', 1, 5)} />
        </label>
        <label className="flex items-center gap-1.5 text-xs text-muted-foreground" title={t.planning.declineAgeTitle}>
          {t.planning.declineAge}
          <Input className="h-8 w-14" type="number" min={25} max={40} value={opts.declineAge} onChange={num('declineAge', 25, 40)} />
        </label>
        <label className="flex items-center gap-1.5 text-xs text-muted-foreground" title={t.planning.marginTitle}>
          {t.planning.margin}
          <Input className="h-8 w-14" type="number" min={0} max={30} value={opts.coverMargin} onChange={num('coverMargin', 0, 30)} />
        </label>
      </PageHeader>

      <div className="min-h-0 flex-1 space-y-6 overflow-auto p-4 xl:p-5">
        <div className="overflow-x-auto">
          <table {...matrixFixedTable} className={cn('w-full min-w-[44rem] border-separate border-spacing-1 text-[13px]', matrixFixedTable.className)}>
            <thead className="text-left text-[10.5px] font-semibold tracking-wider text-subtlest uppercase">
              <tr>
                {matrixTh(t.planning.position, 'position')}
                {seasons.map((s) => matrixTh(
                  <>
                    {s.label}
                    {s.index === 0 && <span className="ml-1 font-normal normal-case">({t.planning.now})</span>}
                  </>,
                  `season:${s.index}`,
                ))}
              </tr>
            </thead>
            <tbody>
              {sortedPlan.map((slot) => (
                <tr key={slot.slotId}>
                  <td className={cn('w-52 rounded-md bg-secondary/25 px-2 py-1.5 align-top', matrixCellWidth('position'))}>
                    <div className="flex items-center gap-1.5">
                      <PositionChip position={slot.position} />
                      <span className="truncate text-xs text-slate-300">{roleName(slot.ipRole)}</span>
                    </div>
                    {slot.starter && (
                      <div className="mt-1 truncate text-[11px] text-muted-foreground">
                        {slot.starter.name} · {slot.target.toFixed(0)}
                      </div>
                    )}
                  </td>
                  {slot.seasons.map((cell, i) => (
                    <td key={i} className={cn('rounded-md px-2 py-1.5 align-top ring-1', RISK_STYLES[cell.risk], matrixCellWidth(`season:${i}`))} title={t.planning.riskTitle[cell.risk]}>
                      <div className="text-[11px] font-semibold uppercase">{t.planning.risk[cell.risk]}</div>
                      <ul className="mt-0.5 space-y-0.5">
                        {cell.players.slice(0, 3).map((c) => (
                          <li key={c.player.id} className="flex items-center gap-1 text-xs text-slate-200">
                            <button type="button" className="truncate hover:underline" onClick={() => setOpenId(c.player.id)}>{c.player.name}</button>
                            <span className={cn('rounded px-1 text-[10px] tabular-nums ring-1', scoreColor(c.overall))}>{c.overall.toFixed(0)}</span>
                            {c.lastYear && <span title={t.planning.lastYear} aria-label={t.planning.lastYear}><HourglassIcon className="size-3 shrink-0 text-amber-300" /></span>}
                            {c.old && <span title={t.planning.old(c.age)} aria-label={t.planning.old(c.age)}><TrendingDownIcon className="size-3 shrink-0 text-rose-300" /></span>}
                          </li>
                        ))}
                        {cell.players.length > 3 && <li className="text-[11px] text-muted-foreground">+{cell.players.length - 3}</li>}
                      </ul>
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
          <p className="mt-2 text-[11px] text-muted-foreground">{t.planning.hint}</p>
        </div>

        <div>
          <SectionTitle>{t.planning.contracts}</SectionTitle>
          <table {...contractFixedTable} className={cn('w-full text-[13px]', contractFixedTable.className)}>
            <thead className="bg-surface-sunken text-left text-[10.5px] font-semibold tracking-wider text-subtlest uppercase">
              <tr className="border-b border-border-strong">
                {contractTh(t.fmImport.nameCol, 'name')}
                {contractTh(t.squad.col.age, 'age', { right: true })}
                {contractTh(t.planning.contractEnd, 'contractEnd')}
                {contractTh(t.planning.lastSeason, 'lastSeason')}
                {contractTh(t.planning.starts, 'starts')}
                {contractTh(t.planning.bestRating, 'bestRating', { right: true })}
                {contractTh(t.squad.col.minutes, 'minutes', { right: true })}
              </tr>
            </thead>
            <tbody>
              {sortedContracts.map(({ row: r, best }) => (
                <tr key={r.player.id} onClick={() => setOpenId(r.player.id)}
                  tabIndex={0}
                  onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setOpenId(r.player.id) } }}
                  className="cursor-pointer border-b border-border-strong/50 transition-colors hover:bg-secondary/65">
                  <td className={cn('px-2.5 py-1.5 font-medium', contractCellWidth('name'))}>
                    <span className="inline-flex items-center gap-1.5">
                      {r.player.nationality && <Flag code={r.player.nationality} />}{r.player.name}
                      {r.player.onLoan && <LoanBadge club={r.player.club} />}
                    </span>
                  </td>
                  <td className={cn('px-2.5 py-1.5 text-right tabular-nums', r.player.age >= opts.declineAge && 'text-rose-300', contractCellWidth('age'))}>{r.player.age}</td>
                  <td className={cn('px-2.5 py-1.5 tabular-nums text-slate-300', contractCellWidth('contractEnd'))}>{r.player.contractEnd ? date(r.player.contractEnd) : t.planning.unknown}</td>
                  <td className={cn('px-2.5 py-1.5', r.leaves === 0 && 'font-semibold text-rose-300', r.leaves === 1 && 'text-amber-300', contractCellWidth('lastSeason'))}>
                    {r.leaves === null ? (r.player.contractEnd ? t.planning.beyond : '–') : seasons[r.leaves]?.label}
                  </td>
                  <td className={cn('px-2.5 py-1.5 text-xs text-slate-300', contractCellWidth('starts'))}>{r.starts.map((id) => slotName.get(id)).join(', ') || '–'}</td>
                  <td className={cn('px-2.5 py-1.5 text-right tabular-nums', contractCellWidth('bestRating'))}>{best?.rating.rated ? best.rating.score.toFixed(0) : '–'}</td>
                  <td className={cn('px-2.5 py-1.5 text-right tabular-nums', contractCellWidth('minutes'))}>{r.player.minutes ? r.player.minutes.toLocaleString(lang) : '–'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      {openId !== null && <PlayerSheet playerId={openId} onClose={() => setOpenId(null)} />}
    </div>
  )
}
