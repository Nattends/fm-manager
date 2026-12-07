import { useState } from 'react'
import type { RoleDefinition } from '@/domain/types'

/** Rôle mis en évidence dans une fiche joueur : survolé, sinon épinglé d'un clic. */
export function useRoleFocus() {
  const [hovered, setHovered] = useState<RoleDefinition | null>(null)
  const [pinned, setPinned] = useState<RoleDefinition | null>(null)
  return {
    focus: hovered ?? pinned,
    pinned,
    hover: setHovered,
    toggle: (role: RoleDefinition) => setPinned((p) => (p?.id === role.id ? null : role)),
    pin: setPinned,
    clear: () => { setPinned(null); setHovered(null) },
  }
}

export type RoleFocus = ReturnType<typeof useRoleFocus>
