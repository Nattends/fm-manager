import { useCallback, useEffect, useRef, useState } from 'react'
import {
  mouseNavigationDirection, navigationLocationKey, parseNavigationLocationKey,
  type NavigationLocation, type PageRef,
} from '@/domain/navigation'

const HISTORY_STATE_KEY = 'fm27-manager.location'
const LEAGUES_PAGE: PageRef = { section: 'recruit', sub: 'leagues' }

function readHistoryLocation(state: unknown): NavigationLocation | null {
  if (!state || typeof state !== 'object') return null
  return parseNavigationLocationKey((state as Record<string, unknown>)[HISTORY_STATE_KEY])
}

function historyState(location: NavigationLocation, previous: unknown): Record<string, unknown> {
  return {
    ...(previous && typeof previous === 'object' ? previous : {}),
    [HISTORY_STATE_KEY]: navigationLocationKey(location),
  }
}

/**
 * Historique de navigation de l'application dans le WebView.
 * Les entrées natives et les boutons X1/X2 passent ainsi par le même `popstate`.
 */
export function useNavigationHistory(initialPage: () => PageRef) {
  const [location, setLocation] = useState<NavigationLocation>(() => {
    const stored = typeof window === 'undefined' ? null : readHistoryLocation(window.history.state)
    return stored ?? { page: initialPage(), pendingClubSquad: null }
  })
  const locationRef = useRef(location)

  const apply = useCallback((next: NavigationLocation) => {
    locationRef.current = next
    setLocation(next)
  }, [])

  const commit = useCallback((next: NavigationLocation, mode: 'push' | 'replace') => {
    if (navigationLocationKey(locationRef.current) === navigationLocationKey(next)) return
    try {
      const state = historyState(next, window.history.state)
      if (mode === 'push') window.history.pushState(state, '')
      else window.history.replaceState(state, '')
    } catch {
      // La navigation React reste utilisable si le WebView refuse l'historique natif.
    }
    apply(next)
  }, [apply])

  const navigate = useCallback((page: PageRef) => {
    const current = locationRef.current
    commit({
      page: { ...page },
      pendingClubSquad: page.section === 'recruit' && page.sub === 'leagues' ? current.pendingClubSquad : null,
    }, 'push')
  }, [commit])

  const requestClubSquad = useCallback((name: string) => {
    commit({ page: { ...LEAGUES_PAGE }, pendingClubSquad: name }, 'push')
  }, [commit])

  const clearClubSquadRequest = useCallback(() => {
    const current = locationRef.current
    if (current.pendingClubSquad === null) return
    commit({ ...current, pendingClubSquad: null }, 'replace')
  }, [commit])

  useEffect(() => {
    // L'entrée initiale doit elle aussi être restaurable par Précédent/Avancer.
    try {
      window.history.replaceState(historyState(locationRef.current, window.history.state), '')
    } catch {
      // Certains WebViews embarqués peuvent désactiver l'API History.
    }

    const onPopState = (event: PopStateEvent) => {
      const next = readHistoryLocation(event.state)
      if (next) apply(next)
    }
    const onMouseUp = (event: MouseEvent) => {
      const direction = mouseNavigationDirection(event.button)
      if (direction === null) return
      // Empêche le WebView de déclencher une seconde navigation native.
      event.preventDefault()
      event.stopPropagation()
      if (direction < 0) window.history.back()
      else window.history.forward()
    }
    const onAuxClick = (event: MouseEvent) => {
      if (mouseNavigationDirection(event.button) === null) return
      event.preventDefault()
      event.stopPropagation()
    }

    window.addEventListener('popstate', onPopState)
    window.addEventListener('mouseup', onMouseUp, true)
    window.addEventListener('auxclick', onAuxClick, true)
    return () => {
      window.removeEventListener('popstate', onPopState)
      window.removeEventListener('mouseup', onMouseUp, true)
      window.removeEventListener('auxclick', onAuxClick, true)
    }
  }, [apply])

  return {
    page: location.page,
    pendingClubSquad: location.pendingClubSquad,
    navigate,
    requestClubSquad,
    clearClubSquadRequest,
  }
}
