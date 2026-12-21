import { open } from '@tauri-apps/plugin-dialog'
import { ArrowDownIcon, ArrowUpIcon, ChevronsUpDownIcon, FolderOpenIcon, Loader2Icon } from 'lucide-react'
import { useMemo, useState } from 'react'
import { toast } from 'sonner'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { ReorderableTh } from '@/components/ReorderableColumns'
import { LoanBadge, PositionChip } from '@/components/chips'
import { Flag } from '@/components/Nationality'
import { refreshScouting, savePlayers, saveStamp, scanSave } from '@/data/fmSave'
import {
  FM_NATIONS, isoDate, pickSaveClub, planSaveImport, SAVE_POSITIONS, todayGameDate, type SaveClub, type SavePlayer, type SaveSummary,
} from '@/domain/fmSave'
import { normalizeText } from '@/domain/photoMatch'
import type { Position } from '@/domain/positions'
import { normalizeSavePath } from '@/domain/saves'
import { recordSaveImport, type ImportedPlayer } from '@/lib/history'
import { lastSavePath, setSaveStamp } from '@/lib/saveLink'
import { useColumnWidths } from '@/lib/useColumnWidths'
import { useHiddenColumns } from '@/lib/useHiddenColumns'
import { useI18n } from '@/i18n'
import { useStore } from '@/store'

/** Clubs affichés au plus dans la liste (il y en a plusieurs milliers). */
const MAX_CLUBS = 60


function ClubPicker({ clubs, value, onChange }: { clubs: SaveClub[]; value: number | null; onChange: (id: number) => void }) {
  const { t } = useI18n()
  const [open, setOpen] = useState(false)
  const [search, setSearch] = useState('')
  const current = clubs.find((c) => c.id === value)
  const shown = useMemo(() => {
    const q = normalizeText(search)
    const list = q ? clubs.filter((c) => normalizeText(`${c.shortName} ${c.name}`).includes(q)) : clubs
    return list.slice(0, MAX_CLUBS)
  }, [clubs, search])

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button type="button"
          className="flex h-8 w-72 min-w-0 items-center gap-2 rounded-md border border-input bg-transparent px-3 text-left text-sm shadow-xs outline-none hover:bg-secondary/40 focus-visible:ring-2 focus-visible:ring-ring/50 dark:bg-input/30">
          {current ? (
            <span className="flex min-w-0 flex-1 items-center gap-1.5">
              {FM_NATIONS[current.nation] && <Flag code={FM_NATIONS[current.nation]} />}
              <span className="truncate">{current.shortName || current.name}</span>
            </span>
          ) : <span className="flex-1 text-muted-foreground">{t.fmSave.chooseClub}</span>}
          <ChevronsUpDownIcon className="size-3.5 shrink-0 opacity-50" />
        </button>
      </PopoverTrigger>
      <PopoverContent className="w-80 p-0" align="start">
        <Command shouldFilter={false}>
          <CommandInput placeholder={t.fmSave.searchClub} value={search} onValueChange={setSearch} />
          <CommandList className="max-h-80">
            <CommandEmpty>{t.fmSave.noClub}</CommandEmpty>
            <CommandGroup>
              {shown.map((c) => (
                <CommandItem key={c.id} value={String(c.id)} data-checked={c.id === value}
                  onSelect={() => { onChange(c.id); setOpen(false) }}>
                  {FM_NATIONS[c.nation] && <Flag code={FM_NATIONS[c.nation]} />}
                  <span className="truncate">{c.shortName || c.name}</span>
                  <span className="ml-auto text-xs text-muted-foreground tabular-nums">{c.players}</span>
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  )
}

/** Postes joués (Compétent et plus), du meilleur au moins bon. */
function mainPositions(p: SavePlayer) {
  return SAVE_POSITIONS
    .map((pos, i) => ({ pos, v: p.positions[i] }))
    .filter((x): x is { pos: Position; v: number } => x.pos !== null && x.v >= 14)
    .sort((a, b) => b.v - a.v)
    .slice(0, 3)
}

type SortKey = 'state' | 'name' | 'age' | 'positions' | 'foot' | 'contractEnd' | 'wage' | 'minutes' | 'loan'

const DESC_BY_DEFAULT: ReadonlySet<SortKey> = new Set(['age', 'wage', 'minutes'])

const WIDTHS_KEY = 'fmSaveImport.columnWidths'
const HIDDEN_KEY = 'fmSaveImport.hiddenColumns'
const COLUMNS: readonly SortKey[] = ['state', 'name', 'age', 'positions', 'foot', 'contractEnd', 'wage', 'minutes', 'loan']

/** Compare deux valeurs en plaçant toujours les valeurs nulles ou vides en dernier. */
function compareNullable(a: string | number | null | undefined, b: string | number | null | undefined, desc: boolean): number {
  const aEmpty = a === null || a === undefined || a === '' || (typeof a === 'number' && Number.isNaN(a))
  const bEmpty = b === null || b === undefined || b === '' || (typeof b === 'number' && Number.isNaN(b))
  if (aEmpty && bEmpty) return 0
  if (aEmpty) return 1
  if (bEmpty) return -1
  const cmp = typeof a === 'string' && typeof b === 'string'
    ? a.localeCompare(b)
    : Number(a) - Number(b)
  return desc ? -cmp : cmp
}

export function FmSaveImportDialog({ onClose }: { onClose: () => void }) {
  const { t, lang } = useI18n()
  const { players, activeClub, activeSave, linkClubToSave, savePlayers: storePlayers, shortlist, recordHistory, unshortlist } = useStore()
  const [path, setPath] = useState<string | null>(null)
  const [summary, setSummary] = useState<SaveSummary | null>(null)
  const [clubId, setClubId] = useState<number | null>(null)
  const [read, setRead] = useState<SavePlayer[]>([])
  const [busy, setBusy] = useState<'scan' | 'players' | null>(null)
  const [applying, setApplying] = useState(false)
  const [sort, setSort] = useState<SortKey | null>(null)
  const [desc, setDesc] = useState(false)
  const colWidths = useColumnWidths(WIDTHS_KEY)
  const fixedTable = colWidths.tableProps(COLUMNS)
  const { hidden, toggle, isHidden, hiddenList } = useHiddenColumns(HIDDEN_KEY, COLUMNS)

  const pick = async () => {
    const picked = await open({
      title: t.fmSave.pickTitle,
      defaultPath: activeSave?.path ?? lastSavePath(),
      filters: [{ name: 'Football Manager', extensions: ['fm'] }],
    })
    if (typeof picked !== 'string') return
    setPath(picked)
    setSummary(null)
    setRead([])
    setBusy('scan')
    try {
      const s = await scanSave(picked)
      setSummary(s)
      // club retenu au dernier import, seulement pour la même partie (les identifiants changent d'une partie à l'autre)
      const sameSave = activeSave !== null && normalizeSavePath(activeSave.path) === normalizeSavePath(picked)
      const id = (pickSaveClub(s, activeClub.name, sameSave ? activeClub.saveClubId : null) ?? s.clubs[0])?.id
      if (id !== undefined) await loadClub(picked, id)
    } catch (e) {
      toast.error(t.fmSave.readError(String(e)))
    } finally {
      setBusy(null)
    }
  }

  const loadClub = async (file: string, id: number) => {
    setClubId(id)
    setBusy('players')
    try {
      setRead(await savePlayers(file, id))
    } catch (e) {
      setRead([])
      toast.error(t.fmSave.readError(String(e)))
    } finally {
      setBusy(null)
    }
  }

  const today = useMemo(() => summary?.gameDate ?? todayGameDate(), [summary])
  const plan = useMemo(() => planSaveImport(read, players, activeClub, today), [read, players, activeClub, today])

  // Conserve l'indice d'origine de chaque action pour ne jamais confondre l'ordre d'affichage et l'identité des lignes.
  const sortedActions = useMemo(() => {
    const indexed = plan.actions.map((action, origIdx) => ({
      action,
      origIdx,
      positions: mainPositions(action.source),
    }))
    if (!sort) return indexed
    const valueOf = (row: (typeof indexed)[number]): string | number | null => {
      const a = row.action
      const p = a.player
      switch (sort) {
        case 'state': return t.fmImport.state[a.kind]
        case 'name': return a.source.name || null
        case 'age': return p.age > 0 ? p.age : null
        case 'positions': return row.positions.map((x) => t.positions[x.pos]).join(', ') || null
        case 'foot': return t.foot[p.foot] || null
        case 'contractEnd': return p.contractEnd || null
        case 'wage': return p.wage ?? null
        case 'minutes': return p.minutes ?? null
        case 'loan': return p.onLoan ? (p.club || t.player.onLoan) : null
      }
    }
    return [...indexed].sort((a, b) => compareNullable(valueOf(a), valueOf(b), desc) || a.origIdx - b.origIdx)
  }, [plan.actions, sort, desc, t])

  const sortBy = (key: SortKey) => {
    if (sort === key) setDesc((d) => !d)
    else {
      setSort(key)
      setDesc(DESC_BY_DEFAULT.has(key))
    }
  }

  const labelOf = (id: string): string => ({
    state: t.squad.col.status, name: t.fmImport.nameCol, age: t.squad.col.age, positions: t.squad.col.positions,
    foot: t.player.foot, contractEnd: t.player.contractEnd, wage: t.player.wage, minutes: t.squad.col.minutes, loan: t.player.onLoan,
  })[id as SortKey]
  const hiddenColumns = hiddenList(labelOf)
  const shownCount = COLUMNS.length - hidden.length
  const th = (key: SortKey, label: string, right = false) => {
    const active = sort === key
    return (
      <ReorderableTh columnId={key} colWidths={colWidths} resizeOnly
        onHide={shownCount > 1 ? () => toggle(key, false) : undefined}
        hiddenColumns={hiddenColumns}
        onShow={(id) => toggle(id, true)}
        onClick={() => sortBy(key)} aria-sort={active ? (desc ? 'descending' : 'ascending') : 'none'}
        className={cn('cursor-pointer px-2 py-1.5 select-none hover:text-foreground', right && 'text-right', active && 'text-info-text', isHidden(key) && 'hidden')}>
        <span className={cn('inline-flex items-center gap-1', right && 'flex-row-reverse')}>
          {label}
          {active && (desc
            ? <ArrowDownIcon className="size-3 shrink-0 text-primary" />
            : <ArrowUpIcon className="size-3 shrink-0 text-primary" />)}
        </span>
      </ReorderableTh>
    )
  }
  const cellWidth = (id: SortKey) => cn(colWidths.widthOf(id) && 'overflow-hidden text-ellipsis', isHidden(id) && 'hidden')

  const apply = async () => {
    setApplying(true)
    try {
      let created = 0
      let updated = 0
      const saved = await storePlayers(plan.actions.map((a) => a.player))
      const imported: ImportedPlayer[] = plan.actions.map((a, i) => ({ source: a.source, playerId: saved[i].id }))
      for (const a of plan.actions) {
        if (a.kind === 'create') created++
        else updated++
      }
      toast.success(t.fmImport.done(created, updated))
      const record = (withScouting: boolean, saveId: number | null) => recordSaveImport({
        clubId: activeClub.id, saveId, clubName: activeClub.name, gameDate: today, imported, shortlist, withScouting, recordHistory, unshortlist,
      })
      if (path) {
        // le club de l'appli est désormais lié à cette sauvegarde (Réglages › Rafraîchir), et la base de scouting suit
        const linked = await linkClubToSave(activeClub.id, path, clubId)
        saveStamp(path).then((s) => s && setSaveStamp(linked.id, path, s)).catch(() => undefined)
        refreshScouting(path, { saveId: linked.id, clubId: activeClub.id })
          .then(() => record(true, linked.id), (e) => { console.warn('Base de scouting', e); return record(false, linked.id) })
          .catch((e) => console.warn('Historique', e))
      } else {
        record(false, activeClub.saveId ?? null).catch((e) => console.warn('Historique', e))
      }
      onClose()
    } catch (e) {
      toast.error(String(e))
      setApplying(false)
    }
  }

  const gameDate = summary?.gameDate
    ? new Date(`${isoDate(summary.gameDate)}T00:00:00`).toLocaleDateString(lang, { day: 'numeric', month: 'long', year: 'numeric' })
    : null

  return (
    <Dialog open onOpenChange={(o) => !o && !applying && onClose()}>
      <DialogContent className="flex max-h-[92vh] flex-col gap-0 overflow-hidden p-0 sm:max-w-5xl">
        <div className="border-b border-border px-5 py-3.5">
          <DialogTitle className="text-lg font-semibold">{t.fmSave.title}</DialogTitle>
        </div>

        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-5">
          <p className="text-sm text-slate-300">{t.fmSave.intro}</p>
          <div className="flex flex-wrap items-center gap-3 text-sm">
            <Button variant="outline" size="sm" onClick={() => void pick()} disabled={busy !== null || applying}>
              <FolderOpenIcon />{t.fmSave.pick}
            </Button>
            {path && <span className="min-w-0 truncate text-xs text-muted-foreground" title={path}>{path.split(/[\\/]/).pop()}</span>}
            {busy && (
              <span className="inline-flex items-center gap-2 text-muted-foreground">
                <Loader2Icon className="size-4 animate-spin" />{busy === 'scan' ? t.fmSave.reading : t.fmSave.loadingPlayers}
              </span>
            )}
          </div>

          {summary && (
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
              <span className="text-muted-foreground">{t.fmSave.info(summary.manager, gameDate, summary.totalPlayers)}</span>
              <div className="flex items-center gap-2">
                <span className="text-muted-foreground">{t.fmSave.club}</span>
                <ClubPicker clubs={summary.clubs} value={clubId} onChange={(id) => path && void loadClub(path, id)} />
              </div>
            </div>
          )}

          {plan.actions.length > 0 && (
            <>
              <div className="overflow-x-auto rounded-md border border-border">
                <table {...fixedTable} className={cn('w-full text-[13px]', fixedTable.className)}>
                  <thead className="bg-surface-sunken text-left text-xs text-muted-foreground">
                    <tr>
                      {th('state', t.squad.col.status)}
                      {th('name', t.fmImport.nameCol)}
                      {th('age', t.squad.col.age)}
                      {th('positions', t.squad.col.positions)}
                      {th('foot', t.player.foot)}
                      {th('contractEnd', t.player.contractEnd)}
                      {th('wage', t.player.wage, true)}
                      {th('minutes', t.squad.col.minutes, true)}
                      {th('loan', t.player.onLoan)}
                    </tr>
                  </thead>
                  <tbody>
                    {sortedActions.map(({ action: a, origIdx, positions }) => {
                      const p = a.player
                      return (
                        <tr key={origIdx} className="odd:bg-secondary/20">
                          <td className={cn('px-2 py-1', cellWidth('state'))}>
                            <span className={cn('rounded px-1.5 py-0.5 text-[11px] font-medium',
                              a.kind === 'create' ? 'bg-emerald-500/15 text-emerald-300' : 'bg-sky-500/15 text-sky-300')}>
                              {t.fmImport.state[a.kind]}
                            </span>
                          </td>
                          <td className={cn('px-2 py-1 font-medium', cellWidth('name'))}>
                            <span className="inline-flex items-center gap-1.5">
                              {p.nationality && <Flag code={p.nationality} />}{a.source.name}
                            </span>
                          </td>
                          <td className={cn('px-2 py-1 tabular-nums', cellWidth('age'))}>{p.age}</td>
                          <td className={cn('px-2 py-1', cellWidth('positions'))}>
                            <span className="inline-flex gap-1">
                              {positions.map((x) => <PositionChip key={x.pos} position={x.pos} familiarity={x.v} />)}
                            </span>
                          </td>
                          <td className={cn('px-2 py-1', cellWidth('foot'))}>{t.foot[p.foot]}</td>
                          <td className={cn('px-2 py-1 tabular-nums', cellWidth('contractEnd'))}>{p.contractEnd ?? '–'}</td>
                          <td className={cn('px-2 py-1 text-right tabular-nums', cellWidth('wage'))}>{p.wage?.toLocaleString(lang) ?? '–'}</td>
                          <td className={cn('px-2 py-1 text-right tabular-nums', cellWidth('minutes'))}>{p.minutes ? p.minutes.toLocaleString(lang) : '–'}</td>
                          <td className={cn('px-2 py-1', cellWidth('loan'))}>{p.onLoan && <LoanBadge club={p.club} />}</td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
              <div className="space-y-1 text-xs text-muted-foreground">
                {plan.missing.length > 0 && <p>{t.fmSave.missing(plan.missing.length)}</p>}
                <p>{t.fmSave.keptHint}</p>
              </div>
            </>
          )}
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-border px-5 py-3">
          <Button variant="ghost" onClick={onClose} disabled={applying}>{t.common.cancel}</Button>
          <Button onClick={() => void apply()} disabled={applying || busy !== null || plan.actions.length === 0}>
            {applying ? t.fmImport.applying : t.fmImport.apply(plan.actions.length)}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
