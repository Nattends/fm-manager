import { open } from '@tauri-apps/plugin-dialog'
import { useState } from 'react'
import { toast } from 'sonner'
import { savePlayers, saveStamp, scanSave } from '@/data/fmSave'
import { pickSaveClub, todayGameDate } from '@/domain/fmSave'
import { historyDate, oldSaveEntries } from '@/domain/history'
import { useI18n } from '@/i18n'
import { useStore } from '@/store'
import { askConfirm } from './confirm'
import { recordSaveImport } from './history'
import { refreshFromSave } from './refreshFromSave'
import { lastSavePath, setSaveStamp } from './saveLink'
import { archiveOldSave } from './scoutArchive'

/**
 * Rafraîchissement depuis la sauvegarde liée au club actif (bouton de l'en-tête et Réglages) :
 * effectif puis base de scouting, résultat en notification. Renvoie vrai si le rafraîchissement a abouti.
 */
export function useSaveRefresh() {
  const {
    players, activeClub, activeSave, linkClubToSave, savePlayers: storePlayers, deletePlayers, shortlist, history, recordHistory, unshortlist,
  } = useStore()
  const { t, date } = useI18n()
  const [refreshing, setRefreshing] = useState(false)

  const pickSave = async (defaultPath?: string) => {
    const picked = await open({ title: t.fmSave.pickTitle, defaultPath, filters: [{ name: 'Football Manager', extensions: ['fm'] }] })
    return typeof picked === 'string' ? picked : null
  }

  /**
   * Avec `choose`, demande d'abord une autre sauvegarde, qui devient celle du club ; `auto` : relecture lancée par la
   * surveillance du fichier (`useSaveWatch`).
   */
  const refresh = async (choose = false, auto = false): Promise<boolean> => {
    if (refreshing) return false
    setRefreshing(true)
    try {
      let targetSave = activeSave
      if (choose) {
        const path = await pickSave(activeSave?.path ?? lastSavePath())
        if (!path) return false
        targetSave = await linkClubToSave(activeClub.id, path, null)
      }
      const r = await refreshFromSave(
        activeClub,
        targetSave,
        players,
        storePlayers,
        pickSave,
        (path, saveClubId) => linkClubToSave(activeClub.id, path, saveClubId),
        deletePlayers,
        (gone) => askConfirm(t.settings.refreshRemoveConfirm(gone.map((p) => p.name).join('\n'), gone.length)),
      )
      if (!r) return false
      // état du fichier relu : la surveillance ne le relira pas une seconde fois
      await saveStamp(r.path).then((s) => s && setSaveStamp(r.saveId, r.path, s)).catch(() => undefined)
      const recorded = await recordSaveImport({
        clubId: activeClub.id,
        saveId: r.saveId,
        clubName: activeClub.name,
        gameDate: r.gameDate,
        imported: r.imported,
        shortlist,
        withScouting: true,
        recordHistory,
        unshortlist,
      }).catch((e) => { console.warn('Historique non enregistré', e); return null })
      const notes = [
        auto && t.settings.autoRefreshed,
        r.removed > 0 && t.settings.refreshRemoved(r.removed), r.missing > 0 && t.settings.refreshMissing(r.missing),
        recorded && recorded.recruited.length > 0 && t.settings.refreshRecruited(recorded.recruited.join(', ')),
      ].filter(Boolean).join(' ')
      toast.success(t.settings.refreshDone(r.clubName, r.created, r.updated, r.scouted), notes ? { description: notes } : undefined)
      return true
    } catch (e) {
      toast.error(t.settings.refreshFailed(String(e)))
      return false
    } finally {
      setRefreshing(false)
    }
  }

  /** Ajoute à l'historique l'effectif d'une ancienne sauvegarde du club, sans modifier l'effectif. */
  const addOldSave = async (): Promise<boolean> => {
    if (refreshing) return false
    const path = await pickSave(activeSave?.path ?? lastSavePath())
    if (!path) return false
    setRefreshing(true)
    try {
      const summary = await scanSave(path)
      const saveClub = pickSaveClub(summary, activeClub.name, activeClub.saveClubId)
      if (!saveClub) throw new Error('club introuvable dans la sauvegarde')
      const gameDate = summary.gameDate ?? todayGameDate()
      const entries = oldSaveEntries(await savePlayers(path, saveClub.id), players, history, gameDate, activeClub.name)
      await recordHistory(activeClub.id, entries)
      // tous les joueurs de la sauvegarde, pour l'historique des joueurs hors effectif (partagé par sauvegarde)
      const archived = await archiveOldSave(path, { saveId: activeClub.saveId ?? null, clubId: activeClub.id })
        .catch((e) => { console.warn('Archive de scouting', e); return 0 })
      toast.success(t.history.addedOldSave(entries.length, date(historyDate(gameDate)), archived))
      return true
    } catch (e) {
      toast.error(t.settings.refreshFailed(String(e)))
      return false
    } finally {
      setRefreshing(false)
    }
  }

  return { refreshing, refresh, addOldSave }
}
