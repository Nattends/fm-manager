import { useMemo } from 'react'
import { loadScouting } from '@/data/fmSave'
import type { HistoryEntry } from '@/domain/history'
import type { ScoutDb } from '@/domain/scouting'
import { NO_FORM, squadForm, type SquadForm } from '@/domain/squadForm'
import type { Player } from '@/domain/types'
import { useStore } from '@/store'
import { useScoutDb } from './useScoutDb'

/** Dernier calcul : le même résultat sert à l'affichage et à l'optimiseur. */
let last: { db: ScoutDb; players: Player[]; history: HistoryEntry[]; form: SquadForm } | null = null

function formOf(db: ScoutDb, players: Player[], history: HistoryEntry[]): SquadForm {
  if (last?.db !== db || last.players !== players || last.history !== history) last = { db, players, history, form: squadForm(db, players, history) }
  return last.form
}

/** Stats de saison de l'effectif, lues dans la base de scouting ; vide sans base (les attributs suffisent alors). */
export async function loadSquadForm(players: Player[], history: HistoryEntry[], saveId: number | null): Promise<SquadForm> {
  try {
    const db = await loadScouting(saveId)
    return db ? formOf(db, players, history) : NO_FORM
  } catch (e) {
    console.warn('Stats de la saison indisponibles', e)
    return NO_FORM
  }
}

export function useSquadForm(players: Player[], enabled: boolean): SquadForm {
  const { history, activeClub } = useStore()
  const db = useScoutDb(activeClub?.saveId ?? null, enabled)
  return useMemo(() => (db ? formOf(db, players, history) : NO_FORM), [db, players, history])
}