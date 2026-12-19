import { open } from '@tauri-apps/plugin-dialog'
import { CheckIcon, FolderOpenIcon, HardDriveIcon, PencilIcon, PlusIcon, Trash2Icon, XIcon } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { clubsInSave, defaultSaveName, findSaveByPath, saveFileName } from '@/domain/saves'
import type { SaveFile } from '@/domain/types'
import { useI18n } from '@/i18n'
import { askConfirm } from '@/lib/confirm'
import { lastSavePath } from '@/lib/saveLink'
import { cn } from '@/lib/utils'
import { useStore } from '@/store'
import { ClubLogo } from './ClubLogo'

/**
 * Liste et gestion des sauvegardes FM27 (.fm) : renommer une sauvegarde, changer son fichier (pour tous les clubs qui y
 * sont reliés), voir/ouvrir ses clubs, en ajouter ou en supprimer une. Utilisée dans Réglages › Données et depuis le
 * sélecteur de clubs.
 */
export function SavesList({ onSelectClub }: { onSelectClub?: () => void }) {
  const { saves, clubs, activeClub, setActiveClub, createSave, updateSave, deleteSave } = useStore()
  const { t } = useI18n()
  const [renamingId, setRenamingId] = useState<number | null>(null)
  const [draftName, setDraftName] = useState('')

  const startRename = (s: SaveFile) => {
    setRenamingId(s.id)
    setDraftName(s.name)
  }

  const commitRename = async (e: FormEvent, s: SaveFile) => {
    e.preventDefault()
    const trimmed = draftName.trim()
    if (!trimmed) return
    await updateSave(s.id, { name: trimmed })
    setRenamingId(null)
  }

  const addSave = async () => {
    const picked = await open({
      title: t.fmSave.pickTitle,
      defaultPath: lastSavePath(),
      filters: [{ name: 'Football Manager', extensions: ['fm'] }],
    })
    if (typeof picked !== 'string') return
    const existing = findSaveByPath(saves, picked)
    if (existing) {
      toast.info(t.saves.alreadyLinked(existing.name))
      return
    }
    const created = await createSave(defaultSaveName(picked), picked)
    startRename(created)
  }

  const changeFile = async (s: SaveFile) => {
    const picked = await open({
      title: t.fmSave.pickTitle,
      defaultPath: s.path || lastSavePath(),
      filters: [{ name: 'Football Manager', extensions: ['fm'] }],
    })
    if (typeof picked !== 'string') return
    const conflict = findSaveByPath(saves.filter((x) => x.id !== s.id), picked)
    if (conflict) {
      toast.error(t.saves.alreadyLinked(conflict.name))
      return
    }
    await updateSave(s.id, { path: picked })
    toast.success(t.saves.fileUpdated(s.name))
  }

  const remove = async (s: SaveFile) => {
    const linked = clubsInSave(clubs, s.id)
    if (!(await askConfirm(t.saves.deleteConfirm(s.name, linked.length)))) return
    await deleteSave(s.id)
    toast.success(t.saves.deleted(s.name))
  }

  return (
    <div className="space-y-3">
      {saves.length === 0 ? (
        <p className="text-[13px] text-muted-foreground">{t.saves.noSaves}</p>
      ) : (
        <div className="space-y-2">
          {saves.map((s) => {
            const linked = clubsInSave(clubs, s.id)
            const isRenaming = renamingId === s.id
            return (
              <div key={s.id} className="rounded-lg border border-border/80 bg-secondary/20 p-3">
                <div className="flex flex-wrap items-center gap-2">
                  <HardDriveIcon className="size-4 shrink-0 text-emerald-400/80" />
                  {isRenaming ? (
                    <form onSubmit={(e) => void commitRename(e, s)} className="flex min-w-0 flex-1 items-center gap-1.5">
                      <Input
                        autoFocus
                        className="h-7 max-w-60 text-sm"
                        value={draftName}
                        placeholder={t.saves.namePlaceholder}
                        onChange={(e) => setDraftName(e.target.value)}
                        onKeyDown={(e) => { if (e.key === 'Escape') setRenamingId(null) }}
                      />
                      <Button type="submit" size="icon-xs" variant="ghost" disabled={!draftName.trim()} title={t.common.save}>
                        <CheckIcon className="size-3.5 text-emerald-400" />
                      </Button>
                      <Button type="button" size="icon-xs" variant="ghost" onClick={() => setRenamingId(null)} title={t.common.cancel}>
                        <XIcon className="size-3.5" />
                      </Button>
                    </form>
                  ) : (
                    <div className="min-w-0 flex-1">
                      <div className="flex items-baseline gap-2">
                        <span className="truncate text-sm font-semibold text-slate-100">{s.name}</span>
                        <span className="truncate text-xs text-muted-foreground" title={s.path}>{saveFileName(s.path)}</span>
                      </div>
                    </div>
                  )}
                  <div className="flex shrink-0 items-center gap-1">
                    {!isRenaming && (
                      <Button type="button" size="xs" variant="ghost" onClick={() => startRename(s)} title={t.saves.rename}>
                        <PencilIcon className="size-3.5" />
                      </Button>
                    )}
                    <Button type="button" size="xs" variant="outline" onClick={() => void changeFile(s)} title={s.path}>
                      <FolderOpenIcon className="size-3.5" />{t.saves.changeFile}
                    </Button>
                    <Button type="button" size="icon-xs" variant="ghost" onClick={() => void remove(s)} title={t.saves.delete}
                      className="text-muted-foreground hover:text-rose-400">
                      <Trash2Icon className="size-3.5" />
                    </Button>
                  </div>
                </div>

                <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                  {linked.length === 0 ? (
                    <span className="text-xs text-muted-foreground">{t.saves.noClubs}</span>
                  ) : (
                    linked.map((c) => {
                      const isActive = c.id === activeClub.id
                      return (
                        <button
                          key={c.id}
                          type="button"
                          onClick={() => { setActiveClub(c.id); onSelectClub?.() }}
                          className={cn(
                            'inline-flex items-center gap-1.5 rounded-md border px-2 py-1 text-xs font-medium transition-colors',
                            isActive
                              ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-200'
                              : 'border-border/80 bg-background/60 text-slate-300 hover:border-slate-600 hover:text-slate-100',
                          )}
                        >
                          <ClubLogo name={c.name} size={16} />
                          <span className="max-w-44 truncate">{c.name}</span>
                        </button>
                      )
                    })
                  )}
                </div>
              </div>
            )
          })}
        </div>
      )}

      <div>
        <Button type="button" variant="outline" size="sm" onClick={() => void addSave()}>
          <PlusIcon />{t.saves.add}
        </Button>
      </div>
    </div>
  )
}
