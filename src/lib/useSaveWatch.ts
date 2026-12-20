import { useEffect, useRef, useState } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { saveStamp } from '@/data/fmSave'
import { initialWatch, SAVE_POLL_MS, sameStamp, watchStep, type WatchState } from '@/domain/saveWatch'
import type { SaveFile } from '@/domain/types'
import { AUTO_EVENT, autoRefreshEnabled, getSaveStamp, setSaveStamp } from './saveLink'

/** Option « relecture automatique », suivie entre les composants. */
export function useAutoRefresh(): boolean {
  const [enabled, setEnabled] = useState(autoRefreshEnabled)
  useEffect(() => {
    const update = () => setEnabled(autoRefreshEnabled())
    window.addEventListener(AUTO_EVENT, update)
    return () => window.removeEventListener(AUTO_EVENT, update)
  }, [])
  return enabled
}

/**
 * Surveille la sauvegarde liée au club actif : quand FM l'a réécrite (taille ou date changées, puis stables), appelle
 * `onChange`, qui la relit. L'empreinte est mémorisée par sauvegarde : basculer entre deux clubs d'une même partie ne
 * déclenche pas de relecture intempestive.
 *
 * Double mécanisme :
 * - **Watcher natif** (notify) : événement `fm-save-changed` immédiat quand le fichier change → tick immédiat.
 * - **Polling de repli** (3 s) : au cas où le watcher natif échouerait (permissions, FS exotique…).
 */
export function useSaveWatch(save: SaveFile | null, onChange: () => Promise<unknown>): void {
  const enabled = useAutoRefresh()
  const latest = useRef(onChange)
  useEffect(() => { latest.current = onChange })

  const saveId = save?.id ?? null
  const savePath = save?.path ?? null

  useEffect(() => {
    if (!enabled || saveId === null || !savePath) return
    let state: WatchState = initialWatch(null)
    let busy = false
    let disposed = false

    const tick = async () => {
      if (busy || disposed) return
      // relecture faite entre-temps (bouton Rafraîchir) : nouvelle référence
      const stored = getSaveStamp(saveId, savePath)
      if (stored && !sameStamp(stored, state.baseline)) {
        state = initialWatch(stored)
      }
      busy = true
      try {
        const stamp = await saveStamp(savePath)
        const step = watchStep(state, stamp, Date.now())
        state = step.state
        if (state.baseline && !sameStamp(state.baseline, stored)) setSaveStamp(saveId, savePath, state.baseline)
        if (step.refresh) await latest.current()
      } catch (e) {
        console.warn('Surveillance de la sauvegarde', e)
      } finally {
        busy = false
      }
    }

    // Watcher natif : événement immédiat quand FM réécrit le fichier.
    // Le tick reste soumis à la vérification de stabilité (FM écrit pendant plusieurs secondes).
    let unlisten: (() => void) | undefined
    void listen<string>('fm-save-changed', (event) => {
      if (event.payload === savePath) void tick()
    }).then((fn) => { if (disposed) fn(); else unlisten = fn })
    void invoke('fm_watch_save', { path: savePath }).catch((e) => {
      console.warn('Watcher natif indisponible, repli sur le polling', e)
    })

    // Polling de repli (3 s) : couvre les cas où le watcher natif ne fonctionne pas.
    void tick()
    const id = window.setInterval(() => void tick(), SAVE_POLL_MS)

    return () => {
      disposed = true
      unlisten?.()
      window.clearInterval(id)
      void invoke('fm_unwatch_save').catch(() => {})
    }
  }, [enabled, saveId, savePath])
}
