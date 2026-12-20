import type { Phase, Player } from '@/domain/types'
import type { LineupSlot } from '@/domain/lineup'
import type { LineColorKey } from '@/components/styles'

/** Accent supérieur de 3px sur chaque carte de poste (palette Atlassian Dark). */
export const LINE_TOP_ACCENT: Record<LineColorKey, string> = {
  goalkeeper: 'bg-[#F5CD47]',
  defence: 'bg-[#579DFF]',
  midfield: 'bg-[#4BCE97]',
  attack: 'bg-[#F87168]',
}

export const BENCH_ID = 'bench'
export const SLOT_PREFIX = 'slot:'
export const CELL_PREFIX = 'cell:'
export const NEW_TACTIC = 'new'

/** Ce qui est glissé : un joueur, ou une carte de poste (changement de formation). */
export type DragData = { kind: 'player'; playerId: number } | { kind: 'card'; slotId: string; phase: Phase }

export type Dragged = { kind: 'player'; player: Player } | { kind: 'card'; slot: LineupSlot; phase: Phase }

/** Terrain affiché : une phase, les deux côte à côte, superposées, ou visualiseur dynamique. */
export type PhaseView = Phase | 'both' | 'combined' | 'visualizer'
export const PHASES: Phase[] = ['ip', 'oop']

export type PanelTab = 'backups' | 'unused' | 'squad' | 'instructions'

/**
 * Largeur / hauteur maximale du terrain (plus large que réel, pour des cartes lisibles). Le terrain est
 * toujours vertical (but adverse en haut) et prend toute la hauteur disponible ; il n'est moins large
 * que si sa zone l'est.
 */
export const PITCH_RATIO = 1.25
export const BIG_VIEW_KEY = 'tactic.bigView'
export const PANEL_KEY = 'tactic.squadPanel'

/**
 * Libellé d'un bouton de la barre d'outils : masqué (icône seule, détail au survol) sous 1536 px de large,
 * pour que la barre tienne sur une ligne et laisse la hauteur au terrain.
 */
export const TOOL_LABEL = 'max-2xl:sr-only'

/** Position d'un point du terrain (en %) à l'écran. */
export function pitchPoint(x: number, y: number): { left: string; top: string } {
  return { left: `${x}%`, top: `${y}%` }
}

export function loadPanelShown(): boolean {
  try { return localStorage.getItem(PANEL_KEY) !== '0' } catch { return true }
}

export function loadBigView(): boolean {
  try { return localStorage.getItem(BIG_VIEW_KEY) === '1' } catch { return false }
}

/** Dernier mot du nom (repères compacts de la vue combinée). */
export function lastName(name: string): string {
  const words = name.trim().split(/\s+/)
  return words[words.length - 1] ?? name
}
