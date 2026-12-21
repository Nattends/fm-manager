import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { loadScouting, onScoutingChange, peekScouting } from '@/data/fmSave'
import { cachedBestScores, type ScoutDb } from '@/domain/scouting'
import type { RoleDefinition } from '@/domain/types'
import { useBestScoresReady } from './fastRating'

/**
 * Base de scouting d'une sauvegarde : `undefined` pendant le premier chargement, null s'il n'y en a pas. Après une
 * relecture de la sauvegarde, la nouvelle base remplace l'ancienne sans que la page soit démontée.
 * Les index (joueurs, clubs, championnats) changent alors : ne garder que des identités (`ScoutRef`, `scoutKey`).
 */
export function useScoutDb(saveId: number | null, enabled = true): ScoutDb | null | undefined {
  const [db, setDb] = useState<ScoutDb | null | undefined>(() => (enabled ? peekScouting(saveId) : undefined))
  useEffect(() => {
    if (!enabled) return
    let cancelled = false
    // seule la dernière lecture demandée compte
    let last = 0
    const load = () => {
      const n = ++last
      const stale = () => cancelled || n !== last
      loadScouting(saveId)
        .then((d) => { if (!stale()) setDb(d) })
        .catch((e) => { if (!stale()) { setDb((old) => old ?? null); toast.error(String(e)) } })
    }
    load()
    const stop = onScoutingChange((changed) => { if (changed === saveId) load() })
    return () => { cancelled = true; stop() }
  }, [saveId, enabled])
  return db
}

/**
 * Comme `useScoutDb`, avec les meilleures notes des joueurs déjà calculées. Pendant le calcul d'une nouvelle base,
 * l'ancienne reste affichée ; `undefined` seulement au premier chargement ou si les rôles changent.
 */
export function useRatedScoutDb(saveId: number | null, roles: readonly RoleDefinition[]): ScoutDb | null | undefined {
  const live = useScoutDb(saveId)
  const ready = useBestScoresReady(live, roles)
  const [kept, setKept] = useState<ScoutDb | null>(null)
  if (live && ready && kept !== live) setKept(live)
  if (!live || ready) return live
  return kept && cachedBestScores(kept, roles) ? kept : undefined
}
