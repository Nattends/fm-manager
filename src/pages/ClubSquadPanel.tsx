import { ArrowDownIcon, ArrowLeftIcon, ArrowUpIcon } from 'lucide-react'
import { Fragment, useMemo, useState } from 'react'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import { PositionChip } from '@/components/chips'
import { ClubLogo } from '@/components/ClubLogo'
import { HistoryPanel } from '@/components/HistoryPanel'
import { SectionTitle } from '@/components/layout'
import { Flag } from '@/components/Nationality'
import { PlayerDetail } from '@/components/PlayerDetail'
import { ScoutStats } from '@/components/ScoutStats'
import { ShortlistStar } from '@/components/ShortlistStar'
import { ReorderableTh } from '@/components/ReorderableColumns'
import { Ability, AvgRating } from '@/components/ui'
import { scoreColor } from '@/components/styles'
import { clubSquad, groupOf, sortClubSquad, squadDescending, type ClubSquadSort } from '@/domain/clubSquad'
import { isoDate } from '@/domain/fmSave'
import {
  clubName, findScout, playedPositions, scoutAges, scoutAsPlayer, scoutKey, scoutToday, type ScoutDb, type ScoutPlayer, type ScoutRef,
} from '@/domain/scouting'
import type { Player, RoleDefinition } from '@/domain/types'
import { useShortlist } from '@/lib/shortlist'
import { roleInitials, useRoleAbbrevs } from '@/lib/roleAbbrev'
import { useColumnWidths } from '@/lib/useColumnWidths'
import { useHiddenColumns } from '@/lib/useHiddenColumns'
import { usePlayerHistory } from '@/lib/usePlayerHistory'
import { useValueFormat } from '@/lib/useValueFormat'
import { useI18n } from '@/i18n'
import { CompareDialog } from './CompareDialog'

const WIDTHS_KEY = 'leagues.clubSquad.columnWidths'
const HIDDEN_KEY = 'leagues.clubSquad.hiddenColumns'
const COLUMNS: readonly ClubSquadSort[] = ['name', 'age', 'line', 'rating', 'ca', 'pa', 'value', 'avgRating', 'wage', 'contract', 'minutes']

/** Colonnes masquées dans un volet étroit : affichées à partir de cette largeur du volet (requêtes de conteneur). */
const WIDE = {
  ca: 'hidden @[30rem]:table-cell',
  value: 'hidden @[36rem]:table-cell',
  avg: 'hidden @[46rem]:table-cell',
  wage: 'hidden @[52rem]:table-cell',
  contract: 'hidden @[58rem]:table-cell',
  minutes: 'hidden @[64rem]:table-cell',
} as const

/** Tous les joueurs d'un club de la base (onglet Leagues) ; un clic ouvre la fiche du joueur dans le même volet. */
export function ClubSquadPanel({ db, club, roles, scores, best, level, gap, league }: {
  db: ScoutDb
  club: number
  /** Rôles de la meilleure note (ceux de `scores` / `best`). */
  roles: RoleDefinition[]
  scores: ArrayLike<number>
  best: ArrayLike<number>
  /** Niveau du club (NaN si inconnu) et écart avec le vôtre (null si inconnu). */
  level: number
  gap: number | null
  /** Championnat du club, '' si inconnu. */
  league: string
}) {
  const { t, lang, roleName, money } = useI18n()
  const valueText = useValueFormat()
  const shortlist = useShortlist()
  const abbrevs = useRoleAbbrevs()
  const colWidths = useColumnWidths(WIDTHS_KEY)
  const fixedTable = colWidths.tableProps(COLUMNS)
  const { hidden, toggle, isHidden, hiddenList } = useHiddenColumns(HIDDEN_KEY, COLUMNS)
  const today = useMemo(() => scoutToday(db), [db])
  const ages = useMemo(() => scoutAges(db, today), [db, today])
  const rows = useMemo(() => clubSquad(db.players, club, scores, best), [db, club, scores, best])
  const [sort, setSort] = useState<ClubSquadSort>('line')
  const [desc, setDesc] = useState<boolean | null>(null)
  const down = desc ?? squadDescending(sort)
  const sorted = useMemo(() => sortClubSquad(rows, sort, down), [rows, sort, down])
  const [selectedRef, setSelectedRef] = useState<ScoutRef | null>(null)
  const selected = useMemo(() => findScout(db, selectedRef), [db, selectedRef])
  const setSelected = (p: ScoutPlayer | null) => setSelectedRef(p && { index: p.index, key: scoutKey(p) })
  const [comparing, setComparing] = useState<Player | null>(null)
  const selectedPlayer = useMemo(() => (selected ? scoutAsPlayer(selected, db, today) : null), [selected, db, today])
  const history = usePlayerHistory({ subject: selected ? scoutKey(selected) : null })

  const name = clubName(db, club)
  const nation = db.clubs[club]?.nation ?? ''
  const out = rows.filter((r) => r.loan === 'out').length
  const fmt = (v: number) => v.toLocaleString(lang, { minimumFractionDigits: 1, maximumFractionDigits: 1 })

  const sortBy = (key: ClubSquadSort) => {
    if (key === sort) setDesc(!down)
    else { setSort(key); setDesc(null) }
  }
  const cellWidth = (id: ClubSquadSort) => cn(colWidths.widthOf(id) && 'overflow-hidden text-ellipsis', isHidden(id) && 'hidden')
  const labelOf = (id: string): string => (({
    name: t.leagues.squad.col.name, age: t.squad.col.age, line: t.leagues.squad.col.positions, rating: t.leagues.squad.col.rating,
    ca: t.squad.col.ca, pa: t.squad.col.pa, value: t.scouting.value, avgRating: t.rating.avgShort, wage: t.player.wage,
    contract: t.player.contractEnd, minutes: t.leagues.squad.col.minutes,
  }) as Record<string, string>)[id]
  const hiddenColumns = hiddenList(labelOf)
  const shownCount = COLUMNS.length - hidden.length
  const th = (label: string, key: ClubSquadSort, opts: { right?: boolean; title?: string; className?: string } = {}) => (
    <ReorderableTh columnId={key} colWidths={colWidths} resizeOnly title={opts.title} onClick={() => sortBy(key)}
      onHide={shownCount > 1 ? () => toggle(key, false) : undefined}
      hiddenColumns={hiddenColumns}
      onShow={(id) => toggle(id, true)}
      className={cn('cursor-pointer px-2 py-1.5 font-semibold select-none transition-colors hover:text-foreground',
        opts.right ? 'text-right' : 'text-left', key === sort && 'text-info-text',
        // « hidden » remplace la classe responsive : sinon la variante container query réafficherait la colonne sur un volet large
        isHidden(key) ? 'hidden' : opts.className)}>
      <span className={cn('inline-flex items-center gap-1', opts.right && 'flex-row-reverse')}>
        {label}
        {key === sort && (down ? <ArrowDownIcon className="size-3 text-primary" /> : <ArrowUpIcon className="size-3 text-primary" />)}
      </span>
    </ReorderableTh>
  )

  if (selected && selectedPlayer) {
    return (
      <div>
        <div className="border-b border-border px-3 py-1.5">
          <Button variant="ghost" size="sm" className="h-7 gap-1.5 px-2 text-xs" onClick={() => setSelected(null)}>
            <ArrowLeftIcon className="size-3.5" />{t.leagues.squad.back}
            <span className="inline-flex items-center gap-1 text-muted-foreground"><ClubLogo name={name} size={14} />{name}</span>
          </Button>
        </div>
        <PlayerDetail player={selectedPlayer} roles={roles} owner={clubName(db, selected.owner)} onCompare={setComparing}
          extra={<>
            <ScoutStats db={db} player={selected} />
            {history.length > 1 && <div><SectionTitle>{t.history.tab}</SectionTitle><HistoryPanel history={history} roles={roles} compact /></div>}
          </>}
          actions={<ShortlistStar on={shortlist.keys.has(scoutKey(selected))} onToggle={() => shortlist.toggle(scoutKey(selected))} />} />
        {comparing && <CompareDialog first={comparing} source="club" onClose={() => setComparing(null)} />}
      </div>
    )
  }

  return (
    <div className="pb-3">
      <div className="flex items-center gap-3 px-4 pt-3 pb-2">
        <ClubLogo name={name} size={36} />
        <div className="min-w-0">
          <h2 className="flex items-center gap-2 text-base font-semibold text-slate-100">
            {nation && <Flag code={nation} />}<span className="truncate">{name}</span>
          </h2>
          <p className="text-xs text-muted-foreground">
            {[league, t.leagues.squad.count(rows.length - out, out)].filter(Boolean).join(' · ')}
          </p>
          <p className="text-xs">
            <span className={cn('font-medium', Number.isNaN(level) ? 'text-slate-500' : 'text-slate-200')}>
              {t.leagues.squad.level(Number.isNaN(level) ? '–' : fmt(level))}
            </span>
            {gap !== null && (
              <span className={cn('ml-2', gap > 0.05 ? 'text-emerald-300' : gap < -0.05 ? 'text-rose-300' : 'text-slate-400')}>
                {t.leagues.squad.gap(`${gap > 0.05 ? '+' : gap < -0.05 ? '−' : ''}${fmt(Math.abs(gap))}`)}
              </span>
            )}
          </p>
        </div>
      </div>

      {!rows.length ? <p className="px-4 py-6 text-sm text-muted-foreground">{t.leagues.squad.empty}</p> : (
        <>
          <p className="px-4 pb-1.5 text-[11px] text-muted-foreground">{t.leagues.squad.hint}</p>
          <table {...fixedTable} className={cn('min-w-full w-full text-[12.5px]', fixedTable.className)}>
            <thead className="sticky top-0 z-10 bg-surface-sunken text-[10.5px] tracking-wider text-subtlest uppercase shadow-[0_1px_0_0_var(--border)]">
              <tr className="border-y border-border">
                {th(t.leagues.squad.col.name, 'name', { className: 'pl-4' })}
                {th(t.squad.col.age, 'age', { right: true })}
                {th(t.leagues.squad.col.positions, 'line')}
                {th(t.leagues.squad.col.rating, 'rating', { right: true, title: t.scouting.bestRating })}
                {th(t.squad.col.ca, 'ca', { right: true, title: t.player.ca, className: WIDE.ca })}
                {th(t.squad.col.pa, 'pa', { right: true, title: t.player.pa, className: WIDE.ca })}
                {th(t.scouting.value, 'value', { right: true, title: t.scouting.valueTitle, className: WIDE.value })}
                {th(t.rating.avgShort, 'avgRating', { right: true, title: t.rating.avg, className: WIDE.avg })}
                {th(t.player.wage, 'wage', { right: true, className: WIDE.wage })}
                {th(t.player.contractEnd, 'contract', { right: true, className: WIDE.contract })}
                {th(t.leagues.squad.col.minutes, 'minutes', { right: true, title: t.scouting.stat.minutes.long, className: cn(WIDE.minutes, 'pr-4') })}
              </tr>
            </thead>
            <tbody>
              {sorted.map((r, i) => {
                const p = r.player
                const group = groupOf(r)
                // tri par ligne : un intertitre au début de chaque groupe
                const header = sort === 'line' && (i === 0 || groupOf(sorted[i - 1]) !== group)
                const role = r.role >= 0 ? roles[r.role] : undefined
                const roleLabel = role ? roleName(role) : ''
                const roleShort = role ? abbrevs[role.id] ?? roleInitials(roleLabel) : ''
                const on = shortlist.keys.has(scoutKey(p))
                return (
                  <Fragment key={p.index}>
                    {header && (
                      <tr>
                        <td colSpan={11} className="bg-surface-sunken/70 px-4 pt-2.5 pb-1 text-[10.5px] font-semibold tracking-wider text-subtlest uppercase">
                          {t.leagues.squad.group[group]}
                          <span className="ml-1.5 font-normal tabular-nums">{rows.filter((x) => groupOf(x) === group).length}</span>
                        </td>
                      </tr>
                    )}
                    <tr onClick={() => setSelected(p)} tabIndex={0}
                      onKeyDown={(e) => { if (e.key === 'Enter' && e.target === e.currentTarget) setSelected(p) }}
                      className={cn('cursor-pointer border-b border-border/40 transition-colors hover:bg-secondary/65', r.loan === 'out' && 'text-slate-400')}>
                      <td className={cn('max-w-0 py-1 pr-2 pl-3', cellWidth('name'))}>
                        <span className="flex min-w-0 items-center gap-1.5">
                          <ShortlistStar on={on} onToggle={() => shortlist.toggle(scoutKey(p))} />
                          {p.nationality && <Flag code={p.nationality} />}
                          <span className="min-w-0 truncate">
                            <span className={cn('font-medium', r.loan !== 'out' && 'text-slate-100')}>{p.name}</span>
                            {r.loan === 'in' && <span className="text-[11px] text-sky-300/80"> · {t.leagues.squad.loanIn(clubName(db, p.owner))}</span>}
                            {r.loan === 'out' && <span className="text-[11px] text-muted-foreground"> · {t.leagues.squad.loanOut(clubName(db, p.club) || t.scouting.free)}</span>}
                          </span>
                        </span>
                      </td>
                      <td className={cn('px-2 py-1 text-right tabular-nums', cellWidth('age'))}>{ages[p.index]}</td>
                      <td className={cn('px-2 py-1', cellWidth('line'))}>
                        <span className="inline-flex gap-1">
                          {playedPositions(p, 2).map((x) => <PositionChip key={x.pos} position={x.pos} familiarity={x.v} />)}
                        </span>
                      </td>
                      <td className={cn('px-2 py-1 text-right whitespace-nowrap', cellWidth('rating'))}>
                        {role && (
                          <span title={`${roleShort} — ${roleLabel}`} aria-label={roleLabel}
                            className="mr-1.5 inline-block max-w-24 truncate align-middle text-[11px] text-muted-foreground">
                            {roleShort}
                          </span>
                        )}
                        {Number.isNaN(r.score) ? <span className="text-slate-600">–</span> : (
                          <span className={cn('inline-flex h-5 min-w-8 items-center justify-center rounded-md px-1 align-middle text-[11px] font-semibold tabular-nums ring-1', scoreColor(r.score))}>
                            {r.score.toFixed(0)}
                          </span>
                        )}
                      </td>
                      <td className={cn('px-2 py-1 text-right', isHidden('ca') ? 'hidden' : WIDE.ca, cellWidth('ca'))}><Ability value={p.ca} kind="ca" className="text-xs" /></td>
                      <td className={cn('px-2 py-1 text-right', isHidden('pa') ? 'hidden' : WIDE.ca, cellWidth('pa'))}><Ability value={p.pa} kind="pa" className="text-xs" /></td>
                      <td className={cn('px-2 py-1 text-right tabular-nums text-slate-300', isHidden('value') ? 'hidden' : WIDE.value, cellWidth('value'))}>{valueText(p.value)}</td>
                      <td className={cn('px-2 py-1 text-right', isHidden('avgRating') ? 'hidden' : WIDE.avg, cellWidth('avgRating'))}><AvgRating value={p.avgRating} matches={p.ratedMatches} className="text-xs" /></td>
                      <td className={cn('px-2 py-1 text-right tabular-nums text-slate-300', isHidden('wage') ? 'hidden' : WIDE.wage, cellWidth('wage'))}>{p.wage !== null ? money(p.wage) : '–'}</td>
                      <td className={cn('px-2 py-1 text-right tabular-nums text-slate-300', isHidden('contract') ? 'hidden' : WIDE.contract, cellWidth('contract'))}>{p.contractEnd ? isoDate(p.contractEnd) : '–'}</td>
                      <td className={cn('py-1 pr-4 pl-2 text-right tabular-nums text-slate-300', isHidden('minutes') ? 'hidden' : WIDE.minutes, cellWidth('minutes'))}>{p.stats?.minutes ? p.stats.minutes.toLocaleString(lang) : '–'}</td>
                    </tr>
                  </Fragment>
                )
              })}
            </tbody>
          </table>
        </>
      )}
    </div>
  )
}
