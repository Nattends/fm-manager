import { FM_ROLE_PREFIX } from './fmRoles'
import { positionAt, type Cell } from './pitch'
import type { Position } from './positions'
import type { Phase, RoleDefinition } from './types'

/**
 * Conditions de FM27 pour proposer un rôle, lues dans la forme de la phase du rôle (vérifiées dans le jeu le
 * 22/12/2026, sauf « AMC extérieur » ;
 * « pas dans un double pivot » et la place d'un DM seul sont déduits des listes relevées) :
 * - `position` : le rôle n'existe pas à ce poste (ou dans cette phase) ;
 * - `back_three` : défenseur extérieur d'une défense à trois centraux ;
 * - `two_dm` : au moins deux milieux défensifs, à n'importe quelle place ;
 * - `not_two_dm` : pas dans un double pivot ;
 * - `side_dm`, `side_mc` : place axiale gauche ou droite, pas au centre ;
 * - `pair_dm`, `pair_amc`, `pair_st` : au moins deux joueurs axiaux sur la ligne, et pas celui du centre.
 */
export type RoleRule = 'position' | 'back_three' | 'two_dm' | 'not_two_dm' | 'side_dm' | 'side_mc' | 'pair_dm' | 'pair_amc' | 'pair_st'

type ShapeRule = Exclude<RoleRule, 'position'>

const SHAPE_RULES: Record<string, ShapeRule> = {
  'fm-wide-centre-back': 'back_three',
  'fm-overlapping-centre-back': 'back_three',
  'fm-stopping-wide-centre-back': 'back_three',
  'fm-covering-wide-centre-back': 'back_three',
  'fm-box-to-box-midfielder': 'pair_dm',
  'fm-box-to-box-playmaker': 'pair_dm',
  'fm-pressing-defensive-midfielder': 'two_dm',
  'fm-dropping-defensive-midfielder': 'not_two_dm',
  'fm-wide-covering-defensive-midfielder': 'side_dm',
  'fm-wide-central-midfielder': 'side_mc',
  'fm-wide-covering-central-midfielder': 'side_mc',
  'fm-splitting-outlet-attacking-midfielder': 'pair_amc',
  'fm-splitting-outlet-centre-forward': 'pair_st',
}

/**
 * Rôles « avec ballon » que FM27 propose aussi sans ballon, avec les mêmes attributs (captures du jeu), et leurs
 * postes sans ballon. Le Wide Midfielder n'y est pas : ses attributs changent, il a un rôle à part.
 */
const BOTH_PHASES: Record<string, readonly Position[]> = {
  'fm-goalkeeper': ['GK'],
  'fm-centre-back': ['DC'],
  'fm-wide-centre-back': ['DC'],
  'fm-full-back': ['DL', 'DR'],
  'fm-wing-back': ['WBL', 'WBR'],
  'fm-defensive-midfielder': ['DM'],
  'fm-central-midfielder': ['MC'],
  'fm-winger': ['AML', 'AMR'],
  'fm-attacking-midfielder': ['AMC'],
  'fm-centre-forward': ['ST'],
}

/** Postes d'un rôle dans une phase, null s'il n'y existe pas. */
export function rolePositions(role: RoleDefinition, phase: Phase): readonly Position[] | null {
  if (!role.phase || role.phase === phase) return role.positions
  return phase === 'oop' ? BOTH_PHASES[role.id] ?? null : null
}

const CENTRE_COL = 2

/** Vrai pour un rôle de FM, faux pour un rôle créé par l'utilisateur. */
export const isFmRole = (role: RoleDefinition) => role.id.startsWith(FM_ROLE_PREFIX)

/** Vrai si le rôle est prévu pour ce poste dans cette phase. */
export function roleFits(role: RoleDefinition, position: Position, phase: Phase): boolean {
  return rolePositions(role, phase)?.includes(position) ?? false
}

/**
 * Condition de FM27 qui empêche de donner ce rôle à la case `cell` d'une forme (`cells` : toutes les cases de la
 * phase), ou null. Les rôles créés par l'utilisateur ne sont jamais refusés.
 */
export function roleRule(role: RoleDefinition, cell: Cell, cells: readonly Cell[], phase: Phase): RoleRule | null {
  if (!isFmRole(role)) return null
  const position = positionAt(cell.row, cell.col)
  if (!position) return null
  if (!roleFits(role, position, phase)) return 'position'
  const rule = SHAPE_RULES[role.id]
  if (!rule) return null
  const count = (p: Position) => cells.filter((c) => positionAt(c.row, c.col) === p).length
  const ok: Record<ShapeRule, () => boolean> = {
    back_three: () => count('DC') >= 3 && cell.col !== CENTRE_COL,
    two_dm: () => count('DM') >= 2,
    not_two_dm: () => count('DM') !== 2,
    side_dm: () => cell.col !== CENTRE_COL,
    side_mc: () => cell.col !== CENTRE_COL,
    pair_dm: () => count('DM') >= 2 && cell.col !== CENTRE_COL,
    pair_amc: () => count('AMC') >= 2 && cell.col !== CENTRE_COL,
    pair_st: () => count('ST') >= 2 && cell.col !== CENTRE_COL,
  }
  return ok[rule]() ? null : rule
}