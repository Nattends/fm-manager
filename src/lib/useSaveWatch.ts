import { useEffect, useRef, useState } from 'react'
import { saveStamp } from '@/data/fmSave'
import { initialWatch, SAVE_POLL_MS, sameStamp, watchStep, type WatchState } from '@/domain/saveWatch'
import { AUTO_EVENT, autoRefreshEnabled, getSaveLink, getSaveStamp, setSaveStamp } from './saveLink'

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
 * Surveille la sauvegarde liée au club : quand FM l'a réécrite (taille ou date changées, puis stables), appelle
 * `onChange`, qui la relit. Rien tant qu'aucune sauvegarde n'est liée au club ou que l'option est coupée.
 */
export function useSaveWatch(clubId: number | undefined, onChange: () => Promise<unknown>): void {
  const enabled = useAutoRefresh()
  const latest = useRef(onChange)
  useEffect(() => { latest.current = onChange })

  useEffect(() => {
    if (!enabled || clubId === undefined) return
    let state: WatchState = initialWatch(null)
    let path: string | null = null
    let busy = false
    const tick = async () => {
      const link = getSaveLink(clubId)
      if (busy || !link) return
      // nouvelle sauvegarde liée, ou relecture faite entre-temps (bouton Rafraîchir) : nouvelle référence
      const stored = getSaveStamp(clubId, link.path)
      if (link.path !== path || (stored && !sameStamp(stored, state.baseline))) {
        path = link.path
        state = initialWatch(stored)
      }
      busy = true
      try {
        const stamp = await saveStamp(link.path)
        const step = watchStep(state, stamp, Date.now())
        state = step.state
        if (state.baseline && !sameStamp(state.baseline, stored)) setSaveStamp(clubId, link.path, state.baseline)
        if (step.refresh) await latest.current()
      } catch (e) {
        console.warn('Surveillance de la sauvegarde', e)
      } finally {
        busy = false
      }
    }
    void tick()
    const id = window.setInterval(() => void tick(), SAVE_POLL_MS)
    return () => window.clearInterval(id)
  }, [enabled, clubId])
}
