import { open } from '@tauri-apps/plugin-dialog'
import { readFile } from '@tauri-apps/plugin-fs'
import { AlertTriangleIcon, ArrowDownIcon, ArrowUpIcon, ImageIcon, Loader2Icon, XIcon } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { toast } from 'sonner'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { ReorderableTh } from '@/components/ReorderableColumns'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { bytesToBase64, CAPTURE_SHORTCUT_LABEL, decodePng, ocrPng, onScreenCapture, setCaptureHotkey } from '@/data/fmScreen'
import { readAttributeCapture, type AttributeRow } from '@/domain/screen/attributes'
import { isIdentityCapture, readIdentityCapture, type IdentityRow, type OcrWord } from '@/domain/screen/identity'
import { buildSquad, clubsRead, managedClubName, planImport } from '@/domain/screen/squadImport'
import { useColumnWidths } from '@/lib/useColumnWidths'
import { useHiddenColumns } from '@/lib/useHiddenColumns'
import { useI18n } from '@/i18n'
import { useStore } from '@/store'

type Kind = 'identity' | 'attributes' | 'unknown'
type SortKey = 'state' | 'name' | 'age' | 'foot' | 'wage' | 'value' | 'contractEnd' | 'warnings'

const DESC_BY_DEFAULT: ReadonlySet<SortKey> = new Set(['age', 'wage', 'value', 'warnings'])

const WIDTHS_KEY = 'fmImport.columnWidths'
const HIDDEN_KEY = 'fmImport.hiddenColumns'
const COLUMNS: readonly SortKey[] = ['state', 'name', 'age', 'foot', 'wage', 'value', 'contractEnd', 'warnings']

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

interface Shot {
  id: number
  label: string
  kind: Kind
  identity: IdentityRow[]
  attributes: AttributeRow[]
}

let nextId = 1

/** Lit une capture (pixels + textes) et la range selon ce qu'elle montre. */
async function analyse(label: string, pngBase64: string, words?: OcrWord[]): Promise<Shot> {
  const bitmap = await decodePng(pngBase64)
  const text = words ?? (await ocrPng(pngBase64))
  if (isIdentityCapture(text)) {
    const r = readIdentityCapture(bitmap, text)
    return { id: nextId++, label, kind: r.rows.length ? 'identity' : 'unknown', identity: r.rows, attributes: [] }
  }
  const rows = readAttributeCapture(bitmap)
  return { id: nextId++, label, kind: rows.length ? 'attributes' : 'unknown', identity: [], attributes: rows }
}

export function FmImportDialog({ onClose }: { onClose: () => void }) {
  const { t } = useI18n()
  const { players, activeClub, savePlayers } = useStore()
  const [shots, setShots] = useState<Shot[]>([])
  const [busy, setBusy] = useState(false)
  const [applying, setApplying] = useState(false)
  const [club, setClub] = useState<string | null>(null)
  const [sort, setSort] = useState<SortKey | null>(null)
  const [desc, setDesc] = useState(false)
  const colWidths = useColumnWidths(WIDTHS_KEY)
  const fixedTable = colWidths.tableProps(COLUMNS)
  const { hidden, toggle, isHidden, hiddenList } = useHiddenColumns(HIDDEN_KEY, COLUMNS)
  const counter = useRef(1)

  const add = useCallback(async (label: string, png: string, words?: OcrWord[]) => {
    setBusy(true)
    try {
      const shot = await analyse(label, png, words)
      if (shot.kind === 'unknown') toast.warning(`${label} : ${t.fmImport.unknownHint}`)
      setShots((s) => [...s, shot])
    } catch (e) {
      toast.error(t.fmImport.readError(String(e)))
    } finally {
      setBusy(false)
    }
  }, [t])

  // Raccourci global : actif seulement pendant que la boîte est ouverte.
  useEffect(() => {
    let off: (() => void) | undefined
    let cancelled = false
    onScreenCapture(
      (c) => void add(`FM27 #${counter.current++}`, c.png, c.words),
      (m) => toast.error(t.fmImport.captureError(m)),
    )
      .then((un) => {
        if (cancelled) un()
        else off = un
      })
      .catch((e) => toast.error(String(e)))
    setCaptureHotkey(true).catch((e) => toast.error(t.fmImport.captureError(String(e))))
    return () => {
      cancelled = true
      off?.()
      setCaptureHotkey(false).catch(() => {})
    }
  }, [add, t])

  const addFiles = async () => {
    const picked = await open({ multiple: true, title: t.fmImport.pickTitle, filters: [{ name: 'PNG', extensions: ['png'] }] })
    if (!picked) return
    for (const path of Array.isArray(picked) ? picked : [picked]) {
      const bytes = await readFile(path)
      await add(path.split(/[\\/]/).pop() ?? path, bytesToBase64(bytes))
    }
  }

  const read = useMemo(
    () => buildSquad(shots.flatMap((s) => s.identity), shots.flatMap((s) => s.attributes)),
    [shots],
  )
  const clubs = useMemo(() => clubsRead(read.players), [read])
  const chosenClub = club ?? managedClubName(read.players)
  const plan = useMemo(() => planImport(read, players, activeClub, chosenClub), [read, players, activeClub, chosenClub])

  // Conserve l'indice d'origine de chaque action pour ne jamais confondre l'ordre d'affichage et l'identité des lignes.
  const sortedActions = useMemo(() => {
    const indexed = plan.actions.map((action, origIdx) => ({ action, origIdx }))
    if (!sort) return indexed
    const valueOf = (a: (typeof plan.actions)[number]): string | number | null => {
      const p = a.player
      switch (sort) {
        case 'state': return t.fmImport.state[a.kind]
        case 'name': return p.name || null
        case 'age': return p.age > 0 ? p.age : null
        case 'foot': return t.foot[p.foot] || null
        case 'wage': return p.wage ?? null
        case 'value': return p.value ?? null
        case 'contractEnd': return p.contractEnd || null
        case 'warnings': return a.read.warnings.length > 0 ? a.read.warnings.length : null
      }
    }
    return [...indexed].sort((a, b) => compareNullable(valueOf(a.action), valueOf(b.action), desc) || a.origIdx - b.origIdx)
  }, [plan.actions, sort, desc, t])

  const sortBy = (key: SortKey) => {
    if (sort === key) setDesc((d) => !d)
    else {
      setSort(key)
      setDesc(DESC_BY_DEFAULT.has(key))
    }
  }

  const labelOf = (id: string): string => ({
    state: t.squad.col.status, name: t.fmImport.nameCol, age: t.squad.col.age, foot: t.player.foot,
    wage: t.player.wage, value: t.player.value, contractEnd: t.player.contractEnd, warnings: t.fmImport.warningsCol,
  })[id as SortKey]
  const hiddenColumns = hiddenList(labelOf)
  const shownCount = COLUMNS.length - hidden.length
  const th = (key: SortKey, label: ReactNode, className?: string) => {
    const active = sort === key
    return (
      <ReorderableTh columnId={key} colWidths={colWidths} resizeOnly
        onHide={shownCount > 1 ? () => toggle(key, false) : undefined}
        hiddenColumns={hiddenColumns}
        onShow={(id) => toggle(id, true)}
        onClick={() => sortBy(key)} aria-sort={active ? (desc ? 'descending' : 'ascending') : 'none'}
        className={cn('cursor-pointer px-2 py-1.5 select-none hover:text-foreground', active && 'text-info-text', className, isHidden(key) && 'hidden')}>
        <span className="inline-flex items-center gap-1">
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
      await savePlayers(plan.actions.map((a) => a.player))
      for (const a of plan.actions) {
        if (a.kind === 'create') created++
        else updated++
      }
      toast.success(t.fmImport.done(created, updated))
      onClose()
    } catch (e) {
      toast.error(String(e))
      setApplying(false)
    }
  }

  const withAttrs = read.players.filter((p) => p.attributes).length

  return (
    <Dialog open onOpenChange={(o) => !o && !applying && onClose()}>
      <DialogContent className="flex max-h-[92vh] flex-col gap-0 overflow-hidden p-0 sm:max-w-5xl">
        <div className="border-b border-border px-5 py-3.5">
          <DialogTitle className="text-lg font-semibold">{t.fmImport.title}</DialogTitle>
        </div>

        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-5">
          <p className="text-sm text-slate-300">{t.fmImport.intro}</p>
          <div className="flex flex-wrap items-center gap-3 text-sm">
            <span className="text-muted-foreground">{t.fmImport.shortcut}</span>
            <kbd className="rounded border border-border bg-secondary px-2 py-0.5 font-mono text-xs">{CAPTURE_SHORTCUT_LABEL}</kbd>
            <Button variant="outline" size="sm" onClick={() => void addFiles()} disabled={busy}>
              <ImageIcon />{t.fmImport.addFiles}
            </Button>
            {busy && <Loader2Icon className="size-4 animate-spin text-muted-foreground" />}
          </div>

          {shots.length === 0 ? (
            <p className="rounded-md border border-dashed border-border p-4 text-sm text-muted-foreground">{t.fmImport.noCaptures}</p>
          ) : (
            <ul className="flex flex-wrap gap-2">
              {shots.map((s) => (
                <li key={s.id}
                  className={cn('flex items-center gap-2 rounded-md border px-2.5 py-1 text-xs',
                    s.kind === 'unknown' ? 'border-amber-500/50 text-amber-300' : 'border-border text-slate-300')}>
                  <span className="font-medium">{s.label}</span>
                  <span className="text-muted-foreground">
                    {t.fmImport.kind[s.kind]}{s.kind !== 'unknown' && ` · ${t.fmImport.rows(Math.max(s.identity.length, s.attributes.length))}`}
                  </span>
                  <button type="button" aria-label={t.fmImport.remove} title={t.fmImport.remove}
                    className="text-muted-foreground hover:text-slate-100"
                    onClick={() => setShots((all) => all.filter((x) => x.id !== s.id))}>
                    <XIcon className="size-3.5" />
                  </button>
                </li>
              ))}
            </ul>
          )}

          {read.players.length > 0 && (
            <>
              <div className="flex flex-wrap items-center gap-3 text-sm">
                <span className="font-medium">{t.fmImport.summary(read.players.length, withAttrs)}</span>
                {clubs.length > 1 && (
                  <div className="flex items-center gap-2">
                    <span className="text-muted-foreground">{t.fmImport.club}</span>
                    <Select value={chosenClub} onValueChange={setClub}>
                      <SelectTrigger size="sm" className="h-8 w-56"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        {clubs.map((c) => <SelectItem key={c.name} value={c.name}>{c.name} ({c.count})</SelectItem>)}
                      </SelectContent>
                    </Select>
                  </div>
                )}
              </div>

              <div className="overflow-x-auto rounded-md border border-border">
                <table {...fixedTable} className={cn('w-full text-[13px]', fixedTable.className)}>
                  <thead className="bg-surface-sunken text-left text-xs text-muted-foreground">
                    <tr>
                      {th('state', t.squad.col.status)}
                      {th('name', t.fmImport.nameCol)}
                      {th('age', t.squad.col.age)}
                      {th('foot', t.player.foot)}
                      {th('wage', t.player.wage)}
                      {th('value', t.player.value)}
                      {th('contractEnd', t.player.contractEnd)}
                      {th('warnings', <AlertTriangleIcon className="size-3.5" />)}
                    </tr>
                  </thead>
                  <tbody>
                    {sortedActions.map(({ action: a, origIdx }) => {
                      const p = a.player
                      return (
                        <tr key={origIdx} className="odd:bg-secondary/20">
                          <td className={cn('px-2 py-1', cellWidth('state'))}>
                            <span className={cn('rounded px-1.5 py-0.5 text-[11px] font-medium',
                              a.kind === 'create' ? 'bg-emerald-500/15 text-emerald-300' : 'bg-sky-500/15 text-sky-300')}>
                              {t.fmImport.state[a.kind]}
                            </span>
                          </td>
                          <td className={cn('px-2 py-1 font-medium', cellWidth('name'))}>{p.name}</td>
                          <td className={cn('px-2 py-1 tabular-nums', cellWidth('age'))}>{p.age}</td>
                          <td className={cn('px-2 py-1', cellWidth('foot'))}>{t.foot[p.foot]}</td>
                          <td className={cn('px-2 py-1 tabular-nums', cellWidth('wage'))}>{p.wage?.toLocaleString() ?? '–'}</td>
                          <td className={cn('px-2 py-1 tabular-nums', cellWidth('value'))}>{p.value?.toLocaleString() ?? '–'}</td>
                          <td className={cn('px-2 py-1 tabular-nums', cellWidth('contractEnd'))}>{p.contractEnd ?? '–'}</td>
                          <td className={cn('px-2 py-1', cellWidth('warnings'))}>
                            {a.read.warnings.length > 0 && (
                              <span className="inline-flex items-center gap-1 text-amber-300"
                                title={a.read.warnings.map((w) => t.fmImport.warn[w as keyof typeof t.fmImport.warn] ?? w).join('\n')}>
                                <AlertTriangleIcon className="size-3.5" />{a.read.warnings.length}
                              </span>
                            )}
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>

              <div className="space-y-1 text-xs text-muted-foreground">
                {plan.missing.length > 0 && <p>{t.fmImport.missing(plan.missing.length)}</p>}
                {plan.skipped > 0 && <p>{t.fmImport.skipped(plan.skipped)}</p>}
                {read.orphanAttributeRows > 0 && <p className="text-amber-300">{t.fmImport.orphans(read.orphanAttributeRows)}</p>}
                <p>{t.fmImport.positionsHint}</p>
              </div>
            </>
          )}
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-border px-5 py-3">
          <Button variant="ghost" onClick={onClose} disabled={applying}>{t.common.cancel}</Button>
          <Button onClick={() => void apply()} disabled={applying || plan.actions.length === 0}>
            {applying ? t.fmImport.applying : t.fmImport.apply(plan.actions.length)}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
