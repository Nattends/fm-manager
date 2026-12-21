import { Loader2Icon } from 'lucide-react'
import { useMemo } from 'react'
import { EmptyState } from '@/components/layout'
import { ScoutStats } from '@/components/ScoutStats'
import { useScoutDb } from '@/lib/useScoutDb'
import { findScoutPlayer, scoutToday } from '@/domain/scouting'
import type { Player } from '@/domain/types'
import { useI18n } from '@/i18n'
import { useStore } from '@/store'

/** Stats de saison d'un joueur de l'effectif, retrouvé dans la base de scouting de la sauvegarde active. */
export function PlayerStatsTab({ player, subjectsKey }: { player: Player; subjectsKey: string }) {
  const { t } = useI18n()
  const { activeClub } = useStore()
  const saveId = activeClub.saveId ?? null
  const db = useScoutDb(saveId)
  const subjects = useMemo(() => new Set(subjectsKey ? subjectsKey.split('\n') : []), [subjectsKey])
  const scout = useMemo(
    () => (db ? findScoutPlayer(db, player, subjects, scoutToday(db)) : null),
    [db, player, subjects],
  )

  if (db === undefined) {
    return <div className="flex min-h-0 flex-1 items-center justify-center gap-2 p-6 text-sm text-muted-foreground">
      <Loader2Icon className="size-4 animate-spin" />{t.common.loading}
    </div>
  }
  if (db === null) return <EmptyState message={t.compare.noDatabase} />
  if (!scout) return <EmptyState message={t.scouting.playerNotFound} />
  return <div className="min-h-0 flex-1 overflow-y-auto p-4 xl:p-5"><ScoutStats db={db} player={scout} /></div>
}
