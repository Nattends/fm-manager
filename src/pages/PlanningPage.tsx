import { HourglassIcon, TrendingDownIcon } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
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
import { contractTable, DEFAULT_PLAN, gameDateOf, seasonsFrom, squadPlan, type PlanOptions } from '@/domain/planning'
import { bestRole } from '@/domain/rating'
import { useI18n } from '@/i18n'
import { useStore } from '@/store'
import { PlayerSheet } from './PlayerSheet'

const OPTIONS_KEY = 'planning.options'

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
  const { t, roleName, date } = useI18n()
  const { players, roles, tactics, history, activeClub } = useStore()
  const saveId = activeClub.saveId ?? null
  const [tacticId, setTacticId] = useState<number | null>(tactics[0]?.id ?? null)
  const [opts, setOpts] = useState(loadOptions)
  const [openId, setOpenId] = useState<number | null>(null)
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
            <thead className="text-left text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">
              <tr>
                <th className="px-2 py-1">{t.planning.position}</th>
                {seasons.map((s) => (
                  <th key={s.index} className="px-2 py-1">{s.label}{s.index === 0 && <span className="ml-1 font-normal normal-case">({t.planning.now})</span>}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {plan.map((slot) => (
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
            <thead className="text-left text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">
              <tr className="border-b border-border">
                <th className="px-2.5 py-2">{t.fmImport.nameCol}</th>
                <th className="px-2.5 py-2 text-right">{t.squad.col.age}</th>
                <th className="px-2.5 py-2">{t.planning.contractEnd}</th>
                <th className="px-2.5 py-2">{t.planning.lastSeason}</th>
                <th className="px-2.5 py-2">{t.planning.starts}</th>
                <th className="px-2.5 py-2 text-right">{t.planning.bestRating}</th>
              </tr>
            </thead>
            <tbody>
              {contracts.map((r) => {
                const best = bestRole(r.player, bestRoles)
                return (
                  <tr key={r.player.id} onClick={() => setOpenId(r.player.id)} className="cursor-pointer border-b border-border/50 hover:bg-secondary/40">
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
                )
              })}
            </tbody>
          </table>
        </div>
      </div>
      {openId !== null && <PlayerSheet playerId={openId} onClose={() => setOpenId(null)} />}
    </div>
  )
}
