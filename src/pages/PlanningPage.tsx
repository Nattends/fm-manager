import { ArrowDownIcon, ArrowUpIcon, HourglassIcon, TrendingDownIcon } from 'lucide-react'
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { cn } from '@/lib/utils'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { LoanBadge, PositionChip } from '@/components/chips'
import { EmptyState, PageHeader, SectionTitle } from '@/components/layout'
import { Flag } from '@/components/Nationality'
import { RISK_STYLES, scoreColor } from '@/components/styles'
import { peekScouting } from '@/data/fmSave'
import { todayGameDate } from '@/domain/fmSave'
import { historyDates } from '@/domain/history'
import { contractTable, DEFAULT_PLAN, gameDateOf, seasonsFrom, squadPlan, type PlanOptions, type PlanSlot, type Risk } from '@/domain/planning'
import { bestRole } from '@/domain/rating'
import { compareNullable, toggleSort, type SortState } from '@/domain/tableSort'
import { useI18n } from '@/i18n'
import { useStore } from '@/store'
import { PlayerSheet } from './PlayerSheet'

const OPTIONS_KEY = 'planning.options'

type MatrixSortKey = 'position' | `season:${number}`
type ContractSortKey = 'name' | 'age' | 'contractEnd' | 'lastSeason' | 'starts' | 'bestRating'

const RISK_ORDER: Record<Risk, number> = { gap: 0, thin: 1, ok: 2 }
const CONTRACT_DESC_BY_DEFAULT: ReadonlySet<ContractSortKey> = new Set(['age', 'starts', 'bestRating'])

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
  const [tacticId, setTacticId] = useState<number | null>(tactics[0]?.id ?? null)
  const [opts, setOpts] = useState(loadOptions)
  const [openId, setOpenId] = useState<number | null>(null)
  const [matrixSort, setMatrixSort] = useState<SortState<MatrixSortKey>>({ key: 'position', desc: false })
  const [contractSort, setContractSort] = useState<SortState<ContractSortKey>>({ key: 'contractEnd', desc: false })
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

  const matrixTh = (content: ReactNode, key: MatrixSortKey) => {
    const active = matrixSort.key === key
    return (
      <th
        key={key}
        aria-sort={active ? (matrixSort.desc ? 'descending' : 'ascending') : 'none'}
        onClick={() => setMatrixSort((cur) => toggleSort(cur, key, matrixDefaultDesc))}
        className={cn(
          'cursor-pointer rounded-sm bg-[#161A1D] px-2 py-1.5 select-none hover:text-[#DEE4EA]',
          active && 'text-[#85B8FF]',
        )}
      >
        <span className="inline-flex items-center gap-1">
          {content}
          {active && (matrixSort.desc
            ? <ArrowDownIcon className="size-3 shrink-0 text-[#579DFF]" />
            : <ArrowUpIcon className="size-3 shrink-0 text-[#579DFF]" />)}
        </span>
      </th>
    )
  }

  const contractTh = (label: string, key: ContractSortKey, opts?: { right?: boolean }) => {
    const active = contractSort.key === key
    return (
      <th
        aria-sort={active ? (contractSort.desc ? 'descending' : 'ascending') : 'none'}
        onClick={() => setContractSort((cur) => toggleSort(cur, key, contractDefaultDesc))}
        className={cn(
          'cursor-pointer bg-[#161A1D] px-2.5 py-2 select-none hover:text-[#DEE4EA]',
          opts?.right ? 'text-right' : 'text-left',
          active && 'text-[#85B8FF]',
        )}
      >
        <span className={cn('inline-flex items-center gap-1', opts?.right && 'flex-row-reverse')}>
          {label}
          {active && (contractSort.desc
            ? <ArrowDownIcon className="size-3 shrink-0 text-[#579DFF]" />
            : <ArrowUpIcon className="size-3 shrink-0 text-[#579DFF]" />)}
        </span>
      </th>
    )
  }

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
          <table className="w-full min-w-[44rem] border-separate border-spacing-1 text-[13px]">
            <thead className="text-left text-[10.5px] font-semibold tracking-wider text-[#738496] uppercase">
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
                  <td className="w-52 rounded-md bg-secondary/25 px-2 py-1.5 align-top">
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
                    <td key={i} className={cn('rounded-md px-2 py-1.5 align-top ring-1', RISK_STYLES[cell.risk])} title={t.planning.riskTitle[cell.risk]}>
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
          <table className="w-full text-[13px]">
            <thead className="bg-[#161A1D] text-left text-[10.5px] font-semibold tracking-wider text-[#738496] uppercase">
              <tr className="border-b border-[#38414A]">
                {contractTh(t.fmImport.nameCol, 'name')}
                {contractTh(t.squad.col.age, 'age', { right: true })}
                {contractTh(t.planning.contractEnd, 'contractEnd')}
                {contractTh(t.planning.lastSeason, 'lastSeason')}
                {contractTh(t.planning.starts, 'starts')}
                {contractTh(t.planning.bestRating, 'bestRating', { right: true })}
              </tr>
            </thead>
            <tbody>
              {sortedContracts.map(({ row: r, best }) => (
                <tr key={r.player.id} onClick={() => setOpenId(r.player.id)}
                  tabIndex={0}
                  onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setOpenId(r.player.id) } }}
                  className="cursor-pointer border-b border-[#38414A]/50 transition-colors hover:bg-[#2C333A]/65">
                  <td className="px-2.5 py-1.5 font-medium">
                    <span className="inline-flex items-center gap-1.5">
                      {r.player.nationality && <Flag code={r.player.nationality} />}{r.player.name}
                      {r.player.onLoan && <LoanBadge club={r.player.club} />}
                    </span>
                  </td>
                  <td className={cn('px-2.5 py-1.5 text-right tabular-nums', r.player.age >= opts.declineAge && 'text-rose-300')}>{r.player.age}</td>
                  <td className="px-2.5 py-1.5 tabular-nums text-slate-300">{r.player.contractEnd ? date(r.player.contractEnd) : t.planning.unknown}</td>
                  <td className={cn('px-2.5 py-1.5', r.leaves === 0 && 'font-semibold text-rose-300', r.leaves === 1 && 'text-amber-300')}>
                    {r.leaves === null ? (r.player.contractEnd ? t.planning.beyond : '–') : seasons[r.leaves]?.label}
                  </td>
                  <td className="px-2.5 py-1.5 text-xs text-slate-300">{r.starts.map((id) => slotName.get(id)).join(', ') || '–'}</td>
                  <td className="px-2.5 py-1.5 text-right tabular-nums">{best?.rating.rated ? best.rating.score.toFixed(0) : '–'}</td>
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
