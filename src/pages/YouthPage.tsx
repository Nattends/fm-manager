import { ArrowDownIcon, ArrowUpIcon, Loader2Icon, RefreshCwIcon } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { toast } from 'sonner'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { DetailPane, EmptyState, PageHeader, SectionTitle } from '@/components/layout'
import { HistoryPanel } from '@/components/HistoryPanel'
import { historyDate, saveSubject, snapshotFromSave } from '@/domain/history'
import { usePlayerHistory } from '@/lib/usePlayerHistory'
import { PositionChip } from '@/components/chips'
import { Flag } from '@/components/Nationality'
import { PlayerDetail } from '@/components/PlayerDetail'
import { ReorderableTh } from '@/components/ReorderableColumns'
import { Ability, AvgRating, RatingBadge } from '@/components/ui'
import { onScoutingChange, saveYouth, scanSave } from '@/data/fmSave'
import { FM_NATIONS, pickSaveClub, saveFields, todayGameDate, youthTeamLabels, type GameDate, type YouthPlayer } from '@/domain/fmSave'
import type { Position } from '@/domain/positions'
import { ratingParamsVersion, rolesForPlayer } from '@/domain/rating'
import { SCOUT_PLAYS_AT } from '@/domain/scouting'
import { compareNullable, toggleSort, type SortState } from '@/domain/tableSort'
import type { Player } from '@/domain/types'
import { clearYouthCache, getCachedYouth, setCachedYouth } from '@/lib/moneyballCache'
import { useColumnWidths } from '@/lib/useColumnWidths'
import { useHiddenColumns } from '@/lib/useHiddenColumns'
import { useSessionState } from '@/lib/useSessionState'
import { useI18n } from '@/i18n'
import { useStore } from '@/store'
import { CompareDialog } from './CompareDialog'

interface YouthRow {
  /** Équipe (« U19 », « B »…). */
  team: string
  /** Identité pour l'historique (saveSubject). */
  subject: string
  player: Player
  best: ReturnType<typeof rolesForPlayer>[number] | null
}

type YouthSortKey = 'name' | 'team' | 'age' | 'positions' | 'contractEnd' | 'ca' | 'pa' | 'avgRating' | 'minutes' | 'rating'

const YOUTH_DESC_BY_DEFAULT: ReadonlySet<YouthSortKey> = new Set(['ca', 'pa', 'avgRating', 'minutes', 'rating'])

const WIDTHS_KEY = 'youth.columnWidths'
const HIDDEN_KEY = 'youth.hiddenColumns'
const COLUMNS: readonly YouthSortKey[] = ['name', 'team', 'age', 'positions', 'contractEnd', 'ca', 'pa', 'avgRating', 'minutes', 'rating']

function youthDefaultDesc(key: YouthSortKey): boolean {
  return YOUTH_DESC_BY_DEFAULT.has(key)
}

function playedPositions(p: Player): [Position, number][] {
  return (Object.entries(p.positions) as [Position, number][])
    .filter(([, v]) => v >= SCOUT_PLAYS_AT)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
}

/** Joueur de l'application tiré d'un joueur de la sauvegarde (identifiant négatif : jamais dans l'effectif). */
function asPlayer(y: YouthPlayer, index: number, team: string, today: GameDate): Player {
  return {
    ...saveFields(y, today),
    id: -(index + 1),
    clubId: 0,
    club: team,
    onLoan: false,
    caStars: 0,
    paStars: 0,
    status: 'rotation',
    notes: '',
    photo: null,
    photoLookup: null,
  }
}

/** Équipes de jeunes (U19…) et affiliées (B, C…) du club actif, lues dans la sauvegarde liée. */
export function YouthPage() {
  const { t, lang, roleName } = useI18n()
  const { roles, activeClub, activeSave, recordHistory } = useStore()
  const savePath = activeSave?.path ?? null
  const saveClubId = activeClub.saveClubId ?? null
  // rôles avec ballon : les rôles sans ballon n'ont que 2-3 attributs clés
  const bestRoles = useMemo(() => roles.filter((r) => r.phase !== 'oop'), [roles])
  const cacheKey = useMemo(
    () => (savePath ? `${activeClub.id}|${activeClub.name}|${savePath}|${saveClubId ?? ''}|${ratingParamsVersion()}|${bestRoles.map((r) => `${r.id}:${JSON.stringify(r.weights)}`).join('|')}` : null),
    [activeClub.id, activeClub.name, savePath, saveClubId, bestRoles])
  const [rows, setRows] = useState<YouthRow[] | null>(() => (cacheKey ? getCachedYouth<YouthRow[]>(cacheKey) : null))
  const [loading, setLoading] = useState(() => !!savePath && !(cacheKey && getCachedYouth<YouthRow[]>(cacheKey)))
  const [savedTeam, setTeam] = useSessionState(`youth.${activeClub.id}.team`, 'all')
  const [sort, setSort] = useSessionState<SortState<YouthSortKey>>(`youth.${activeClub.id}.sort`, { key: 'rating', desc: true })
  // identité, et non numéro de ligne : elle reste valable quand la sauvegarde est relue
  const [selectedSubject, setSelectedSubject] = useState<string | null>(null)
  const selected = rows?.find((r) => r.subject === selectedSubject)?.player ?? null
  const setSelected = (p: Player | null) => setSelectedSubject(rows?.find((r) => r.player === p)?.subject ?? null)
  const selectedHistory = usePlayerHistory({ subject: selectedSubject })
  const [comparing, setComparing] = useState<Player | null>(null)
  const colWidths = useColumnWidths(WIDTHS_KEY)
  const fixedTable = colWidths.tableProps(COLUMNS)
  const { hidden, toggle, isHidden, hiddenList } = useHiddenColumns(HIDDEN_KEY, COLUMNS)

  const [reloads, setReloads] = useState(0)
  // sauvegarde relue (cache vidé) : les équipes sont relues, les anciennes restent affichées en attendant
  useEffect(() => onScoutingChange(() => {
    setLoading(true)
    setReloads((n) => n + 1)
  }), [])
  useEffect(() => {
    if (!savePath || !cacheKey) return
    const cached = getCachedYouth<YouthRow[]>(cacheKey)
    if (cached) return
    let cancelled = false
    ;(async () => {
      try {
        const summary = await scanSave(savePath)
        const saveClub = pickSaveClub(summary, activeClub.name, saveClubId)
        if (!saveClub) throw new Error('club introuvable dans la sauvegarde')
        const today = summary.gameDate ?? todayGameDate()
        const youth = await saveYouth(savePath, saveClub.id)
        if (cancelled) return
        const labels = youthTeamLabels(youth, today, (FM_NATIONS[saveClub.nation] ?? '').startsWith('gb-'))
        const computed = youth.map((y, i) => {
          const label = labels[i]
          const player = asPlayer(y, i, label, today)
          return { team: label, subject: saveSubject(y), player, best: rolesForPlayer(player, bestRoles)[0] ?? null }
        })
        setCachedYouth(cacheKey, computed)
        setRows(computed)
        // instantané des jeunes : leur progression se suit dans l'historique
        const date = historyDate(today)
        recordHistory(activeClub.id, youth.map((y, i) => ({
          subject: computed[i].subject, playerId: null, gameDate: date, data: snapshotFromSave(y, today, computed[i].team),
        }))).catch((e) => console.warn('Historique des jeunes', e))
      } catch (e) {
        if (cancelled) return
        toast.error(t.youth.readFailed(String(e)))
        setRows([])
      } finally {
        if (!cancelled) setLoading(false)
      }
    })()
    return () => { cancelled = true }
  }, [savePath, saveClubId, cacheKey, bestRoles, t, reloads]) // eslint-disable-line react-hooks/exhaustive-deps
  const reload = () => {
    if (cacheKey) clearYouthCache(cacheKey)
    setLoading(true)
    setReloads((n) => n + 1)
  }
  const teams = useMemo(() => [...new Set((rows ?? []).map((r) => r.team))], [rows])
  // équipe retenue disparue après une relecture (catégorie d'âge qui change) : toutes les équipes
  const team = teams.includes(savedTeam) ? savedTeam : 'all'
  const shown = useMemo(() => {
    const valueOf = (r: YouthRow, key: YouthSortKey): number | string | null | undefined => {
      switch (key) {
        case 'name': return r.player.name
        case 'team': return r.team
        case 'age': return r.player.age
        case 'positions': return playedPositions(r.player).map(([pos]) => t.positions[pos]).join(', ')
        case 'contractEnd': return r.player.contractEnd
        case 'ca': return r.player.ca ?? null
        case 'pa': return r.player.pa ?? null
        case 'avgRating': return r.player.avgRating ?? null
        case 'minutes': return r.player.minutes ?? null
        case 'rating': return r.best?.rating.rated ? r.best.rating.score : null
      }
    }
    return (rows ?? [])
      .filter((r) => team === 'all' || r.team === team)
      .sort((a, b) => compareNullable(valueOf(a, sort.key), valueOf(b, sort.key), sort.desc, lang)
        || compareNullable(a.player.name, b.player.name, false, lang))
  }, [rows, team, sort, lang, t])

  if (!savePath) {
    return (
      <div className="flex h-full flex-col">
        <PageHeader title={t.youth.title} />
        <EmptyState message={t.youth.noSave} />
      </div>
    )
  }

  const labelOf = (id: string): string => ({
    name: t.fmImport.nameCol, team: t.youth.team, age: t.squad.col.age, positions: t.squad.col.positions,
    contractEnd: t.player.contractEnd, ca: t.squad.col.ca, pa: t.squad.col.pa, avgRating: t.rating.avgShort, minutes: t.squad.col.minutes, rating: t.scouting.bestRating,
  })[id as YouthSortKey]
  const hiddenColumns = hiddenList(labelOf)
  const shownCount = COLUMNS.length - hidden.length
  const th = (label: string, key: YouthSortKey, opts: { right?: boolean; title?: string } = {}) => {
    const active = sort.key === key
    return (
      <ReorderableTh columnId={key} colWidths={colWidths} resizeOnly
        onHide={shownCount > 1 ? () => toggle(key, false) : undefined}
        hiddenColumns={hiddenColumns}
        onShow={(id) => toggle(id, true)}
        title={opts.title}
        aria-sort={active ? (sort.desc ? 'descending' : 'ascending') : 'none'}
        onClick={() => setSort((cur) => toggleSort(cur, key, youthDefaultDesc))}
        className={cn(
          'cursor-pointer bg-surface-sunken px-2.5 py-2 select-none hover:text-foreground',
          opts.right ? 'text-right' : 'text-left',
          active && 'text-info-text',
          isHidden(key) && 'hidden',
        )}
      >
        <span className={cn('inline-flex items-center gap-1', opts.right && 'flex-row-reverse')}>
          {label}
          {active && (sort.desc
            ? <ArrowDownIcon className="size-3 shrink-0 text-primary" />
            : <ArrowUpIcon className="size-3 shrink-0 text-primary" />)}
        </span>
      </ReorderableTh>
    )
  }
  const cellWidth = (id: YouthSortKey) => cn(colWidths.widthOf(id) && 'overflow-hidden text-ellipsis', isHidden(id) && 'hidden')

  return (
    <div className="flex h-full flex-col">
      <PageHeader title={t.youth.title} count={rows ? t.youth.count(shown.length) : undefined}
        actions={(
          <Button variant="outline" size="sm" className="h-8" onClick={reload} disabled={loading}>
            {loading ? <Loader2Icon className="animate-spin" /> : <RefreshCwIcon />}{t.youth.reload}
          </Button>
        )}>
        <ToggleGroup type="single" variant="outline" size="sm" value={team}
          onValueChange={(v) => { if (v) setTeam(v) }}>
          <ToggleGroupItem value="all" title={t.youth.hint}>{t.youth.all}</ToggleGroupItem>
          {teams.map((x) => <ToggleGroupItem key={x} value={x} title={t.youth.teamTitle(x)}>{x}</ToggleGroupItem>)}
        </ToggleGroup>
      </PageHeader>

      {rows === null ? (
        <div className="flex items-center gap-2 p-6 text-muted-foreground"><Loader2Icon className="size-4 animate-spin" />{t.common.loading}</div>
      ) : rows.length === 0 ? (
        <EmptyState message={t.youth.empty} />
      ) : (
        <div className="relative flex min-h-0 flex-1 flex-col xl:flex-row">
          <div className="min-w-0 flex-1 overflow-auto">
            <table {...fixedTable} className={cn('w-full text-[13px]', fixedTable.className)}>
              <thead className="sticky top-0 z-10 bg-surface-sunken text-left text-[10.5px] font-semibold tracking-wider text-subtlest uppercase shadow-[0_1px_0_0_var(--color-border-strong)]">
                <tr className="border-b border-border-strong">
                  {th(t.fmImport.nameCol, 'name')}
                  {th(t.youth.team, 'team')}
                  {th(t.squad.col.age, 'age', { right: true })}
                  {th(t.squad.col.positions, 'positions')}
                  {th(t.player.contractEnd, 'contractEnd')}
                  {th(t.squad.col.ca, 'ca', { right: true, title: t.player.ca })}
                  {th(t.squad.col.pa, 'pa', { right: true, title: t.player.pa })}
                  {th(t.rating.avgShort, 'avgRating', { right: true })}
                  {th(t.squad.col.minutes, 'minutes', { right: true })}
                  {th(t.scouting.bestRating, 'rating', { right: true })}
                </tr>
              </thead>
              <tbody>
                {shown.map(({ player: p, team: label, best }) => (
                  <tr key={p.id} onClick={() => setSelected(p)}
                    tabIndex={0}
                    onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setSelected(p) } }}
                    className={cn('cursor-pointer border-b border-border-strong/50 transition-colors hover:bg-secondary/65', selected?.id === p.id && 'bg-info-soft/60 shadow-[inset_3px_0_0_var(--color-primary)]')}>
                    <td className={cn('px-2.5 py-1.5 font-medium', cellWidth('name'))}>
                      <span className="inline-flex items-center gap-1.5">{p.nationality && <Flag code={p.nationality} />}{p.name}</span>
                    </td>
                    <td className={cn('px-2.5 py-1.5 text-slate-300', cellWidth('team'))}>{label}</td>
                    <td className={cn('px-2.5 py-1.5 text-right tabular-nums', cellWidth('age'))}>{p.age}</td>
                    <td className={cn('px-2.5 py-1.5', cellWidth('positions'))}>
                      <span className="inline-flex gap-1">{playedPositions(p).map(([pos, v]) => <PositionChip key={pos} position={pos} familiarity={v} />)}</span>
                    </td>
                    <td className={cn('px-2.5 py-1.5 tabular-nums text-slate-300', cellWidth('contractEnd'))}>{p.contractEnd ?? '–'}</td>
                    <td className={cn('px-2.5 py-1.5 text-right', cellWidth('ca'))}><Ability value={p.ca} kind="ca" className="text-xs" /></td>
                    <td className={cn('px-2.5 py-1.5 text-right', cellWidth('pa'))}><Ability value={p.pa} kind="pa" className="text-xs" /></td>
                    <td className={cn('px-2.5 py-1.5 text-right', cellWidth('avgRating'))}><AvgRating value={p.avgRating ?? null} matches={p.ratedMatches ?? 0} className="text-xs" /></td>
                    <td className={cn('px-2.5 py-1.5 text-right tabular-nums', cellWidth('minutes'))}>{p.minutes ? p.minutes.toLocaleString(lang) : '–'}</td>
                    <td className={cn('px-2.5 py-1.5', cellWidth('rating'))}>
                      {best && (
                        <span className="flex items-center justify-end gap-2">
                          <span className="max-w-40 truncate text-[11px] text-muted-foreground">{roleName(best.role)}</span>
                          <RatingBadge rating={best.rating} size="sm" />
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <DetailPane open={!!selected} onClose={() => setSelected(null)} closeLabel={t.common.close} resizeLabel={t.common.resizePane}>
            {selected && <PlayerDetail player={selected} roles={bestRoles} onCompare={setComparing}
              extra={selectedHistory.length > 1 ? <div><SectionTitle>{t.history.tab}</SectionTitle><HistoryPanel history={selectedHistory} roles={bestRoles} compact /></div> : undefined} />}
          </DetailPane>
        </div>
      )}
      {comparing && <CompareDialog first={comparing} source="club" onClose={() => setComparing(null)} />}
    </div>
  )
}
