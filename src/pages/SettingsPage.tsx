import { open, save } from '@tauri-apps/plugin-dialog'
import { readTextFile, writeTextFile } from '@tauri-apps/plugin-fs'
import { DatabaseIcon, DicesIcon, DownloadIcon, HistoryIcon, Loader2Icon, RefreshCwIcon, SquareIcon, Trash2Icon, UploadIcon, UsersIcon, UserMinusIcon } from 'lucide-react'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { clearLogoCache, prefetchClubLogos, stopPrefetch, useLogoStatus } from '@/lib/clubLogos'
import { askConfirm } from '@/lib/confirm'
import { loadScouting, peekScouting } from '@/data/fmSave'
import { clubsToPrefetch } from '@/domain/logoQueue'
import { changeAttrThreshold, resetAttrThresholds, useAttrThresholds } from '@/lib/attrThresholds'
import { LOGO_STYLES, setLogoStyle, useLogoStyle } from '@/lib/logoStyle'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { SavesList } from '@/components/SavesList'
import { saveFileName } from '@/domain/saves'
import { lastSavePath, setAutoRefresh } from '@/lib/saveLink'
import { useAutoRefresh } from '@/lib/useSaveWatch'
import { archiveInfo, clearArchives, type ArchiveInfo } from '@/lib/scoutArchive'
import { clearFrameCache, frameCacheInfo, type FrameCacheInfo } from '@/lib/frameCache'
import { useSaveRefresh } from '@/lib/useSaveRefresh'
import { appVersion, checkForUpdate, setAutoUpdate, useAutoUpdate } from '@/lib/updates'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { ClubLogo } from '@/components/ClubLogo'
import { ATTR_TIER_COLORS, attrColor } from '@/components/styles'
import { offerUpdate } from '@/components/updateToast'
import { MoneyballParamsPanel, RatingParamsPanel } from '@/components/ScoringSettings'
import { PageHeader, Panel } from '@/components/layout'
import type { Backup } from '@/data/dataSource'
import { INVALID_BACKUP } from '@/data/manualSource'
import { demoSquad, isDemoPlayer } from '@/domain/demoSquad'
import { randomTeam } from '@/domain/randomSquad'
import { useI18n } from '@/i18n'
import { useStore } from '@/store'

export type SettingsSection = 'general' | 'data' | 'rating' // « versions » : ChangelogPage

/** Archives de la base de scouting (partagées par sauvegarde, ou propres au club) : taille et suppression. */
function ArchivePanel({ saveId, clubId, busy }: { saveId: number | null; clubId: number; busy: boolean }) {
  const { t } = useI18n()
  const [info, setInfo] = useState<ArchiveInfo | null>(null)
  const [reloads, setReloads] = useState(0)
  useEffect(() => {
    if (busy) return
    let live = true
    archiveInfo({ saveId, clubId }).then((i) => { if (live) setInfo(i) }, () => { if (live) setInfo(null) })
    return () => { live = false }
  }, [saveId, clubId, busy, reloads])
  const clear = async () => {
    if (!(await askConfirm(t.history.archiveClearConfirm))) return
    try {
      await clearArchives({ saveId, clubId })
    } catch (e) {
      toast.error(String(e))
    }
    setReloads((n) => n + 1)
  }
  return (
    <Panel title={t.history.archiveTitle} className="md:col-span-2">
      <p className="mb-3 text-[13px] leading-relaxed text-muted-foreground">{t.history.archiveHint}</p>
      <div className="flex flex-wrap items-center gap-3">
        <span className="text-[13px] tabular-nums">
          {info && info.count > 0 ? t.history.archiveInfo(info.count, (info.bytes / 1e6).toFixed(1)) : t.history.archiveEmpty}
        </span>
        {info && info.count > 0 && (
          <Button variant="outline" size="sm" onClick={() => void clear()} disabled={busy}>
            <Trash2Icon />{t.history.archiveClear}
          </Button>
        )}
      </div>
    </Panel>
  )
}

/** Cache disque des frames zstd décompressées : taille, nombre de frames, vidage. */
function FrameCachePanel({ busy }: { busy: boolean }) {
  const { t } = useI18n()
  const [info, setInfo] = useState<FrameCacheInfo | null>(null)
  const [reloads, setReloads] = useState(0)
  useEffect(() => {
    if (busy) return
    let live = true
    frameCacheInfo().then((i) => { if (live) setInfo(i) }, () => { if (live) setInfo(null) })
    return () => { live = false }
  }, [busy, reloads])
  const clear = async () => {
    if (!(await askConfirm(t.settings.frameCacheClearConfirm))) return
    try {
      await clearFrameCache()
    } catch (e) {
      toast.error(String(e))
    }
    setReloads((n) => n + 1)
  }
  return (
    <Panel title={t.settings.frameCacheTitle} className="md:col-span-2">
      <p className="mb-3 text-[13px] leading-relaxed text-muted-foreground">{t.settings.frameCacheHint}</p>
      <div className="flex flex-wrap items-center gap-3">
        <span className="text-[13px] tabular-nums">
          {info && info.frameCount > 0
            ? t.settings.frameCacheInfo(info.frameCount, (info.totalBytes / 1e9).toFixed(2), (info.maxBytes / 1e9).toFixed(0))
            : t.settings.frameCacheEmpty}
        </span>
        {info && info.frameCount > 0 && (
          <Button variant="outline" size="sm" onClick={() => void clear()} disabled={busy}>
            <Trash2Icon />{t.settings.frameCacheClear}
          </Button>
        )}
      </div>
    </Panel>
  )
}

/** Cache des logos de club : téléchargement de tous les clubs de la base de scouting, progression, vidage. */
function LogoCachePanel({ saveId }: { saveId: number | null }) {
  const { t } = useI18n()
  const status = useLogoStatus()
  const [starting, setStarting] = useState(false)
  const bulk = status.bulk
  const start = async () => {
    setStarting(true)
    try {
      const db = peekScouting(saveId) ?? await loadScouting(saveId)
      if (!db) { toast.error(t.settings.logoCacheNoDb); return }
      prefetchClubLogos(clubsToPrefetch(db.clubs, db.players))
    } catch (e) {
      toast.error(String(e))
    } finally {
      setStarting(false)
    }
  }
  const clear = async () => {
    if (!(await askConfirm(t.settings.logoCacheClearConfirm))) return
    try { await clearLogoCache() } catch (e) { toast.error(String(e)) }
  }
  return (
    <Panel title={t.settings.logoCache} className="md:col-span-2">
      <p className="mb-3 text-[13px] leading-relaxed text-muted-foreground">{t.settings.logoCacheText}</p>
      <div className="flex flex-wrap items-center gap-3">
        <span className="text-[13px] tabular-nums">{t.settings.logoCacheInfo(status.cached, status.missing)}</span>
        {bulk && (
          <span className={cn('text-[13px] tabular-nums', bulk.error ? 'text-rose-300' : 'text-muted-foreground')}>
            {bulk.error ? t.settings.logoCacheError(bulk.done, bulk.total)
              : bulk.running ? t.clubs.logoProgress(bulk.done, bulk.total) : t.settings.logoCacheDone(bulk.done, bulk.total)}
          </span>
        )}
        <div className="ml-auto flex flex-wrap gap-2">
          {bulk?.running ? (
            <Button variant="outline" size="sm" onClick={stopPrefetch}><SquareIcon />{t.settings.logoCacheStop}</Button>
          ) : (
            <Button variant="outline" size="sm" onClick={() => void start()} disabled={starting}>
              {starting ? <Loader2Icon className="animate-spin" /> : <DownloadIcon />}{t.settings.logoCacheAll}
            </Button>
          )}
          {status.cached + status.missing > 0 && (
            <Button variant="outline" size="sm" onClick={() => void clear()}><Trash2Icon />{t.settings.logoCacheClear}</Button>
          )}
        </div>
      </div>
    </Panel>
  )
}

const SAVE_NONE = 'none'
const SAVE_NEW = 'new'

export function SettingsPage({ section }: { section: SettingsSection }) {
  const {
    players, tactics, clubs, saves, activeClub, activeSave, createClub, updateClub, linkClubToSave, setActiveClub,
    exportAll, importAll, savePlayer, deletePlayer,
  } = useStore()
  const logoStyle = useLogoStyle()
  const attrThresholds = useAttrThresholds()
  const { t } = useI18n()
  const [demoBusy, setDemoBusy] = useState(false)
  const [version, setVersion] = useState('')
  const [checking, setChecking] = useState(false)
  const { refreshing, refresh: runRefresh, addOldSave } = useSaveRefresh()
  const autoRefresh = useAutoRefresh()
  const autoUpdate = useAutoUpdate()
  useEffect(() => {
    appVersion().then(setVersion).catch(() => setVersion('?'))
  }, [])

  const checkUpdates = async () => {
    setChecking(true)
    try {
      const update = await checkForUpdate()
      if (update) offerUpdate(update, t)
      else toast.success(t.updates.upToDate(version))
    } catch (e) {
      toast.error(t.updates.failed(String(e)))
    } finally {
      setChecking(false)
    }
  }

  /** Relit la sauvegarde liée au club actif (ou une autre, choisie maintenant). */
  const refresh = async (choose: boolean) => {
    await runRefresh(choose)
  }

  /** Change la sauvegarde reliée au club actif depuis la liste déroulante. */
  const changeClubSave = async (value: string) => {
    if (value === SAVE_NONE) {
      await updateClub(activeClub.id, { saveId: null, saveClubId: null })
      return
    }
    if (value === SAVE_NEW) {
      const picked = await open({
        title: t.fmSave.pickTitle,
        defaultPath: activeSave?.path ?? lastSavePath(),
        filters: [{ name: 'Football Manager', extensions: ['fm'] }],
      })
      if (typeof picked !== 'string') return
      await linkClubToSave(activeClub.id, picked, null)
      return
    }
    await updateClub(activeClub.id, { saveId: Number(value), saveClubId: null })
  }


  const demoCount = players.filter(isDemoPlayer).length

  const errorText = (e: unknown) => (e instanceof Error && e.message === INVALID_BACKUP ? t.settings.invalidBackup : String(e))

  const doExport = async () => {
    try {
      const day = new Date().toISOString().slice(0, 10)
      const path = await save({ defaultPath: `fm27-backup-${day}.json`, filters: [{ name: 'JSON', extensions: ['json'] }] })
      if (!path) return
      await writeTextFile(path, JSON.stringify(await exportAll(), null, 2))
      toast.success(t.settings.exported(path))
    } catch (e) {
      toast.error(t.settings.exportFailed(errorText(e)))
    }
  }

  const doImport = async () => {
    try {
      const path = await open({ multiple: false, filters: [{ name: 'JSON', extensions: ['json'] }] })
      if (!path) return
      const backup = JSON.parse(await readTextFile(path)) as Backup
      const summary = t.settings.summary(backup.players?.length ?? 0, backup.tactics?.length ?? 0)
      if (!(await askConfirm(t.settings.importConfirm(summary)))) return
      await importAll(backup)
      toast.success(t.settings.importDone(summary))
    } catch (e) {
      toast.error(t.settings.importFailed(errorText(e)))
    }
  }

  const loadDemo = async () => {
    setDemoBusy(true)
    try {
      const squad = demoSquad()
      for (const p of squad) await savePlayer(p)
      toast.success(t.settings.demoLoaded(squad.length))
    } catch (e) {
      toast.error(String(e))
    } finally {
      setDemoBusy(false)
    }
  }

  /** Nouveau club de test, avec une équipe aléatoire, puis bascule sur ce club. */
  const generateTeam = async () => {
    setDemoBusy(true)
    try {
      const team = randomTeam(Date.now() % 2_147_483_647, clubs.map((c) => c.name))
      const club = await createClub(team.clubName)
      for (const p of team.players) await savePlayer({ ...p, clubId: club.id })
      setActiveClub(club.id)
      toast.success(t.settings.randomTeamDone(team.clubName, team.players.length))
    } catch (e) {
      toast.error(String(e))
    } finally {
      setDemoBusy(false)
    }
  }

  const removeDemo = async () => {
    if (!(await askConfirm(t.settings.demoRemoveConfirm(demoCount)))) return
    setDemoBusy(true)
    try {
      for (const p of players.filter(isDemoPlayer)) await deletePlayer(p.id)
      toast.success(t.settings.demoRemoved(demoCount))
    } catch (e) {
      toast.error(String(e))
    } finally {
      setDemoBusy(false)
    }
  }

  return (
    <div className="flex h-full flex-col">
      <PageHeader title={t.nav.sub[section]} />
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto grid max-w-4xl grid-cols-1 gap-4 p-4 md:grid-cols-2 lg:p-6">
          {section === 'general' && <>

          <Panel title={t.settings.logoStyle} className="md:col-span-2">
            <p className="mb-3 text-[13px] leading-relaxed text-muted-foreground">{t.settings.logoStyleText}</p>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {LOGO_STYLES.map((s) => (
                <button key={s} onClick={() => setLogoStyle(s)}
                  className={cn(
                    'flex flex-col items-center gap-2 rounded-lg border p-3 text-sm transition-colors',
                    s === logoStyle ? 'border-emerald-500 bg-emerald-500/10 text-slate-100' : 'border-border text-slate-300 hover:bg-secondary/50',
                  )}>
                  <ClubLogo name={activeClub.name} size={40} variant={s} />
                  <span className="font-medium">{t.settings.logoStyles[s]}</span>
                </button>
              ))}
            </div>
          </Panel>

          <LogoCachePanel saveId={activeClub.saveId ?? null} />

          <Panel title={t.settings.attrColors} className="md:col-span-2">
            <p className="mb-3 text-[13px] leading-relaxed text-muted-foreground">{t.settings.attrColorsText}</p>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              {(['excellent', 'good', 'average'] as const).map((k) => (
                <div key={k} className="space-y-1.5">
                  <Label htmlFor={`attr-${k}`} className={cn('text-sm', ATTR_TIER_COLORS[k])}>{t.settings.attrTiers[k]}</Label>
                  <Input id={`attr-${k}`} type="number" min={1} max={20} className="h-9 w-24"
                    value={attrThresholds[k]}
                    onChange={(e) => {
                      const n = Number(e.target.value)
                      if (e.target.value !== '' && Number.isFinite(n)) changeAttrThreshold(k, n)
                    }}
                    onFocus={(e) => e.target.select()} />
                </div>
              ))}
              <div className="space-y-1.5">
                <span className={cn('text-sm', ATTR_TIER_COLORS.poor)}>{t.settings.attrTiers.poor}</span>
                <p className="flex h-9 items-center text-sm tabular-nums text-slate-300">{attrThresholds.average}</p>
              </div>
            </div>
            <div className="mt-4 flex flex-wrap items-center gap-3">
              <span className="text-[13px] text-muted-foreground">{t.settings.attrPreview}</span>
              <div className="flex flex-wrap gap-1.5">
                {Array.from({ length: 20 }, (_, i) => i + 1).map((v) => (
                  <span key={v} className={cn('w-7 rounded bg-secondary/40 py-0.5 text-center text-sm font-semibold tabular-nums', attrColor(v))}>{v}</span>
                ))}
              </div>
              <Button variant="outline" size="sm" className="ml-auto" onClick={resetAttrThresholds}>{t.settings.attrReset}</Button>
            </div>
          </Panel>

          <Panel title={t.updates.title} className="md:col-span-2">
            <p className="mb-3 text-[13px] leading-relaxed text-muted-foreground">{t.updates.text(version)}</p>
            <Button variant="outline" onClick={checkUpdates} disabled={checking}>
              {checking ? <Loader2Icon className="animate-spin" /> : <RefreshCwIcon />}{t.updates.check}
            </Button>
            <label className="mt-4 flex cursor-pointer items-start gap-2.5 text-[13px]">
              <Switch className="mt-0.5" checked={autoUpdate} onCheckedChange={setAutoUpdate} />
              <span>
                <span className="text-slate-200">{t.updates.auto}</span>
                <span className="block text-xs text-muted-foreground">{t.updates.autoHint}</span>
              </span>
            </label>
          </Panel>
          </>}

          {section === 'data' && <>
          <Panel title={t.saves.title} className="md:col-span-2">
            <p className="mb-3 text-[13px] leading-relaxed text-muted-foreground">{t.saves.intro}</p>
            <SavesList />
          </Panel>

          <Panel title={t.settings.dataSource} className="md:col-span-2">
            <p className="mb-2 text-[13px] leading-relaxed text-muted-foreground">{t.settings.dataSourceText}</p>
            <div className="mb-3 flex flex-wrap items-center gap-2">
              <Select value={activeSave ? String(activeSave.id) : SAVE_NONE} onValueChange={(v) => void changeClubSave(v)} disabled={refreshing}>
                <SelectTrigger size="sm" className="w-72 max-w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={SAVE_NONE}>{t.saves.noneOption}</SelectItem>
                  {saves.map((s) => (
                    <SelectItem key={s.id} value={String(s.id)}>
                      {s.name} ({saveFileName(s.path)})
                    </SelectItem>
                  ))}
                  <SelectItem value={SAVE_NEW}>{t.saves.pickNew}</SelectItem>
                </SelectContent>
              </Select>
              <span className="min-w-0 truncate text-xs text-slate-400" title={activeSave?.path}>
                {activeSave
                  ? t.settings.linkedSave(activeSave.name, saveFileName(activeSave.path))
                  : t.settings.noLinkedSave}
              </span>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button onClick={() => void refresh(false)} disabled={refreshing}>
                {refreshing ? <Loader2Icon className="animate-spin" /> : <DatabaseIcon />}
                {refreshing ? t.settings.refreshing : t.settings.refresh}
              </Button>
              <Button variant="outline" onClick={() => void refresh(true)} disabled={refreshing}>{t.settings.changeSave}</Button>
              <Button variant="outline" onClick={() => void addOldSave()} disabled={refreshing} title={t.history.addOldSaveTitle}>
                <HistoryIcon />{t.history.addOldSave}
              </Button>
            </div>
            <label className="mt-4 flex cursor-pointer items-start gap-2.5 text-[13px]">
              <Switch className="mt-0.5" checked={autoRefresh} onCheckedChange={setAutoRefresh} />
              <span>
                <span className="text-slate-200">{t.settings.autoRefresh}</span>
                <span className="block text-xs text-muted-foreground">{t.settings.autoRefreshText}</span>
              </span>
            </label>
          </Panel>

          <ArchivePanel saveId={activeClub.saveId ?? null} clubId={activeClub.id} busy={refreshing} />

          <FrameCachePanel busy={refreshing} />

          <Panel title={t.settings.backup} className="md:col-span-2">
            <p className="mb-4 text-[13px] leading-relaxed text-muted-foreground">{t.settings.backupText(players.length, tactics.length)}</p>
            <div className="flex flex-wrap gap-2">
              <Button onClick={doExport}><DownloadIcon />{t.settings.export}</Button>
              <Button variant="outline" onClick={doImport}><UploadIcon />{t.settings.import}</Button>
            </div>
          </Panel>

          <Panel title={t.settings.demo} className="md:col-span-2">
            <p className="mb-4 text-[13px] leading-relaxed text-muted-foreground">{t.settings.demoText}</p>
            <div className="flex flex-wrap items-center gap-2">
              <Button onClick={loadDemo} disabled={demoBusy || demoCount > 0}><UsersIcon />{t.settings.demoLoad}</Button>
              <Button variant="destructive" onClick={removeDemo} disabled={demoBusy || demoCount === 0}>
                <UserMinusIcon />{t.settings.demoRemove(demoCount)}
              </Button>
              {demoBusy && <Loader2Icon className="size-4 animate-spin text-muted-foreground" />}
            </div>
            <div className="mt-5 border-t border-border pt-4">
              <p className="mb-3 text-[13px] leading-relaxed text-muted-foreground">{t.settings.randomTeamText}</p>
              <Button variant="outline" onClick={generateTeam} disabled={demoBusy}><DicesIcon />{t.settings.randomTeam}</Button>
            </div>
          </Panel>
          </>}

          {section === 'rating' && <>
          <p className="text-[13px] leading-relaxed text-muted-foreground md:col-span-2">{t.scoring.intro}</p>
          <RatingParamsPanel />
          <MoneyballParamsPanel />
          </>}
        </div>
      </div>
    </div>
  )
}

