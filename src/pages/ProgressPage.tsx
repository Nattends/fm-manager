import { ArrowDownIcon, ArrowUpIcon } from 'lucide-react'
import { useMemo, useState } from 'react'
import { cn } from '@/lib/utils'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { LoanBadge } from '@/components/chips'
import { Delta } from '@/components/HistoryPanel'
import { EmptyState, PageHeader } from '@/components/layout'
import { Flag } from '@/components/Nationality'
import { ReorderableTh } from '@/components/ReorderableColumns'
import { Ability } from '@/components/ui'
import { historyDates, squadProgress, type ProgressFrom, type SquadProgressRow } from '@/domain/history'
import { useColumnWidths } from '@/lib/useColumnWidths'
import { useHiddenColumns } from '@/lib/useHiddenColumns'
import { useSessionState } from '@/lib/useSessionState'
import { useI18n } from '@/i18n'
import { useStore } from '@/store'
import { PlayerSheet } from './PlayerSheet'

type SortKey = 'name' | 'age' | 'ca' | 'caDelta' | 'pa' | 'paDelta' | 'rating' | 'ratingDelta' | 'minutes' | 'attributes' | 'top' | 'valueDelta'

const WIDTHS_KEY = 'progress.columnWidths'
const HIDDEN_KEY = 'progress.hiddenColumns'
const COLUMNS: readonly SortKey[] = ['name', 'age', 'ca', 'caDelta', 'pa', 'paDelta', 'rating', 'ratingDelta', 'minutes', 'attributes', 'top', 'valueDelta']

const SORT: Record<SortKey, (r: SquadProgressRow) => number | string | null> = {
  name: (r) => r.player.name,
  age: (r) => r.player.age,
  ca: (r) => r.last?.data.ca ?? null,
  caDelta: (r) => r.ca,
  pa: (r) => r.last?.data.pa ?? null,
  paDelta: (r) => r.pa,
  rating: (r) => (r.last && r.rating ? r.rating : null),
  ratingDelta: (r) => r.ratingDelta,
  minutes: (r) => r.last?.data.minutes ?? null,
  attributes: (r) => r.attributes,
  // plus forte variation signée d'attribut (vide = toujours en dernier)
  top: (r) => (r.changes.length ? Math.max(...r.changes.map((c) => c.to - c.from)) : null),
  valueDelta: (r) => r.value,
}

/** Progression de l'effectif d'une sauvegarde à l'autre (instantanés pris à chaque lecture). */
export function ProgressPage() {
  const { t, money, date, lang } = useI18n()
  const { players, roles, history, activeClub } = useStore()
  const [from, setFrom] = useSessionState<ProgressFrom>(`progress.${activeClub.id}.from`, 'first')
  const [sort, setSort] = useSessionState<SortKey>(`progress.${activeClub.id}.sort`, 'caDelta')
  const [desc, setDesc] = useSessionState(`progress.${activeClub.id}.desc`, true)
  const [withLoaned, setWithLoaned] = useSessionState(`progress.${activeClub.id}.withLoaned`, true)
  const [openId, setOpenId] = useState<number | null>(null)
  const colWidths = useColumnWidths(WIDTHS_KEY)
  const fixedTable = colWidths.tableProps(COLUMNS)
  const { hidden, toggle, isHidden, hiddenList } = useHiddenColumns(HIDDEN_KEY, COLUMNS)
  const bestRoles = useMemo(() => roles.filter((r) => r.phase !== 'oop'), [roles])
  const dates = useMemo(() => historyDates(history), [history])
  const rows = useMemo(() => {
    const list = squadProgress(history, players.filter((p) => withLoaned || !p.onLoan), bestRoles, from)
    const key = SORT[sort]
    const dir = desc ? -1 : 1
    return list.sort((a, b) => {
      const x = key(a)
      const y = key(b)
      if (x === null || y === null) return x === y ? a.player.name.localeCompare(b.player.name) : x === null ? 1 : -1
      if (x !== y) return (typeof x === 'string' ? x.localeCompare(String(y)) : x - Number(y)) * dir
      return a.player.name.localeCompare(b.player.name)
    })
  }, [history, players, bestRoles, from, sort, desc, withLoaned])

  const sortBy = (k: SortKey) => {
    if (k === sort) setDesc(!desc)
    else {
      setSort(k)
      setDesc(k !== 'name' && k !== 'age')
    }
  }
  const labelOf = (id: string): string => ({
    name: t.fmImport.nameCol, age: t.squad.col.age, ca: t.history.col.ca, caDelta: t.history.col.caDelta,
    pa: t.history.col.pa, paDelta: t.history.col.paDelta, rating: t.history.col.rating, ratingDelta: t.history.col.ratingDelta,
    minutes: t.squad.col.minutes,
    attributes: t.history.col.attributes, top: t.history.col.top, valueDelta: t.history.col.valueDelta,
  })[id as SortKey]
  const hiddenColumns = hiddenList(labelOf)
  const shownCount = COLUMNS.length - hidden.length
  const th = (k: SortKey, label: string, right = true) => (
    <ReorderableTh columnId={k} colWidths={colWidths} resizeOnly onClick={() => sortBy(k)}
      onHide={shownCount > 1 ? () => toggle(k, false) : undefined}
      hiddenColumns={hiddenColumns}
      onShow={(id) => toggle(id, true)}
      className={cn('cursor-pointer px-2.5 py-2 select-none transition-colors hover:text-foreground', right && 'text-right', sort === k && 'text-info-text', isHidden(k) && 'hidden')}>
      <span className={cn('inline-flex items-center gap-1', right && 'flex-row-reverse')}>
        {label}{sort === k && (desc ? <ArrowDownIcon className="size-3 text-primary" /> : <ArrowUpIcon className="size-3 text-primary" />)}
      </span>
    </ReorderableTh>
  )
  const cellWidth = (id: SortKey) => cn(colWidths.widthOf(id) && 'overflow-hidden text-ellipsis', isHidden(id) && 'hidden')

  return (
    <div className="flex h-full flex-col">
      <PageHeader title={t.history.progressTitle} count={t.history.progressCount(rows.length)}>
        {dates.length > 1 && (
          <label className="flex items-center gap-2 text-xs text-muted-foreground">
            {t.history.from}
            <Select value={from} onValueChange={setFrom}>
              <SelectTrigger size="sm" className="h-8 w-48"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="first">{t.history.fromFirst}</SelectItem>
                <SelectItem value="previous">{t.history.fromPrevious}</SelectItem>
                {dates.slice(0, -1).map((d) => <SelectItem key={d} value={d}>{date(d)}</SelectItem>)}
              </SelectContent>
            </Select>
          </label>
        )}
        <label className="flex items-center gap-2 text-xs text-slate-300">
          <Switch checked={withLoaned} onCheckedChange={setWithLoaned} />{t.nav.sub.loaned}
        </label>
      </PageHeader>
      {dates.length === 0 ? (
        <EmptyState message={t.history.noHistory} />
      ) : (
        <div className="min-h-0 flex-1 overflow-auto">
          {dates.length === 1 && <p className="px-5 py-3 text-xs text-muted-foreground">{t.history.oneSnapshot(date(dates[0]))}</p>}
          <table {...fixedTable} className={cn('w-full text-[13px]', fixedTable.className)}>
            <thead className="sticky top-0 z-10 bg-surface-sunken text-left text-[10.5px] font-semibold tracking-wider text-subtlest uppercase shadow-[0_1px_0_0_var(--border)]">
              <tr className="border-b border-border">
                {th('name', t.fmImport.nameCol, false)}
                {th('age', t.squad.col.age)}
                {th('ca', t.history.col.ca)}
                {th('caDelta', t.history.col.caDelta)}
                {th('pa', t.history.col.pa)}
                {th('paDelta', t.history.col.paDelta)}
                {th('rating', t.history.col.rating)}
                {th('ratingDelta', t.history.col.ratingDelta)}
                {th('minutes', t.squad.col.minutes)}
                {th('attributes', t.history.col.attributes)}
                {th('top', t.history.col.top, false)}
                {th('valueDelta', t.history.col.valueDelta)}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.player.id} onClick={() => setOpenId(r.player.id)}
                  tabIndex={0}
                  onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setOpenId(r.player.id) } }}
                  className="cursor-pointer border-b border-border/50 transition-colors hover:bg-secondary/65"
                  title={r.base ? t.history.since(date(r.base.gameDate)) : undefined}>
                  <td className={cn('px-2.5 py-1.5 font-medium', cellWidth('name'))}>
                    <span className="inline-flex items-center gap-1.5">
                      {r.player.nationality && <Flag code={r.player.nationality} />}{r.player.name}
                      {r.player.onLoan && <LoanBadge club={r.player.club} />}
                    </span>
                  </td>
                  <td className={cn('px-2.5 py-1.5 text-right tabular-nums', cellWidth('age'))}>{r.player.age}</td>
                  <td className={cn('px-2.5 py-1.5 text-right', cellWidth('ca'))}><Ability value={r.last?.data.ca ?? null} kind="ca" className="text-xs" /></td>
                  <td className={cn('px-2.5 py-1.5 text-right', cellWidth('caDelta'))}><Delta value={r.ca} /></td>
                  <td className={cn('px-2.5 py-1.5 text-right', cellWidth('pa'))}><Ability value={r.last?.data.pa ?? null} kind="pa" className="text-xs" /></td>
                  <td className={cn('px-2.5 py-1.5 text-right', cellWidth('paDelta'))}><Delta value={r.pa} /></td>
                  <td className={cn('px-2.5 py-1.5 text-right tabular-nums', cellWidth('rating'))}>{r.last && r.rating ? r.rating.toFixed(0) : '–'}</td>
                  <td className={cn('px-2.5 py-1.5 text-right', cellWidth('ratingDelta'))}><Delta value={r.ratingDelta} digits={1} /></td>
                  <td className={cn('px-2.5 py-1.5 text-right tabular-nums', cellWidth('minutes'))}>{r.last?.data.minutes ? r.last.data.minutes.toLocaleString(lang) : '–'}</td>
                  <td className={cn('px-2.5 py-1.5 text-right', cellWidth('attributes'))}><Delta value={r.attributes} /></td>
                  <td className={cn('px-2.5 py-1.5', cellWidth('top'))}>
                    <span className="flex max-w-80 flex-wrap gap-1">
                      {r.changes.slice(0, 4).map((c) => (
                        <span key={c.attr} className={cn('rounded px-1 text-[11px] tabular-nums', c.to > c.from ? 'text-emerald-300' : 'text-rose-300')}>
                          {t.attributes[c.attr]} {c.to > c.from ? '+' : '−'}{Math.abs(c.to - c.from)}
                        </span>
                      ))}
                    </span>
                  </td>
                  <td className={cn('px-2.5 py-1.5 text-right tabular-nums', cellWidth('valueDelta'))}>
                    {r.value === null ? <span className="text-slate-600">–</span> : (
                      <span className={r.value > 0 ? 'text-emerald-300' : r.value < 0 ? 'text-rose-300' : 'text-slate-500'}>
                        {r.value > 0 ? '+' : r.value < 0 ? '−' : ''}{money(Math.abs(r.value))}
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {openId !== null && <PlayerSheet playerId={openId} onClose={() => setOpenId(null)} />}
    </div>
  )
}
