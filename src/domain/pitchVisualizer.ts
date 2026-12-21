import { FM_ROLES } from './fmRoles'
import { cellCenter, positionAt } from './pitch'
import type { Position } from './positions'
import {
  DEFAULT_TEAM_INSTRUCTIONS,
  type DefensiveLine,
  type EngagementLine,
  type Mentality,
  type PlayerInstructionKey,
  type TacticInstructions,
  type TriggerPressLevel,
  type WidthLevel,
} from './tacticInstructions'
import type { Phase, TacticSlot } from './types'

/** Position du ballon sur le terrain en % (clamped dans [5, 95]). */
export interface BallPosition {
  x: number
  y: number
}

/** Tiers vertical du terrain (but adverse en haut = 0, propre but en bas = 100). */
export type PitchThird = 'attacking' | 'middle' | 'defensive'

/** Couloir horizontal du terrain (touche gauche = 0, touche droite = 100). */
export type PitchLane = 'left' | 'centre' | 'right'

/** Zone tactique cliquable (grille 3×3 inspirée de FM26/27). */
export interface PitchZone {
  id: string
  third: PitchThird
  lane: PitchLane
  x: number
  y: number
}

/** Les 9 zones tactiques : tiers (offensif / médian / défensif) × couloir (gauche / axe / droit). */
export const PITCH_ZONES: PitchZone[] = [
  { id: 'attacking-left', third: 'attacking', lane: 'left', x: 18, y: 18 },
  { id: 'attacking-centre', third: 'attacking', lane: 'centre', x: 50, y: 18 },
  { id: 'attacking-right', third: 'attacking', lane: 'right', x: 82, y: 18 },
  { id: 'middle-left', third: 'middle', lane: 'left', x: 18, y: 50 },
  { id: 'middle-centre', third: 'middle', lane: 'centre', x: 50, y: 50 },
  { id: 'middle-right', third: 'middle', lane: 'right', x: 82, y: 50 },
  { id: 'defensive-left', third: 'defensive', lane: 'left', x: 18, y: 82 },
  { id: 'defensive-centre', third: 'defensive', lane: 'centre', x: 50, y: 82 },
  { id: 'defensive-right', third: 'defensive', lane: 'right', x: 82, y: 82 },
]

/** Position calculée d'un joueur pour l'affichage dynamique sur le terrain. */
export interface VisualizerPlayer {
  slotId: string
  position: Position
  roleId: string
  baseX: number
  baseY: number
  x: number
  y: number
  isPressing: boolean
  isBallHolder: boolean
  shiftDistance: number
}

/** Indicateurs géométriques du bloc d'équipe calculés en direct. */
export interface BlockMetrics {
  defensiveLineY: number
  engagementLineY: number
  width: number
  depth: number
  third: PitchThird
  lane: PitchLane
}

/** État complet produit pour une phase, une position de ballon et des consignes données. */
export interface VisualizerSnapshot {
  phase: Phase
  ball: BallPosition
  players: VisualizerPlayer[]
  metrics: BlockMetrics
}

/** Profil de comportement tactique d'un rôle FM26/27. */
export interface RoleProfile {
  /** Décalage vertical par tiers (négatif = plus haut vers le but adverse). */
  dyDef?: number
  dyMid?: number
  dyAtt?: number
  /** Décalage latéral relatif à la ligne médiane (+ = vers la touche, - = vers l'axe). */
  dxOutDef?: number
  dxOutMid?: number
  dxOutAtt?: number
  /** Attraction horizontale vers le ballon (0..1). */
  ballPullX?: number
  /** Attraction verticale vers le ballon (0..1). */
  ballPullY?: number
  /** Décalage supplémentaire quand le ballon est du côté du joueur. */
  ballSideDy?: number
  ballSideDxOut?: number
  /** Décalage latéral supplémentaire quand le ballon est à l'opposé. */
  farSideDxOut?: number
  /** Bonus de priorité au pressing sans ballon (réduit la distance effective). */
  pressBias?: number
  /** Facteur d'avancée du gardien lorsque la ligne défensive monte (OOP). */
  gkSweepFactor?: number
  /** Le milieu défensif décroche entre les centraux lors de la relance. */
  dropBetweenCbs?: boolean
  /** Attraction vers le demi-espace le plus proche (canal intérieur). */
  channelPull?: number
}

/**
 * Profils tactiques de tous les rôles FM26/27 (69 rôles issus de `fmRoles.ts`).
 * Permet de simuler fidèlement les rotations IP/OOP (half-back, latéral inversé, faux 9, sweeper keeper…).
 */
export const ROLE_PROFILES: Record<string, RoleProfile> = {
  // Gardiens (IP)
  'fm-goalkeeper': { dyDef: -1, dyMid: -2, dyAtt: -3, ballPullX: 0.08 },
  'fm-ball-playing-goalkeeper': { dyDef: -4, dyMid: -5, dyAtt: -6, ballPullX: 0.14 },
  'fm-no-nonsense-goalkeeper': { dyDef: 1, dyMid: 0, dyAtt: -1, ballPullX: 0.05 },
  // Gardiens (OOP)
  'fm-line-holding-keeper': { gkSweepFactor: 0, ballPullX: 0.06 },
  'fm-sweeper-keeper': { gkSweepFactor: 1, ballPullX: 0.1 },

  // Défenseurs centraux (IP)
  'fm-centre-back': { dyDef: 0, dyMid: 0, dyAtt: 0 },
  'fm-ball-playing-centre-back': { dyDef: -1, dyMid: -2, dyAtt: -2, ballPullX: 0.08 },
  'fm-no-nonsense-centre-back': { dyDef: 2, dyMid: 2, dyAtt: 2 },
  'fm-wide-centre-back': { dyDef: 1, dyMid: -2, dyAtt: -4, dxOutDef: 5, dxOutMid: 9, dxOutAtt: 10 },
  'fm-advanced-centre-back': { dyDef: -2, dyMid: -8, dyAtt: -11, ballPullX: 0.1 },
  'fm-overlapping-centre-back': { dyDef: 0, dyMid: -7, dyAtt: -13, ballSideDy: -5, ballSideDxOut: 10, dxOutMid: 6, dxOutAtt: 9 },
  // Défenseurs centraux (OOP)
  'fm-covering-centre-back': { dyDef: 3.5, dyMid: 4, dyAtt: 4, pressBias: -6 },
  'fm-stopping-centre-back': { dyDef: -3, dyMid: -4, dyAtt: -5, ballPullX: 0.1, pressBias: 6 },
  'fm-covering-wide-centre-back': { dyDef: 3.5, dyMid: 4, dyAtt: 4, dxOutDef: 3, dxOutMid: 3, dxOutAtt: 2, pressBias: -5 },
  'fm-stopping-wide-centre-back': { dyDef: -3, dyMid: -4, dyAtt: -5, dxOutDef: 3, dxOutMid: 3, dxOutAtt: 2, ballPullX: 0.1, pressBias: 6 },

  // Latéraux & pistons (IP)
  'fm-full-back': { dyDef: 0, dyMid: -2, dyAtt: -4, dxOutDef: 1, dxOutMid: 2, dxOutAtt: 2 },
  'fm-inside-full-back': { dyDef: 2, dyMid: 3, dyAtt: 2, dxOutDef: -12, dxOutMid: -14, dxOutAtt: -10 },
  'fm-inside-wing-back': { dyDef: -4, dyMid: -8, dyAtt: -7, dxOutDef: -16, dxOutMid: -20, dxOutAtt: -15, ballPullX: 0.12 },
  'fm-playmaking-wing-back': { dyDef: -5, dyMid: -10, dyAtt: -9, dxOutDef: -15, dxOutMid: -20, dxOutAtt: -16, ballPullX: 0.18 },
  'fm-wing-back': { dyDef: -3, dyMid: -9, dyAtt: -13, dxOutDef: 3, dxOutMid: 5, dxOutAtt: 6 },
  'fm-advanced-wing-back': { dyDef: -5, dyMid: -12, dyAtt: -17, dxOutDef: 3, dxOutMid: 6, dxOutAtt: 7 },
  // Latéraux & pistons (OOP)
  'fm-holding-full-back': { dyDef: 2, dyMid: 2, dyAtt: 2, dxOutDef: -2, pressBias: -5 },
  'fm-pressing-full-back': { dyDef: -3, dyMid: -6, dyAtt: -7, pressBias: 8 },
  'fm-holding-wing-back': { dyDef: 3, dyMid: 4, dyAtt: 4, dxOutDef: -2, pressBias: -4 },
  'fm-pressing-wing-back': { dyDef: -3, dyMid: -6, dyAtt: -8, pressBias: 9 },

  // Milieux défensifs (IP)
  'fm-defensive-midfielder': { dyDef: 1, dyMid: 1, dyAtt: 0, ballPullX: 0.08 },
  'fm-half-back': { dyDef: 12, dyMid: 4, dyAtt: 1, dropBetweenCbs: true },
  'fm-deep-lying-playmaker': { dyDef: 4, dyMid: 3, dyAtt: 3, ballPullX: 0.16 },
  'fm-box-to-box-midfielder': { dyDef: -1, dyMid: -9, dyAtt: -14, ballPullX: 0.1 },
  'fm-box-to-box-playmaker': { dyDef: -1, dyMid: -8, dyAtt: -12, ballPullX: 0.18 },
  // Milieux défensifs (OOP)
  'fm-dropping-defensive-midfielder': { dyDef: 7, dyMid: 5, dyAtt: 3, pressBias: -5 },
  'fm-pressing-defensive-midfielder': { dyDef: -4, dyMid: -6, dyAtt: -7, pressBias: 10 },
  'fm-screening-defensive-midfielder': { dyDef: 2, dyMid: 1, dyAtt: 0, pressBias: -2 },
  'fm-wide-covering-defensive-midfielder': { dyDef: 2, dyMid: 1, dyAtt: 0, ballPullX: 0.34, pressBias: 2 },

  // Milieux centraux (IP)
  'fm-central-midfielder': { dyDef: 0, dyMid: -2, dyAtt: -3, ballPullX: 0.08 },
  'fm-advanced-playmaker': { dyDef: -2, dyMid: -6, dyAtt: -9, ballPullX: 0.2, channelPull: 0.35 },
  'fm-midfield-playmaker': { dyDef: 1, dyMid: -1, dyAtt: -3, ballPullX: 0.24 },
  'fm-wide-central-midfielder': { dyDef: 0, dyMid: -3, dyAtt: -6, dxOutDef: 5, dxOutMid: 9, dxOutAtt: 10 },
  // Milieux centraux (OOP)
  'fm-pressing-central-midfielder': { dyDef: -3, dyMid: -6, dyAtt: -8, pressBias: 9 },
  'fm-screening-central-midfielder': { dyDef: 2, dyMid: 2, dyAtt: 1, pressBias: -3 },
  'fm-wide-covering-central-midfielder': { dyDef: 1, dyMid: 0, dyAtt: -1, ballPullX: 0.32, pressBias: 2 },

  // Milieux excentrés & ailiers (IP)
  'fm-wide-midfielder': { dyDef: 0, dyMid: -2, dyAtt: -4, dxOutDef: 2, dxOutMid: 3, dxOutAtt: 3 },
  'fm-winger': { dyDef: -2, dyMid: -5, dyAtt: -7, dxOutDef: 4, dxOutMid: 7, dxOutAtt: 8 },
  'fm-inside-winger': { dyDef: 0, dyMid: -4, dyAtt: -6, dxOutDef: -4, dxOutMid: -10, dxOutAtt: -13 },
  'fm-playmaking-winger': { dyDef: 2, dyMid: -1, dyAtt: -4, dxOutDef: -7, dxOutMid: -12, dxOutAtt: -14, ballPullX: 0.2 },
  'fm-wide-forward': { dyDef: -4, dyMid: -8, dyAtt: -10, dxOutDef: -1, dxOutMid: -3, dxOutAtt: -5 },
  'fm-inside-forward': { dyDef: -2, dyMid: -6, dyAtt: -9, dxOutDef: -6, dxOutMid: -14, dxOutAtt: -18 },
  // Milieux excentrés & ailiers (OOP)
  'fm-wide-midfielder-oop': {},
  'fm-tracking-wide-midfielder': { dyDef: 12, dyMid: 10, dyAtt: 7, dxOutDef: 1, farSideDxOut: -3, pressBias: -1 },
  'fm-wide-outlet-wide-midfielder': { dyDef: -14, dyMid: -12, dyAtt: -8, dxOutDef: 7, dxOutMid: 7, dxOutAtt: 6, pressBias: -9 },
  'fm-tracking-winger': { dyDef: 15, dyMid: 12, dyAtt: 8, dxOutDef: 1, farSideDxOut: -3, pressBias: 0 },
  'fm-wide-outlet-winger': { dyDef: -16, dyMid: -14, dyAtt: -10, dxOutDef: 8, dxOutMid: 8, dxOutAtt: 6, pressBias: -10 },
  'fm-inside-outlet-winger': { dyDef: -15, dyMid: -13, dyAtt: -9, dxOutDef: -10, dxOutMid: -11, dxOutAtt: -9, pressBias: -10 },

  // Milieux offensifs axiaux (IP)
  'fm-attacking-midfielder': { dyDef: -1, dyMid: -4, dyAtt: -6, ballPullX: 0.14 },
  'fm-channel-midfielder': { dyDef: -1, dyMid: -5, dyAtt: -8, channelPull: 0.75, ballPullX: 0.12 },
  'fm-free-role': { dyDef: 1, dyMid: -1, dyAtt: -3, ballPullX: 0.34, ballPullY: 0.18 },
  'fm-second-striker': { dyDef: -3, dyMid: -8, dyAtt: -11, ballPullX: 0.08 },
  // Milieux offensifs axiaux (OOP)
  'fm-tracking-attacking-midfielder': { dyDef: 9, dyMid: 7, dyAtt: 4, pressBias: 4 },
  'fm-central-outlet-attacking-midfielder': { dyDef: -11, dyMid: -9, dyAtt: -6, dxOutDef: -5, dxOutMid: -4, pressBias: -10 },
  'fm-splitting-outlet-attacking-midfielder': { dyDef: -11, dyMid: -9, dyAtt: -6, channelPull: 0.75, pressBias: -10 },

  // Buteurs (IP)
  'fm-centre-forward': { dyDef: 0, dyMid: -1, dyAtt: -2, ballPullX: 0.08 },
  'fm-channel-forward': { dyDef: -1, dyMid: -2, dyAtt: -3, channelPull: 0.85, ballPullX: 0.18 },
  'fm-deep-lying-forward': { dyDef: 8, dyMid: 10, dyAtt: 6, ballPullX: 0.15, ballPullY: 0.14 },
  'fm-false-nine': { dyDef: 13, dyMid: 16, dyAtt: 11, ballPullX: 0.22, ballPullY: 0.22 },
  'fm-poacher': { dyDef: -3, dyMid: -4, dyAtt: -5, dxOutDef: -4, dxOutMid: -5, dxOutAtt: -5 },
  'fm-target-forward': { dyDef: 2, dyMid: 1, dyAtt: -1, dxOutDef: -3, dxOutMid: -3, dxOutAtt: -3 },
  // Buteurs (OOP)
  'fm-tracking-centre-forward': { dyDef: 11, dyMid: 9, dyAtt: 5, pressBias: 5 },
  'fm-central-outlet-centre-forward': { dyDef: -9, dyMid: -8, dyAtt: -5, dxOutDef: -6, dxOutMid: -5, pressBias: -10 },
  'fm-splitting-outlet-centre-forward': { dyDef: -9, dyMid: -8, dyAtt: -5, channelPull: 0.85, pressBias: -10 },
}

const OOP_ROLES = new Set(FM_ROLES.filter((r) => r.phase === 'oop').map((r) => r.id))

/** Profil d'un rôle dans une phase : un rôle avec ballon utilisé sans ballon tient simplement sa place. */
function profileOf(roleId: string, phase: Phase): RoleProfile {
  if (phase === 'oop' && !OOP_ROLES.has(roleId)) return roleId === 'fm-goalkeeper' ? { gkSweepFactor: 0.5, ballPullX: 0.08 } : {}
  return ROLE_PROFILES[roleId] ?? {}
}

const MENTALITY_SHIFT: Record<Mentality, number> = {
  very_defensive: 6.5,
  defensive: 4.2,
  cautious: 2,
  balanced: 0,
  positive: -2.5,
  attacking: -5,
  very_attacking: -7.5,
}

const WIDTH_SCALE_IP: Record<WidthLevel, number> = {
  much_narrower: 0.68,
  narrower: 0.84,
  standard: 1,
  wider: 1.13,
  much_wider: 1.26,
}

const DEF_LINE_SHIFT: Record<DefensiveLine, number> = {
  much_lower: 10,
  lower: 5,
  standard: 0,
  higher: -6,
  much_higher: -12,
}

const ENG_LINE_SHIFT: Record<EngagementLine, number> = {
  low_block: 11,
  mid_block: 0,
  high_press: -9,
}

const PRESS_SCALE: Record<TriggerPressLevel, { factor: number; maxPressers: number }> = {
  much_less_often: { factor: 0.45, maxPressers: 1 },
  less_often: { factor: 0.72, maxPressers: 1 },
  standard: { factor: 1, maxPressers: 2 },
  more_often: { factor: 1.28, maxPressers: 2 },
  much_more_often: { factor: 1.55, maxPressers: 2 },
}

const DEFENDERS: ReadonlySet<Position> = new Set(['DL', 'DC', 'DR', 'WBL', 'WBR'])
const WIDE_BACKS: ReadonlySet<Position> = new Set(['DL', 'DR', 'WBL', 'WBR'])
const WIDE_ATTACKERS: ReadonlySet<Position> = new Set(['ML', 'MR', 'AML', 'AMR'])

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v
}

function smoothstep(u: number): number {
  const c = clamp(u, 0, 1)
  return c * c * (3 - 2 * c)
}

/** Ramène les coordonnées du ballon dans la zone jouable [5, 95]. */
export function clampBall(ball: BallPosition): BallPosition {
  return {
    x: clamp(Number.isFinite(ball.x) ? ball.x : 50, 5, 95),
    y: clamp(Number.isFinite(ball.y) ? ball.y : 50, 5, 95),
  }
}

/** Tiers vertical et couloir horizontal correspondant à une position de ballon. */
export function zoneForBall(ball: BallPosition): { third: PitchThird; lane: PitchLane } {
  const third: PitchThird = ball.y < 33.33 ? 'attacking' : ball.y > 66.67 ? 'defensive' : 'middle'
  const lane: PitchLane = ball.x < 33.33 ? 'left' : ball.x > 66.67 ? 'right' : 'centre'
  return { third, lane }
}

/** Poids continus (somme = 1) des trois tiers verticaux à partir de `ball.y`. */
function thirdWeights(y: number): { wDef: number; wMid: number; wAtt: number } {
  const t = clamp((y - 18) / 64, 0, 1)
  if (t <= 0.5) {
    const s = smoothstep(t * 2)
    return { wAtt: 1 - s, wMid: s, wDef: 0 }
  }
  const s = smoothstep((t - 0.5) * 2)
  return { wAtt: 0, wMid: 1 - s, wDef: s }
}

/** Décalage vertical de base en phase avec ballon selon la ligne du terrain (row 0 = ST … row 5 = GK). */
function ipRowShift(row: number, wDef: number, wMid: number, wAtt: number): number {
  switch (row) {
    case 5: return wDef * -1 + wMid * -4.5 + wAtt * -8
    case 4: return wDef * 4 + wMid * -11 + wAtt * -23
    case 3: return wDef * 3 + wMid * -10 + wAtt * -20
    case 2: return wDef * 1.5 + wMid * -8 + wAtt * -15.5
    case 1: return wDef * 3 + wMid * -5 + wAtt * -9
    default: return wDef * 4 + wMid * -1 + wAtt * -2.5
  }
}

/** Côté latéral du joueur : -1 (gauche), 0 (axe), +1 (droite). */
function sideSign(baseX: number): number {
  const d = baseX - 50
  if (d < -1) return -1
  if (d > 1) return 1
  return 0
}

/** Demi-espace cible en x pour un joueur ou le côté du ballon. */
function targetChannelX(baseX: number, ballX: number): number {
  const s = sideSign(baseX)
  if (s < 0) return 31
  if (s > 0) return 69
  return ballX < 50 ? 33 : 67
}

function hasInst(list: readonly PlayerInstructionKey[] | undefined, key: PlayerInstructionKey): boolean {
  return !!list && list.includes(key)
}

interface WorkingPlayer {
  slotId: string
  position: Position
  roleId: string
  row: number
  baseX: number
  baseY: number
  x: number
  y: number
  instructions: readonly PlayerInstructionKey[]
  profile: RoleProfile
  isPressing: boolean
  isBallHolder: boolean
}

/**
 * Calcule les positions dynamiques de tous les postes de la tactique selon :
 * - la phase active (`ip` = avec ballon, `oop` = sans ballon),
 * - la position continue du ballon (`ball`),
 * - les consignes d'équipe et individuelles,
 * - les profils tactiques spécifiques de chaque rôle FM26/27.
 */
export function computeDynamicPositions(
  slots: TacticSlot[],
  phase: Phase,
  ball: BallPosition,
  instructions?: TacticInstructions,
): VisualizerSnapshot {
  const b = clampBall(ball)
  const team = instructions?.team ?? DEFAULT_TEAM_INSTRUCTIONS
  const { wDef, wMid, wAtt } = thirdWeights(b.y)
  const ballOffsetX = (b.x - 50) / 50
  const zone = zoneForBall(b)

  const items: WorkingPlayer[] = slots.map((slot) => {
    const shape = phase === 'ip' ? slot : slot.oop
    const base = cellCenter(shape.row, shape.col)
    const position = positionAt(shape.row, shape.col) ?? 'MC'
    return {
      slotId: slot.slotId,
      position,
      roleId: shape.roleId,
      row: shape.row,
      baseX: base.x,
      baseY: base.y,
      x: base.x,
      y: base.y,
      instructions: slot.instructions ?? [],
      profile: profileOf(shape.roleId, phase),
      isPressing: false,
      isBallHolder: false,
    }
  })

  const outfield = items.filter((p) => p.position !== 'GK')
  const minBaseY = outfield.length ? Math.min(...outfield.map((p) => p.baseY)) : 10
  const maxBaseY = outfield.length ? Math.max(...outfield.map((p) => p.baseY)) : 74
  const baseSpanY = Math.max(12, maxBaseY - minBaseY)

  // Repères de bloc OOP calculés une fois pour tous les joueurs.
  const defLineOffset = DEF_LINE_SHIFT[team.defensiveLine]
    + (team.defensiveLineAction === 'drop_off_more' ? 2.5 : team.defensiveLineAction === 'step_up_more' ? -2.5 : 0)
  const engLineOffset = ENG_LINE_SHIFT[team.lineOfEngagement]
  const oopDefTargetY = wDef * (78 + defLineOffset * 0.55)
    + wMid * (66 + defLineOffset * 0.85)
    + wAtt * (53 + defLineOffset)
  const oopEngTargetY = wDef * (48 + engLineOffset * 0.45)
    + wMid * (32 + engLineOffset * 0.85)
    + wAtt * (18 + engLineOffset * 0.9)
  const oopClampedDefY = clamp(oopDefTargetY, 36, 86)
  const oopClampedEngY = clamp(oopEngTargetY, 8, oopClampedDefY - 19)

  // Facteur de largeur d'équipe.
  let widthScale = phase === 'ip' ? WIDTH_SCALE_IP[team.attackingWidth] : 0.72
  if (phase === 'ip') {
    if (team.progressThrough === 'both_flanks') widthScale *= 1.07
    else if (team.progressThrough === 'middle') widthScale *= 0.91
  } else {
    const activeTrap = wAtt > wMid ? team.highPressTrap : team.midBlockTrap
    if (activeTrap === 'trap_outside') widthScale = 0.63
    else if (activeTrap === 'trap_inside') widthScale = 0.8
  }

  for (const p of items) {
    const side = sideSign(p.baseX)
    const sideMatch = side === 0 ? 0 : side * ballOffsetX
    const nearBallSide = Math.max(0, sideMatch)
    const farBallSide = Math.max(0, -sideMatch)
    const dxCenter = p.baseX - 50
    const prof = p.profile
    const isGk = p.position === 'GK'

    const roleDy = wDef * (prof.dyDef ?? 0) + wMid * (prof.dyMid ?? 0) + wAtt * (prof.dyAtt ?? 0)
    const roleDxOut = wDef * (prof.dxOutDef ?? 0) + wMid * (prof.dxOutMid ?? 0) + wAtt * (prof.dxOutAtt ?? 0)

    if (phase === 'ip') {
      // --- PHASE AVEC BALLON ---
      const holdDamp = hasInst(p.instructions, 'hold_position') ? 0.45 : 1
      let dy = ipRowShift(p.row, wDef, wMid, wAtt)

      // Mentalité : pousse l'équipe plus haut ou plus bas (faible effet sur le gardien).
      const mentalityFactor = isGk ? 0.25 : p.row === 4 ? 0.85 : 1
      dy += MENTALITY_SHIFT[team.mentality] * mentalityFactor

      // Stratégie de relance dans le premier tiers.
      if (wDef > 0) {
        if (team.buildUpStrategy === 'play_through_press') {
          if (isGk) dy += -1.5 * wDef
          else if (p.row === 4) dy += 2 * wDef
          else if (p.row === 3) dy += 3.5 * wDef
          else if (p.row === 2) dy += 2 * wDef
        } else if (team.buildUpStrategy === 'bypass_press') {
          if (p.row === 2) dy += -2.5 * wDef
          else if (p.row === 1) dy += -4 * wDef
          else if (p.row === 0) dy += -4.5 * wDef
        }
      }

      // Décalage spécifique du rôle (amorti en avant si "Hold Position").
      dy += roleDy < 0 ? roleDy * holdDamp : roleDy
      if (prof.ballSideDy) dy += prof.ballSideDy * nearBallSide * (wMid + wAtt)

      // Consignes individuelles verticales.
      const progressWeight = 0.4 + 0.6 * (wMid + wAtt)
      if (hasInst(p.instructions, 'get_further_forward')) dy += -7 * progressWeight
      if (hasInst(p.instructions, 'hold_position')) dy += 5 * progressWeight

      // Largeur & coulissage latéral mesuré.
      let x = isGk ? 50 + ballOffsetX * 3 : 50 + dxCenter * widthScale
      if (!isGk) {
        x += ballOffsetX * (p.row === 4 ? 6.5 : 9)
        if (team.progressThrough === 'left') x += -3 * (wMid + wAtt)
        else if (team.progressThrough === 'right') x += 3 * (wMid + wAtt)
      }

      // Déplacements latéraux du rôle.
      x += side * roleDxOut
      if (prof.ballSideDxOut) x += side * prof.ballSideDxOut * nearBallSide * (wMid + wAtt)
      if (prof.farSideDxOut) x += side * prof.farSideDxOut * farBallSide

      // Dédoublements (overlap / underlap).
      const runWeight = wMid * 0.8 + wAtt
      const matchLeft = side < 0 && (team.supportingRuns === 'overlap_left' || team.supportingRuns === 'overlap_both')
      const matchRight = side > 0 && (team.supportingRuns === 'overlap_right' || team.supportingRuns === 'overlap_both')
      const underLeft = side < 0 && (team.supportingRuns === 'underlap_left' || team.supportingRuns === 'underlap_both')
      const underRight = side > 0 && (team.supportingRuns === 'underlap_right' || team.supportingRuns === 'underlap_both')
      if (matchLeft || matchRight) {
        if (WIDE_BACKS.has(p.position)) {
          dy += -7 * runWeight
          x += side * 4.5 * runWeight
        } else if (WIDE_ATTACKERS.has(p.position)) {
          x -= side * 5 * runWeight
        }
      } else if (underLeft || underRight) {
        if (WIDE_BACKS.has(p.position)) {
          dy += -5 * runWeight
          x -= side * 7 * runWeight
        } else if (WIDE_ATTACKERS.has(p.position)) {
          x += side * 3.5 * runWeight
        }
      }

      // Attraction vers le ballon / demi-espace.
      if (prof.channelPull) {
        const chX = targetChannelX(p.baseX, b.x)
        x += (chX - x) * prof.channelPull * (0.45 + 0.55 * (wMid + wAtt))
      }
      if (prof.ballPullX) x += (b.x - x) * prof.ballPullX
      if (prof.ballPullY) dy += (b.y - (p.baseY + dy)) * prof.ballPullY

      // Consignes individuelles de largeur et de liberté.
      if (hasInst(p.instructions, 'stay_wider')) x += side * 7.5
      if (hasInst(p.instructions, 'sit_narrower')) x -= side * 7.5
      if (hasInst(p.instructions, 'move_into_channels')) {
        const chX = targetChannelX(p.baseX, b.x)
        x += (chX - x) * 0.55
      }
      if (hasInst(p.instructions, 'cut_inside_with_ball')) x -= side * 5 * (wMid + wAtt)
      if (hasInst(p.instructions, 'run_wide_with_ball')) x += side * 5 * (wMid + wAtt)

      let y = p.baseY + dy
      if (hasInst(p.instructions, 'roam_from_position')) {
        x += (b.x - x) * 0.16
        y += (b.y - y) * 0.1
      }

      p.x = x
      p.y = y
    } else {
      // --- PHASE SANS BALLON ---
      if (isGk) {
        // Le sweeper keeper s'avance nettement avec une ligne haute ; le line-holding keeper reste près du but.
        const highLineBonus = Math.max(0, -defLineOffset) * 0.62
        const ballUpBonus = (wMid * 2.5 + wAtt * 5) * (prof.gkSweepFactor ?? 0.35)
        const baseGkY = 92.5
        const sweep = (prof.gkSweepFactor ?? 0.35) * (highLineBonus + ballUpBonus)
        p.y = clamp(baseGkY - sweep, 78, 95)
        p.x = 50 + ballOffsetX * (4 + (prof.ballPullX ?? 0.06) * 20)
        continue
      }

      // Position verticale dans le bloc compact entre ligne d'engagement et ligne défensive.
      const rel = (p.baseY - minBaseY) / baseSpanY
      let y = oopClampedEngY + rel * (oopClampedDefY - oopClampedEngY)

      // Empêcher le gardien d'être dépassé et garder le pressing haut sur la relance adverse.
      if (team.preventShortGk && wAtt > 0) {
        if (p.row <= 1) y += -6.5 * wAtt
        else if (p.row === 2) y += -2.5 * wAtt
      }

      // Décalage spécifique du rôle sans ballon (tracking, outlet, stopper, cover…).
      y += roleDy

      // Coulissage horizontal fort et resserrement vers le ballon.
      const blockShiftX = ballOffsetX * (16 + wDef * 4.5)
      let x = 50 + dxCenter * widthScale + blockShiftX
      // L'ailier opposé resserre davantage à l'intérieur pour fermer l'axe.
      x -= side * farBallSide * 5

      // Consigne de gestion des centres dans le dernier tiers défensif.
      if (wDef > 0 && DEFENDERS.has(p.position)) {
        if (team.stopCrosses === 'stop_crosses' && WIDE_BACKS.has(p.position)) {
          x += side * 5.5 * nearBallSide * wDef
          y += -2.5 * nearBallSide * wDef
        } else if (team.stopCrosses === 'invite_crosses') {
          x -= side * 4.5 * wDef
        }
      }

      // Comportements latéraux du rôle.
      x += side * roleDxOut
      if (prof.farSideDxOut) x += side * prof.farSideDxOut * farBallSide
      if (prof.channelPull) {
        const chX = targetChannelX(p.baseX, b.x)
        x += (chX - x) * prof.channelPull * 0.55
      }
      if (prof.ballPullX) x += (b.x - x) * prof.ballPullX * 0.65

      p.x = x
      p.y = y
    }
  }

  // Half-back (IP) : décroche réellement entre les défenseurs centraux lors de la relance.
  if (phase === 'ip' && wDef > 0.05) {
    const cbs = outfield.filter((p) => p.position === 'DC')
    if (cbs.length > 0) {
      const cbAvgY = cbs.reduce((acc, c) => acc + c.y, 0) / cbs.length
      const cbAvgX = cbs.reduce((acc, c) => acc + c.x, 0) / cbs.length
      for (const p of outfield) {
        if (!p.profile.dropBetweenCbs) continue
        // Écarte légèrement les centraux pour libérer l'axe de relance.
        if (cbs.length >= 2) {
          for (const cb of cbs) {
            const s = cb.x < cbAvgX ? -1 : 1
            cb.x += s * 4.5 * wDef
          }
        }
        p.y = p.y * (1 - wDef * 0.85) + (cbAvgY + 1) * (wDef * 0.85)
        p.x = p.x * (1 - wDef * 0.7) + cbAvgX * (wDef * 0.7)
      }
    }
  }

  // Pressing actif en phase sans ballon : 1 à 2 joueurs sortent sur le porteur adverse.
  if (phase === 'oop' && outfield.length > 0) {
    const { factor, maxPressers } = PRESS_SCALE[team.triggerPress]
    const ranked = outfield
      .map((p) => {
        const dist = Math.hypot(p.x - b.x, p.y - b.y)
        const piMore = hasInst(p.instructions, 'trigger_press_more') ? 10 : 0
        const piLess = hasInst(p.instructions, 'trigger_press_less') ? -12 : 0
        const effective = dist - (p.profile.pressBias ?? 0) - piMore - piLess
        return { p, dist, effective }
      })
      .sort((a, z) => a.effective - z.effective)

    const limit = maxPressers >= 2 && ranked.length >= 2 && ranked[1].effective < 28 ? 2 : 1
    for (let i = 0; i < Math.min(limit, ranked.length); i++) {
      const { p, dist } = ranked[i]
      p.isPressing = true
      if (dist > 3) {
        const piBoost = hasInst(p.instructions, 'trigger_press_more') ? 1.35
          : hasInst(p.instructions, 'trigger_press_less') ? 0.55 : 1
        const maxStep = (i === 0 ? 11.5 : 6.5) * factor * piBoost
        const step = Math.min(dist - 3, maxStep)
        p.x += ((b.x - p.x) / dist) * step
        p.y += ((b.y - p.y) / dist) * step
      }
    }
  }

  // Passe anti-chevauchement légère entre joueurs de champ (3 itérations).
  const minSep = 6.8
  for (let iter = 0; iter < 3; iter++) {
    for (let i = 0; i < outfield.length; i++) {
      for (let j = i + 1; j < outfield.length; j++) {
        const a = outfield[i]
        const z = outfield[j]
        const dx = z.x - a.x
        const dy = z.y - a.y
        const d = Math.hypot(dx, dy)
        if (d < minSep) {
          const ux = d > 0.001 ? dx / d : 1
          const uy = d > 0.001 ? dy / d : 0
          const push = (minSep - d) * 0.5
          a.x -= ux * push
          a.y -= uy * push
          z.x += ux * push
          z.y += uy * push
        }
      }
    }
    for (const p of outfield) {
      p.x = clamp(p.x, 6, 94)
      p.y = clamp(p.y, 6, 95)
    }
  }

  // Garde-fou final sur les bornes du terrain et le gardien derrière la ligne défensive.
  const defLineY = computeDefensiveLineY(outfield)
  for (const p of items) {
    p.x = clamp(p.x, 6, 94)
    if (p.position === 'GK') {
      p.y = clamp(p.y, Math.max(defLineY + 6, 78), 95)
    } else {
      p.y = clamp(p.y, 6, 95)
    }
  }

  // Porteur du ballon en phase avec ballon (joueur le plus proche dans un rayon raisonnable).
  if (phase === 'ip' && items.length > 0) {
    let best: WorkingPlayer | null = null
    let bestDist = 28
    for (const p of items) {
      const d = Math.hypot(p.x - b.x, p.y - b.y)
      if (d < bestDist) {
        bestDist = d
        best = p
      }
    }
    if (best) best.isBallHolder = true
  }

  const players: VisualizerPlayer[] = items.map((p) => ({
    slotId: p.slotId,
    position: p.position,
    roleId: p.roleId,
    baseX: round2(p.baseX),
    baseY: round2(p.baseY),
    x: round2(p.x),
    y: round2(p.y),
    isPressing: p.isPressing,
    isBallHolder: p.isBallHolder,
    shiftDistance: round2(Math.hypot(p.x - p.baseX, p.y - p.baseY)),
  }))

  const finalOutfield = players.filter((p) => p.position !== 'GK')
  const metrics = computeMetrics(finalOutfield, zone)

  return {
    phase,
    ball: { x: round2(b.x), y: round2(b.y) },
    players,
    metrics,
  }
}

function round2(n: number): number {
  return Math.round(n * 100) / 100
}

function computeDefensiveLineY(outfield: { position: Position; y: number }[]): number {
  if (outfield.length === 0) return 75
  const defs = outfield.filter((p) => DEFENDERS.has(p.position))
  const pool = defs.length > 0 ? defs : [...outfield].sort((a, b) => b.y - a.y).slice(0, 4)
  return pool.reduce((acc, p) => acc + p.y, 0) / pool.length
}

function computeMetrics(
  outfield: VisualizerPlayer[],
  zone: { third: PitchThird; lane: PitchLane },
): BlockMetrics {
  if (outfield.length === 0) {
    return { defensiveLineY: 75, engagementLineY: 20, width: 0, depth: 0, ...zone }
  }
  const defensiveLineY = round2(computeDefensiveLineY(outfield))
  const highest = [...outfield].sort((a, b) => a.y - b.y).slice(0, Math.min(3, outfield.length))
  const engagementLineY = round2(highest.reduce((acc, p) => acc + p.y, 0) / highest.length)
  const xs = outfield.map((p) => p.x)
  const ys = outfield.map((p) => p.y)
  const width = round2(Math.max(...xs) - Math.min(...xs))
  const depth = round2(Math.max(...ys) - Math.min(...ys))
  return { defensiveLineY, engagementLineY, width, depth, ...zone }
}
