import { createContext, useContext } from 'react'
import type { PageRef } from '@/domain/navigation'

export interface AppNavigation {
  navigate: (page: PageRef) => void
  /** Club FM dont l'effectif doit être sélectionné à l'ouverture de Leagues. */
  pendingClubSquad: string | null
  requestClubSquad: (name: string) => void
  clearClubSquadRequest: () => void
}

export const AppNavigationContext = createContext<AppNavigation | null>(null)

export function useAppNavigation(): AppNavigation {
  const context = useContext(AppNavigationContext)
  if (!context) throw new Error('useAppNavigation must be used inside <AppNavigationContext.Provider>')
  return context
}
