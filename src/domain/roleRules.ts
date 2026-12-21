import { FM_ROLE_PREFIX } from './fmRoles'
import { positionAt, type Cell } from './pitch'
import type { Position } from './positions'
import type { Phase, RoleDefinition } from './types'

/**
 * Conditions de FM27 pour proposer un rôle, lues dans la forme de la phase du rôle :
 * - `position` : le rôle n'existe pas à ce poste (ou dans cette phase) ;
 * - `back_three` : défenseur extérieur d'une défense à trois centraux ;
 * - `two_dm`, `two_amc`, `two_st` : au moins deux joueurs axiaux sur la ligne ;
 * - `side_mc` : milieu axial gauche ou droit, pas au centre.
 */
export type RoleRule = 'position' | 'back_three' | 'two_dm' | 'two_amc' | 'two_st' | 'side_mc'

type ShapeRule = Exclude<RoleRule, 'position'>

const SHAPE_RULES: Record<string, ShapeRule> = {
  'fm-wide-centre-back': 'back_three',
  'fm-overlapping-centre-back': 'back_three',
  'fm-stopping-wide-centre-back': 'back_three',
  'fm-covering-wide-centre-back': 'back_three',
  'fm-box-to-box-midfielder': 'two_dm',
  'fm-box-to-box-playmaker': 'two_dm',
  'fm-pressing-defensive-midfielder': 'two_dm',
  'fm-wide-covering-defensive-midfielder': 'two_dm',
  'fm-splitting-outlet-attacking-midfielder': 'two_amc',
  'fm-splitting-outlet-centre-forward': 'two_st',
  'fm-wide-central-midfielder': 'side_mc',
  'fm-wide-covering-central-midfielder': 'side_mc',
}

const CENTRE_COL = 2

/** Vrai si le rôle est prévu pour ce poste dans cette phase. */
export function roleFits(role: RoleDefinition, position: Position, phase: Phase): boolean {
  return role.positions.includes(position) && (!role.phase || role.phase === phase)
}

/**
 * Condition de FM27 qui empêche de donner ce rôle à la case `cell` d'une forme (`cells` : toutes les cases de la
 * phase), ou null. Les rôles créés par l'utilisateur ne sont jamais refusés.
 */
export function roleRule(role: RoleDefinition, cell: Cell, cells: readonly Cell[], phase: Phase): RoleRule | null {
  if (!role.id.startsWith(FM_ROLE_PREFIX)) return null
  const position = positionAt(cell.row, cell.col)
  if (!position) return null
  if (!roleFits(role, position, phase)) return 'position'
  const rule = SHAPE_RULES[role.id]
  if (!rule) return null
  const count = (p: Position) => cells.filter((c) => positionAt(c.row, c.col) === p).length
  const ok: Record<ShapeRule, () => boolean> = {
    back_three: () => count('DC') >= 3 && cell.col !== CENTRE_COL,
    two_dm: () => count('DM') >= 2,
    two_amc: () => count('AMC') >= 2,
    two_st: () => count('ST') >= 2,
    side_mc: () => cell.col !== CENTRE_COL,
  }
  return ok[rule]() ? null : rule
}