import { open as openFileDialog } from '@tauri-apps/plugin-dialog'
import { CheckIcon, ChevronsUpDownIcon, FolderOpenIcon, HardDriveIcon, PencilIcon, PlusIcon, RefreshCwIcon, Trash2Icon } from 'lucide-react'
import { Fragment, useMemo, useState, type FormEvent } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { defaultSaveName, findSaveByPath, groupClubsBySave, saveFileName } from '@/domain/saves'
import { useI18n } from '@/i18n'
import { refreshClubLogo } from '@/lib/clubLogos'
import { askConfirm } from '@/lib/confirm'
import { lastSavePath } from '@/lib/saveLink'
import { cn } from '@/lib/utils'
import { useStore } from '@/store'
import { ClubLogo } from './ClubLogo'
import { SavesList } from './SavesList'

/** Valeurs sentinelles pour le Select Radix (qui n'accepte pas de chaîne vide). */
const SAVE_NONE = 'none'
const SAVE_NEW = 'new'

export interface ClubSwitcherProps {
  /** Présentation adaptée à l'emplacement : carte complète en barre latérale, icône en rail, pilule compacte (< 900 px). */
  variant?: 'sidebar' | 'rail' | 'compact'
}

/** Sélecteur de club (regroupés par fichier de sauvegarde FM27). */
export function ClubSwitcher({ variant = 'sidebar' }: ClubSwitcherProps) {
  const {
    saves, activeSave, clubs, activeClub, setActiveClub, createClub, updateClub, deleteClub, ensureSaveForPath,
  } = useStore()
  const { t } = useI18n()
  /** Boîte de saisie : création d'un club ou modification (nom + sauvegarde) du club actif. */
  const [editing, setEditing] = useState<'create' | 'edit' | null>(null)
  const [managingSaves, setManagingSaves] = useState(false)
  const [name, setName] = useState('')
  const [saveChoice, setSaveChoice] = useState<string>(SAVE_NONE)
  const [newSavePath, setNewSavePath] = useState<string | null>(null)
  const [newSaveName, setNewSaveName] = useState('')

  const groups = useMemo(() => groupClubsBySave(clubs, saves, true), [clubs, saves])

  const openEditor = (mode: 'create' | 'edit', presetSaveId?: number | null) => {
    setName(mode === 'edit' ? activeClub.name : '')
    const initialSaveId = mode === 'edit' ? (activeClub.saveId ?? null) : (presetSaveId !== undefined ? presetSaveId : (activeClub.saveId ?? null))
    setSaveChoice(initialSaveId !== null ? String(initialSaveId) : SAVE_NONE)
    setNewSavePath(null)
    setNewSaveName('')
    setEditing(mode)
  }

  const pickNewSaveFile = async () => {
    const picked = await openFileDialog({
      title: t.fmSave.pickTitle,
      defaultPath: activeSave?.path ?? lastSavePath(),
      filters: [{ name: 'Football Manager', extensions: ['fm'] }],
    })
    if (typeof picked !== 'string') return
    const existing = findSaveByPath(saves, picked)
    if (existing) {
      setSaveChoice(String(existing.id))
      setNewSavePath(null)
      setNewSaveName('')
      toast.info(t.saves.alreadyLinked(existing.name))
      return
    }
    setNewSavePath(picked)
    setNewSaveName(defaultSaveName(picked))
    setSaveChoice(SAVE_NEW)
  }

  const onSaveSelect = (v: string) => {
    if (v === SAVE_NEW) {
      void pickNewSaveFile()
      return
    }
    setSaveChoice(v)
    setNewSavePath(null)
    setNewSaveName('')
  }

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    const trimmed = name.trim()
    if (!trimmed) return
    let saveId: number | null = null
    if (saveChoice === SAVE_NEW && newSavePath) {
      const createdSave = await ensureSaveForPath(newSavePath, newSaveName)
      saveId = createdSave.id
    } else if (saveChoice !== SAVE_NONE && saveChoice !== SAVE_NEW) {
      saveId = Number(saveChoice)
    }
    if (editing === 'create') {
      const created = await createClub(trimmed, { saveId })
      setActiveClub(created.id)
    } else {
      await updateClub(activeClub.id, { name: trimmed, saveId })
    }
    setEditing(null)
  }

  const remove = async () => {
    if (!(await askConfirm(t.clubs.deleteConfirm(activeClub.name)))) return
    const clubName = activeClub.name
    await deleteClub(activeClub.id)
    toast.success(t.clubs.deleted(clubName))
  }

  const triggerTitle = activeSave ? `${activeClub.name} · ${activeSave.name} (${activeSave.path})` : activeClub.name

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          {variant === 'rail' ? (
            <button
              title={triggerTitle}
              aria-label={triggerTitle}
              className="flex size-9 shrink-0 items-center justify-center rounded-lg border border-border bg-card transition-colors hover:bg-secondary"
            >
              <ClubLogo name={activeClub.name} size={22} />
            </button>
          ) : variant === 'compact' ? (
            <button
              title={triggerTitle}
              className="flex h-8 max-w-44 min-w-0 items-center gap-2 rounded-md border border-border bg-card px-2 text-xs font-semibold text-[#DEE4EA] transition-colors hover:bg-secondary"
            >
              <ClubLogo name={activeClub.name} size={20} />
              <span className="min-w-0 truncate">{activeClub.name}</span>
              <ChevronsUpDownIcon className="size-3.5 shrink-0 text-[#738496]" />
            </button>
          ) : (
            <button
              title={triggerTitle}
              className="flex w-full items-center gap-2.5 rounded-lg border border-border bg-card px-2.5 py-2 text-left transition-colors hover:bg-secondary"
            >
              <ClubLogo name={activeClub.name} size={26} />
              <div className="min-w-0 flex-1">
                <div className="truncate text-[13px] font-semibold leading-tight text-[#DEE4EA]">{activeClub.name}</div>
                <div className="truncate text-[10.5px] leading-tight text-[#738496]">{activeSave ? activeSave.name : 'FM27'}</div>
              </div>
              <ChevronsUpDownIcon className="size-3.5 shrink-0 text-[#738496]" />
            </button>
          )}
        </DropdownMenuTrigger>
        <DropdownMenuContent side={variant === 'rail' ? 'right' : 'bottom'} align="start" className="w-72">
          {saves.length === 0 ? (
            <>
              <DropdownMenuLabel>{t.clubs.title}</DropdownMenuLabel>
              {clubs.map((c) => (
                <DropdownMenuItem key={c.id} onSelect={() => setActiveClub(c.id)}>
                  <ClubLogo name={c.name} size={20} />
                  <span className="flex-1 truncate">{c.name}</span>
                  {c.id === activeClub.id && <CheckIcon className="text-[#579DFF]" />}
                </DropdownMenuItem>
              ))}
            </>
          ) : (
            groups.map((g, i) => (
              <Fragment key={g.save ? `save-${g.save.id}` : 'unlinked'}>
                {i > 0 && <DropdownMenuSeparator />}
                <DropdownMenuLabel className="flex items-center gap-1.5 py-1 text-[11px]" title={g.save?.path}>
                  {g.save ? (
                    <>
                      <HardDriveIcon className={cn('size-3 shrink-0', g.save.id === activeSave?.id ? 'text-[#4BCE97]' : 'text-[#579DFF]/80')} />
                      <span className="truncate font-semibold text-[#DEE4EA]">{g.save.name}</span>
                      {defaultSaveName(g.save.path) !== g.save.name && (
                        <span className="ml-auto max-w-24 truncate font-normal text-[#738496]">{saveFileName(g.save.path)}</span>
                      )}
                    </>
                  ) : (
                    <span className="font-medium text-[#738496]">{t.saves.unlinked}</span>
                  )}
                </DropdownMenuLabel>
                {g.clubs.length > 0 ? (
                  g.clubs.map((c) => (
                    <DropdownMenuItem key={c.id} onSelect={() => setActiveClub(c.id)}>
                      <ClubLogo name={c.name} size={20} />
                      <span className="flex-1 truncate">{c.name}</span>
                      {c.id === activeClub.id && <CheckIcon className="text-[#579DFF]" />}
                    </DropdownMenuItem>
                  ))
                ) : g.save && (
                  <DropdownMenuItem onSelect={() => openEditor('create', g.save!.id)} className="text-muted-foreground">
                    <PlusIcon className="size-3.5" />{t.clubs.addToSave}
                  </DropdownMenuItem>
                )}
              </Fragment>
            ))
          )}
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => openEditor('create')}><PlusIcon />{t.clubs.create}</DropdownMenuItem>
          <DropdownMenuItem onSelect={() => openEditor('edit')}><PencilIcon />{t.clubs.edit}</DropdownMenuItem>
          <DropdownMenuItem onSelect={() => setManagingSaves(true)}><HardDriveIcon />{t.saves.manage}</DropdownMenuItem>
          <DropdownMenuItem onSelect={() => refreshClubLogo(activeClub.name)}><RefreshCwIcon />{t.clubs.refreshLogo}</DropdownMenuItem>
          <DropdownMenuItem variant="destructive" disabled={clubs.length <= 1} onSelect={() => void remove()}>
            <Trash2Icon />{t.clubs.delete}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      <Dialog open={editing !== null} onOpenChange={(o) => !o && setEditing(null)}>
        <DialogContent className="sm:max-w-md">
          <form onSubmit={(e) => void submit(e)} className="min-w-0 space-y-4">
            <DialogHeader>
              <DialogTitle>{editing === 'create' ? t.clubs.createTitle : t.clubs.editTitle}</DialogTitle>
              <DialogDescription>{t.clubs.nameHint}</DialogDescription>
            </DialogHeader>
            <div className="min-w-0 space-y-1.5">
              <Label htmlFor="club-name">{t.clubs.nameLabel}</Label>
              <Input id="club-name" autoFocus value={name} placeholder={t.clubs.namePlaceholder} onChange={(e) => setName(e.target.value)} />
            </div>
            <div className="min-w-0 space-y-1.5">
              <Label>{t.clubs.saveLabel}</Label>
              <Select value={saveChoice === SAVE_NEW && !newSavePath ? SAVE_NONE : saveChoice} onValueChange={onSaveSelect}>
                <SelectTrigger className="w-full min-w-0 overflow-hidden *:data-[slot=select-value]:block *:data-[slot=select-value]:min-w-0 *:data-[slot=select-value]:truncate">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent className="max-w-md">
                  <SelectItem value={SAVE_NONE}>{t.saves.noneOption}</SelectItem>
                  {saves.map((s) => {
                    const label = defaultSaveName(s.path) !== s.name ? `${s.name} (${saveFileName(s.path)})` : s.name
                    return (
                      <SelectItem key={s.id} value={String(s.id)} title={s.path} className="*:[span]:last:min-w-0">
                        <span className="truncate">{label}</span>
                      </SelectItem>
                    )
                  })}
                  <SelectItem value={SAVE_NEW}>{t.saves.pickNew}</SelectItem>
                </SelectContent>
              </Select>
              {saveChoice === SAVE_NEW && newSavePath && (
                <div className="mt-2 min-w-0 space-y-1.5 rounded-md border border-border/80 bg-secondary/20 p-2.5">
                  <div className="flex min-w-0 items-center justify-between gap-2 text-xs text-muted-foreground">
                    <span className="min-w-0 truncate" title={newSavePath}>{saveFileName(newSavePath)}</span>
                    <Button type="button" size="xs" variant="ghost" className="shrink-0" onClick={() => void pickNewSaveFile()}>
                      <FolderOpenIcon className="size-3" />{t.saves.changeFile}
                    </Button>
                  </div>
                  <Input
                    value={newSaveName}
                    placeholder={t.saves.namePlaceholder}
                    onChange={(e) => setNewSaveName(e.target.value)}
                    className="h-8 text-xs"
                  />
                </div>
              )}
            </div>
            <DialogFooter>
              <Button type="button" variant="ghost" onClick={() => setEditing(null)}>{t.common.cancel}</Button>
              <Button type="submit" disabled={!name.trim()}>{editing === 'create' ? t.clubs.create : t.common.save}</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={managingSaves} onOpenChange={setManagingSaves}>
        <DialogContent className="sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>{t.saves.title}</DialogTitle>
            <DialogDescription>{t.saves.intro}</DialogDescription>
          </DialogHeader>
          <div className="max-h-[65vh] min-w-0 overflow-y-auto pr-1">
            <SavesList onSelectClub={() => setManagingSaves(false)} />
          </div>
        </DialogContent>
      </Dialog>
    </>
  )
}
