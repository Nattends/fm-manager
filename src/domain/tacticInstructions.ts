import type { Position } from './positions'
import type { Phase, TacticSlot } from './types'

/**
 * Consignes tactiques FM26/27 : mentalité, consignes d'équipe (avec / sans ballon)
 * et consignes individuelles par poste, plus le diagnostic produit par l'optimiseur.
 */

export const MENTALITIES = [
  'very_defensive',
  'defensive',
  'cautious',
  'balanced',
  'positive',
  'attacking',
  'very_attacking',
] as const
export type Mentality = (typeof MENTALITIES)[number]

export const WIDTH_LEVELS = ['much_narrower', 'narrower', 'standard', 'wider', 'much_wider'] as const
export type WidthLevel = (typeof WIDTH_LEVELS)[number]

export const PASSING_LEVELS = ['much_shorter', 'shorter', 'standard', 'more_direct', 'much_more_direct'] as const
export type PassingLevel = (typeof PASSING_LEVELS)[number]

export const TEMPO_LEVELS = ['much_lower', 'lower', 'standard', 'higher', 'much_higher'] as const
export type TempoLevel = (typeof TEMPO_LEVELS)[number]

export const ATTACKING_TRANSITION_OPTIONS = ['hold_shape', 'standard', 'counter'] as const
export type AttackingTransitionOption = (typeof ATTACKING_TRANSITION_OPTIONS)[number]

export const CREATIVE_FREEDOM_OPTIONS = ['more_disciplined', 'balanced', 'be_more_expressive'] as const
export type CreativeFreedom = (typeof CREATIVE_FREEDOM_OPTIONS)[number]

export const TIME_WASTING_LEVELS = ['never', 'standard', 'frequently'] as const
export type TimeWastingLevel = (typeof TIME_WASTING_LEVELS)[number]

export const SET_PIECES_OPTIONS = ['keep_ball_in_play', 'balanced', 'play_for_set_pieces'] as const
export type SetPiecesOption = (typeof SET_PIECES_OPTIONS)[number]

export const PATIENCE_OPTIONS = ['work_ball_into_box', 'standard', 'hit_early_crosses'] as const
export type PatienceOption = (typeof PATIENCE_OPTIONS)[number]

export const SHOTS_FROM_DISTANCE_OPTIONS = ['discourage_long_shots', 'balanced', 'shoot_on_sight'] as const
export type ShotsFromDistanceOption = (typeof SHOTS_FROM_DISTANCE_OPTIONS)[number]

export const CROSSING_OPTIONS = ['balanced', 'low_crosses', 'whipped_crosses', 'floated_crosses'] as const
export type CrossingOption = (typeof CROSSING_OPTIONS)[number]

export const DRIBBLING_OPTIONS = ['dribble_less', 'balanced', 'run_at_defence'] as const
export type DribblingOption = (typeof DRIBBLING_OPTIONS)[number]

export const SUPPORTING_RUNS_OPTIONS = [
  'balanced',
  'overlap_left',
  'overlap_right',
  'overlap_both',
  'underlap_left',
  'underlap_right',
  'underlap_both',
] as const
export type SupportingRunsOption = (typeof SUPPORTING_RUNS_OPTIONS)[number]

export const PROGRESS_THROUGH_OPTIONS = ['balanced', 'left', 'right', 'both_flanks', 'middle'] as const
export type ProgressThroughOption = (typeof PROGRESS_THROUGH_OPTIONS)[number]

export const PASS_RECEPTION_OPTIONS = ['pass_to_feet', 'balanced', 'pass_into_space'] as const
export type PassReceptionOption = (typeof PASS_RECEPTION_OPTIONS)[number]

export const BUILDUP_STRATEGY_OPTIONS = ['play_through_press', 'balanced', 'bypass_press'] as const
export type BuildUpStrategyOption = (typeof BUILDUP_STRATEGY_OPTIONS)[number]

export const GOAL_KICKS_OPTIONS = ['short', 'mixed', 'long'] as const
export type GoalKicksOption = (typeof GOAL_KICKS_OPTIONS)[number]

export const GK_SPEEDS = ['slow_pace_down', 'balanced', 'distribute_quickly'] as const
export type GkSpeed = (typeof GK_SPEEDS)[number]

export const GK_DISTRIBUTIONS = [
  'balanced',
  'short',
  'centre_backs',
  'full_backs',
  'playmaker',
  'flanks',
  'target_forward',
  'over_opposition_defence',
] as const
export type GkDistribution = (typeof GK_DISTRIBUTIONS)[number]

export const ENGAGEMENT_LINES = ['low_block', 'mid_block', 'high_press'] as const
export type EngagementLine = (typeof ENGAGEMENT_LINES)[number]

export const DEFENSIVE_LINES = ['much_lower', 'lower', 'standard', 'higher', 'much_higher'] as const
export type DefensiveLine = (typeof DEFENSIVE_LINES)[number]

export const DEFENSIVE_LINE_ACTIONS = ['drop_off_more', 'balanced', 'step_up_more'] as const
export type DefensiveLineAction = (typeof DEFENSIVE_LINE_ACTIONS)[number]

export const TRIGGER_PRESS_LEVELS = ['much_less_often', 'less_often', 'standard', 'more_often', 'much_more_often'] as const
export type TriggerPressLevel = (typeof TRIGGER_PRESS_LEVELS)[number]

export const TRANSITION_LOST_OPTIONS = ['regroup', 'balanced', 'counter_press'] as const
export type TransitionLostOption = (typeof TRANSITION_LOST_OPTIONS)[number]

export const TACKLING_OPTIONS = ['stay_on_feet', 'balanced', 'get_stuck_in'] as const
export type TacklingOption = (typeof TACKLING_OPTIONS)[number]

export const PRESSING_TRAP_OPTIONS = ['balanced', 'trap_outside', 'trap_inside'] as const
export type PressingTrapOption = (typeof PRESSING_TRAP_OPTIONS)[number]

export const STOP_CROSSES_OPTIONS = ['stop_crosses', 'balanced', 'invite_crosses'] as const
export type StopCrossesOption = (typeof STOP_CROSSES_OPTIONS)[number]

/** Consignes d'équipe FM26/27 : mentalité + phases avec et sans ballon. */
export interface TeamInstructions {
  mentality: Mentality
  // Avec ballon — Overview
  passingDirectness: PassingLevel
  tempo: TempoLevel
  attackingWidth: WidthLevel
  attackingTransition: AttackingTransitionOption
  creativeFreedom: CreativeFreedom
  timeWasting: TimeWastingLevel
  playForSetPieces: SetPiecesOption
  // Avec ballon — Final Third
  patience: PatienceOption
  shotsFromDistance: ShotsFromDistanceOption
  crossing: CrossingOption
  finalThirdDribbling: DribblingOption
  // Avec ballon — Progression
  supportingRuns: SupportingRunsOption
  progressionDribbling: DribblingOption
  progressThrough: ProgressThroughOption
  passReception: PassReceptionOption
  // Avec ballon — Buildup
  buildUpStrategy: BuildUpStrategyOption
  goalKicks: GoalKicksOption
  gkSpeed: GkSpeed
  gkDistribution: GkDistribution
  // Sans ballon — Overview
  lineOfEngagement: EngagementLine
  defensiveLine: DefensiveLine
  defensiveLineAction: DefensiveLineAction
  triggerPress: TriggerPressLevel
  inTransitionLost: TransitionLostOption
  tackling: TacklingOption
  // Sans ballon — High Press
  preventShortGk: boolean
  highPressTrap: PressingTrapOption
  // Sans ballon — Mid Block
  midBlockTrap: PressingTrapOption
  // Sans ballon — Low Block
  stopCrosses: StopCrossesOption
}

export const DEFAULT_TEAM_INSTRUCTIONS: TeamInstructions = {
  mentality: 'balanced',
  passingDirectness: 'standard',
  tempo: 'standard',
  attackingWidth: 'standard',
  attackingTransition: 'standard',
  creativeFreedom: 'balanced',
  timeWasting: 'standard',
  playForSetPieces: 'balanced',
  patience: 'standard',
  shotsFromDistance: 'balanced',
  crossing: 'balanced',
  finalThirdDribbling: 'balanced',
  supportingRuns: 'balanced',
  progressionDribbling: 'balanced',
  progressThrough: 'balanced',
  passReception: 'balanced',
  buildUpStrategy: 'balanced',
  goalKicks: 'mixed',
  gkSpeed: 'balanced',
  gkDistribution: 'balanced',
  lineOfEngagement: 'mid_block',
  defensiveLine: 'standard',
  defensiveLineAction: 'balanced',
  triggerPress: 'standard',
  inTransitionLost: 'balanced',
  tackling: 'balanced',
  preventShortGk: false,
  highPressTrap: 'balanced',
  midBlockTrap: 'balanced',
  stopCrosses: 'balanced',
}

/** Toutes les consignes individuelles FM26/27 gérées par l'application. */
export const PLAYER_INSTRUCTION_KEYS = [
  // Avec ballon — Passes (Passing Risk & Passing Strategy ; aussi disponibles sur gardien selon le rôle)
  'take_more_risks',
  'take_fewer_risks',
  'pass_it_shorter',
  'more_direct_passes',
  // Avec ballon — Tirs & dribbles (Shooting, Dribbling Frequency, Dribbling Direction)
  'shoot_more_often',
  'shoot_less_often',
  'dribble_more',
  'dribble_less',
  'cut_inside_with_ball',
  'run_wide_with_ball',
  // Avec ballon — Largeur, courses, liberté & jeu dos au but
  'stay_wider',
  'sit_narrower',
  'move_into_channels',
  'get_further_forward',
  'hold_position',
  'roam_from_position',
  'hold_up_ball',
  // Avec ballon — Centres (Crossing Strategy & Cross From)
  'cross_more_often',
  'cross_less_often',
  'cross_from_deep',
  'cross_from_byline',
  // Sans ballon — Pressing, marquage & tacles (jamais sur gardien)
  'trigger_press_more',
  'trigger_press_less',
  'mark_tighter',
  'tackle_harder',
  'ease_off_tackles',
] as const

export type PlayerInstructionKey = (typeof PLAYER_INSTRUCTION_KEYS)[number]

export interface PlayerInstructionDef {
  key: PlayerInstructionKey
  phase: Phase
  /** Groupe d'exclusion mutuelle (une carte FM27 : deux consignes du même groupe ne s'activent pas ensemble). */
  group: string
  /** Postes autorisés (`all` = tous y compris gardien, `outfield` = tous les joueurs de champ). */
  positions: 'all' | 'outfield' | Position[]
}

const WIDE_AND_FB: Position[] = ['DL', 'DR', 'WBL', 'WBR', 'ML', 'MR', 'AML', 'AMR']
const CAN_SHOOT: Position[] = ['DL', 'DR', 'WBL', 'WBR', 'DM', 'MC', 'ML', 'MR', 'AMC', 'AML', 'AMR', 'ST']
const WIDE_CARRIERS: Position[] = ['ML', 'MR', 'AML', 'AMR', 'AMC', 'ST']
const CHANNEL_RUNNERS: Position[] = ['MC', 'AMC', 'AML', 'AMR', 'ST']
const FORWARD_RUNNERS: Position[] = ['DL', 'DR', 'WBL', 'WBR', 'DM', 'MC', 'ML', 'MR', 'AMC', 'AML', 'AMR']
const ROAMERS: Position[] = ['WBL', 'WBR', 'DM', 'MC', 'ML', 'MR', 'AMC', 'AML', 'AMR', 'ST']
const HOLD_UP_POSITIONS: Position[] = ['AMC', 'ST']

export const PLAYER_INSTRUCTION_DEFS: PlayerInstructionDef[] = [
  // Passes (Passing Risk & Passing Strategy)
  { key: 'take_more_risks', phase: 'ip', group: 'pass_risk', positions: 'all' },
  { key: 'take_fewer_risks', phase: 'ip', group: 'pass_risk', positions: 'all' },
  { key: 'pass_it_shorter', phase: 'ip', group: 'pass_len', positions: 'all' },
  { key: 'more_direct_passes', phase: 'ip', group: 'pass_len', positions: 'all' },
  // Tirs & dribbles
  { key: 'shoot_more_often', phase: 'ip', group: 'shooting', positions: CAN_SHOOT },
  { key: 'shoot_less_often', phase: 'ip', group: 'shooting', positions: CAN_SHOOT },
  { key: 'dribble_more', phase: 'ip', group: 'dribbling', positions: 'outfield' },
  { key: 'dribble_less', phase: 'ip', group: 'dribbling', positions: 'outfield' },
  { key: 'cut_inside_with_ball', phase: 'ip', group: 'wide_carry', positions: WIDE_AND_FB },
  { key: 'run_wide_with_ball', phase: 'ip', group: 'wide_carry', positions: WIDE_CARRIERS },
  // Largeur (carte Attacking Width : mutuellement exclusifs), courses (Forward Runs), liberté & jeu dos au but
  { key: 'stay_wider', phase: 'ip', group: 'width', positions: WIDE_AND_FB },
  { key: 'sit_narrower', phase: 'ip', group: 'width', positions: WIDE_AND_FB },
  { key: 'move_into_channels', phase: 'ip', group: 'width', positions: CHANNEL_RUNNERS },
  { key: 'get_further_forward', phase: 'ip', group: 'vertical', positions: FORWARD_RUNNERS },
  { key: 'hold_position', phase: 'ip', group: 'vertical', positions: FORWARD_RUNNERS },
  { key: 'roam_from_position', phase: 'ip', group: 'roam', positions: ROAMERS },
  { key: 'hold_up_ball', phase: 'ip', group: 'hold_up', positions: HOLD_UP_POSITIONS },
  // Centres
  { key: 'cross_more_often', phase: 'ip', group: 'cross_freq', positions: WIDE_AND_FB },
  { key: 'cross_less_often', phase: 'ip', group: 'cross_freq', positions: WIDE_AND_FB },
  { key: 'cross_from_deep', phase: 'ip', group: 'cross_spot', positions: WIDE_AND_FB },
  { key: 'cross_from_byline', phase: 'ip', group: 'cross_spot', positions: WIDE_AND_FB },
  // Sans ballon (toutes verrouillées sur le gardien)
  { key: 'trigger_press_more', phase: 'oop', group: 'press', positions: 'outfield' },
  { key: 'trigger_press_less', phase: 'oop', group: 'press', positions: 'outfield' },
  { key: 'mark_tighter', phase: 'oop', group: 'marking', positions: 'outfield' },
  { key: 'tackle_harder', phase: 'oop', group: 'tackling', positions: 'outfield' },
  { key: 'ease_off_tackles', phase: 'oop', group: 'tackling', positions: 'outfield' },
]

/**
 * Groupes de consignes verrouillés (cadenas 🔒) par chaque rôle FM26/27 : déjà imposés par le rôle
 * (ex. Dribble Less + Make Fewer Runs sur Defensive Midfielder, Trigger Press sur Screening DM,
 * Passing Risk sur No-Nonsense / Ball-Playing GK).
 */
export const ROLE_LOCKED_PI_GROUPS: Record<string, readonly string[]> = {
  // Gardiens (IP)
  'fm-ball-playing-goalkeeper': ['pass_risk'],
  'fm-no-nonsense-goalkeeper': ['pass_risk'],
  // Défenseurs centraux (IP)
  'fm-centre-back': ['dribbling', 'vertical', 'roam'],
  'fm-no-nonsense-centre-back': ['pass_risk', 'dribbling', 'vertical', 'roam'],
  'fm-ball-playing-centre-back': ['pass_risk', 'vertical', 'roam'],
  'fm-wide-centre-back': ['width', 'roam'],
  'fm-advanced-centre-back': ['vertical', 'roam'],
  'fm-overlapping-centre-back': ['width', 'vertical', 'roam'],
  // Défenseurs centraux (OOP)
  'fm-covering-centre-back': ['press'],
  'fm-stopping-centre-back': ['press'],
  'fm-covering-wide-centre-back': ['press'],
  'fm-stopping-wide-centre-back': ['press'],
  // Latéraux & pistons (IP)
  'fm-inside-full-back': ['width', 'wide_carry', 'dribbling', 'vertical', 'cross_freq', 'cross_spot'],
  'fm-inside-wing-back': ['width', 'wide_carry', 'cross_freq', 'cross_spot'],
  'fm-playmaking-wing-back': ['pass_risk', 'width', 'wide_carry'],
  'fm-wing-back': ['width'],
  'fm-advanced-wing-back': ['width', 'vertical', 'dribbling'],
  // Latéraux & pistons (OOP)
  'fm-holding-full-back': ['press'],
  'fm-pressing-full-back': ['press'],
  'fm-holding-wing-back': ['press'],
  'fm-pressing-wing-back': ['press'],
  // Milieux défensifs (IP)
  'fm-defensive-midfielder': ['dribbling', 'vertical', 'roam'],
  'fm-half-back': ['dribbling', 'vertical', 'roam'],
  'fm-deep-lying-playmaker': ['pass_risk', 'vertical'],
  'fm-box-to-box-midfielder': ['vertical'],
  'fm-box-to-box-playmaker': ['pass_risk', 'vertical'],
  // Milieux défensifs (OOP)
  'fm-dropping-defensive-midfielder': ['press'],
  'fm-pressing-defensive-midfielder': ['press'],
  'fm-screening-defensive-midfielder': ['press'],
  // Milieux centraux (IP)
  'fm-midfield-playmaker': ['pass_risk'],
  'fm-advanced-playmaker': ['pass_risk', 'vertical'],
  'fm-wide-central-midfielder': ['width'],
  // Milieux centraux (OOP)
  'fm-pressing-central-midfielder': ['press'],
  'fm-screening-central-midfielder': ['press'],
  // Milieux excentrés & ailiers (IP)
  'fm-winger': ['width', 'dribbling', 'wide_carry'],
  'fm-inside-winger': ['dribbling', 'wide_carry'],
  'fm-playmaking-winger': ['pass_risk', 'width', 'wide_carry'],
  'fm-wide-forward': ['vertical', 'dribbling'],
  'fm-inside-forward': ['width', 'wide_carry', 'vertical', 'dribbling'],
  // Milieux excentrés & ailiers (OOP)
  'fm-wide-outlet-wide-midfielder': ['press', 'marking'],
  'fm-inside-outlet-winger': ['press', 'marking'],
  'fm-wide-outlet-winger': ['press', 'marking'],
  // Milieux offensifs axiaux (IP)
  'fm-channel-midfielder': ['width', 'vertical'],
  'fm-free-role': ['roam', 'pass_risk'],
  'fm-second-striker': ['vertical', 'dribbling'],
  // Milieux offensifs axiaux (OOP)
  'fm-central-outlet-attacking-midfielder': ['press', 'marking'],
  'fm-splitting-outlet-attacking-midfielder': ['press', 'marking'],
  // Buteurs (IP)
  'fm-channel-forward': ['width'],
  'fm-deep-lying-forward': ['hold_up', 'vertical'],
  'fm-false-nine': ['dribbling', 'pass_risk', 'vertical'],
  'fm-poacher': ['dribbling', 'pass_risk', 'roam', 'hold_up'],
  'fm-target-forward': ['hold_up', 'dribbling', 'roam'],
  // Buteurs (OOP)
  'fm-tracking-centre-forward': ['press'],
  'fm-central-outlet-centre-forward': ['press', 'marking'],
  'fm-splitting-outlet-centre-forward': ['press', 'marking'],
}

const DEF_BY_KEY = new Map<PlayerInstructionKey, PlayerInstructionDef>(
  PLAYER_INSTRUCTION_DEFS.map((d) => [d.key, d]),
)

export function isPlayerInstructionKey(v: unknown): v is PlayerInstructionKey {
  return typeof v === 'string' && DEF_BY_KEY.has(v as PlayerInstructionKey)
}

export function playerInstructionDef(key: PlayerInstructionKey): PlayerInstructionDef {
  return DEF_BY_KEY.get(key)!
}

/** Consignes individuelles déjà imposées / verrouillées par les consignes d'équipe extrêmes. */
export function teamLockedPiKeys(team?: TeamInstructions): Set<PlayerInstructionKey> {
  const locked = new Set<PlayerInstructionKey>()
  if (!team) return locked
  if (team.passingDirectness === 'much_shorter') locked.add('pass_it_shorter')
  if (team.passingDirectness === 'much_more_direct') locked.add('more_direct_passes')
  if (team.triggerPress === 'much_more_often') locked.add('trigger_press_more')
  if (team.triggerPress === 'much_less_often') locked.add('trigger_press_less')
  if (team.tackling === 'get_stuck_in') locked.add('tackle_harder')
  if (team.tackling === 'stay_on_feet') locked.add('ease_off_tackles')
  return locked
}

/** Consignes individuelles disponibles (non verrouillées) pour un poste, une phase, un rôle et les consignes d'équipe. */
export function availablePlayerInstructions(
  position: Position,
  phase?: Phase,
  roleId?: string,
  team?: TeamInstructions,
): PlayerInstructionDef[] {
  const lockedGroups = roleId ? ROLE_LOCKED_PI_GROUPS[roleId] : undefined
  const teamLocked = teamLockedPiKeys(team)
  return PLAYER_INSTRUCTION_DEFS.filter((d) => {
    if (phase && d.phase !== phase) return false
    if (lockedGroups?.includes(d.group)) return false
    if (teamLocked.has(d.key)) return false
    if (d.positions === 'all') return true
    if (d.positions === 'outfield') return position !== 'GK'
    return d.positions.includes(position)
  })
}

/** Active ou désactive une consigne individuelle en respectant l'exclusion mutuelle de son groupe. */
export function togglePlayerInstruction(
  current: readonly PlayerInstructionKey[] | undefined,
  key: PlayerInstructionKey,
): PlayerInstructionKey[] {
  const list = [...(current ?? [])]
  if (list.includes(key)) return list.filter((k) => k !== key)
  const group = DEF_BY_KEY.get(key)?.group
  const filtered = group ? list.filter((k) => DEF_BY_KEY.get(k)?.group !== group) : list
  return [...filtered, key]
}

export interface PiSanitizeContext {
  ipPosition: Position
  oopPosition?: Position
  ipRoleId?: string
  oopRoleId?: string
  team?: TeamInstructions
}

/** Filtre les consignes d'un poste pour ne garder que celles valides et non verrouillées pour ses postes et rôles. */
export function sanitizePlayerInstructions(
  list: unknown,
  context?: Position | PiSanitizeContext,
): PlayerInstructionKey[] {
  if (!Array.isArray(list)) return []
  let allowed: Set<PlayerInstructionKey> | null = null
  if (typeof context === 'string') {
    allowed = new Set(availablePlayerInstructions(context).map((d) => d.key))
  } else if (context) {
    const ipAllowed = availablePlayerInstructions(context.ipPosition, 'ip', context.ipRoleId, context.team)
    const oopAllowed = availablePlayerInstructions(context.oopPosition ?? context.ipPosition, 'oop', context.oopRoleId, context.team)
    allowed = new Set([...ipAllowed, ...oopAllowed].map((d) => d.key))
  }
  const out: PlayerInstructionKey[] = []
  const usedGroups = new Set<string>()
  for (const item of list) {
    if (!isPlayerInstructionKey(item)) continue
    if (allowed && !allowed.has(item)) continue
    const def = DEF_BY_KEY.get(item)!
    if (usedGroups.has(def.group)) continue
    usedGroups.add(def.group)
    out.push(item)
  }
  return out
}

export type LeagueTier = 'dominant' | 'strong' | 'average' | 'underdog'

/** Niveau du club par rapport à son championnat (calculé depuis la base de scouting si présente). */
export interface LeagueContext {
  leagueName: string
  ownLevel: number
  leagueLevel: number
  delta: number
  tier: LeagueTier
}

export type TacticalStyleId =
  | 'gegenpress'
  | 'control_possession'
  | 'vertical_tiki_taka'
  | 'fluid_counter'
  | 'direct_counter'
  | 'wing_play'
  | 'mid_block_control'

/** Profil athlétique, technique et tactique du XI retenu (scores sur 20). */
export interface SquadProfile {
  pressing: number
  possession: number
  paceCounter: number
  aerial: number
  crossing: number
  defenceLine: number
  attackThreat: number
}

export type ExplanationCategory =
  | 'shape'
  | 'roles'
  | 'mentality'
  | 'in_possession'
  | 'out_of_possession'
  | 'player_instructions'
  | 'depth'

export interface TacticExplanation {
  category: ExplanationCategory
  title: string
  detail: string
}

/** Résultat d'analyse enregistré avec une tactique générée par l'optimiseur. */
export interface TacticAnalysis {
  styleId: TacticalStyleId
  ipShape: string
  oopShape: string
  leagueContext: LeagueContext | null
  squadProfile: SquadProfile
  scores: {
    xi: number
    depth: number
    balance: number
    styleFit: number
    total: number
  }
  reasons: TacticExplanation[]
}

/** Bloc structuré enregistré dans la colonne `tactics.instructions`. */
export interface TacticInstructions {
  team: TeamInstructions
  analysis?: TacticAnalysis
}

export function defaultTacticInstructions(): TacticInstructions {
  return { team: { ...DEFAULT_TEAM_INSTRUCTIONS } }
}

function pickEnum<T extends string>(value: unknown, allowed: readonly T[], fallback: T): T {
  return typeof value === 'string' && (allowed as readonly string[]).includes(value) ? (value as T) : fallback
}

function pickBool(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback
}

/** Migre les anciens couples `overlapLeft` / `overlapRight` vers `supportingRuns`. */
function migrateSupportingRuns(left: unknown, right: unknown): SupportingRunsOption {
  const l = left === 'overlap' || left === 'underlap' ? left : null
  const r = right === 'overlap' || right === 'underlap' ? right : null
  if (l === 'overlap' && r === 'overlap') return 'overlap_both'
  if (l === 'underlap' && r === 'underlap') return 'underlap_both'
  if (l === 'overlap') return 'overlap_left'
  if (r === 'overlap') return 'overlap_right'
  if (l === 'underlap') return 'underlap_left'
  if (r === 'underlap') return 'underlap_right'
  return 'balanced'
}

/** Normalise un objet JSON quelconque (base, sauvegarde ancienne) en `TeamInstructions` complet. */
export function normalizeTeamInstructions(raw: unknown): TeamInstructions {
  const o = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}
  const d = DEFAULT_TEAM_INSTRUCTIONS

  const legacyTransition = o.inTransitionWon === 'default' ? 'standard' : o.inTransitionWon
  const legacyTimeWasting = o.timeWasting === 'sometimes' ? 'standard' : o.timeWasting
  const legacySetPieces = typeof o.playForSetPieces === 'boolean'
    ? (o.playForSetPieces ? 'play_for_set_pieces' : 'balanced')
    : o.playForSetPieces
  const legacyPatience = o.finalThird === 'work_ball_into_box' || o.finalThird === 'hit_early_crosses' ? o.finalThird : undefined
  const legacyShots = o.finalThird === 'shoot_on_sight' ? 'shoot_on_sight' : undefined
  const legacyDribbling = o.dribbling === 'default' ? 'balanced' : o.dribbling
  const legacyPassReception = o.passIntoSpace === true ? 'pass_into_space' : undefined
  const legacyBuildUp = o.playOutOfDefence === true ? 'play_through_press' : undefined

  return {
    mentality: pickEnum(o.mentality, MENTALITIES, d.mentality),
    passingDirectness: pickEnum(o.passingDirectness, PASSING_LEVELS, d.passingDirectness),
    tempo: pickEnum(o.tempo, TEMPO_LEVELS, d.tempo),
    attackingWidth: pickEnum(o.attackingWidth, WIDTH_LEVELS, d.attackingWidth),
    attackingTransition: pickEnum(o.attackingTransition ?? legacyTransition, ATTACKING_TRANSITION_OPTIONS, d.attackingTransition),
    creativeFreedom: pickEnum(o.creativeFreedom === 'default' ? 'balanced' : o.creativeFreedom, CREATIVE_FREEDOM_OPTIONS, d.creativeFreedom),
    timeWasting: pickEnum(legacyTimeWasting, TIME_WASTING_LEVELS, d.timeWasting),
    playForSetPieces: pickEnum(legacySetPieces, SET_PIECES_OPTIONS, d.playForSetPieces),
    patience: pickEnum(o.patience ?? legacyPatience, PATIENCE_OPTIONS, d.patience),
    shotsFromDistance: pickEnum(o.shotsFromDistance ?? legacyShots, SHOTS_FROM_DISTANCE_OPTIONS, d.shotsFromDistance),
    crossing: pickEnum(o.crossing === 'default' ? 'balanced' : o.crossing, CROSSING_OPTIONS, d.crossing),
    finalThirdDribbling: pickEnum(o.finalThirdDribbling ?? legacyDribbling, DRIBBLING_OPTIONS, d.finalThirdDribbling),
    supportingRuns: pickEnum(
      o.supportingRuns ?? migrateSupportingRuns(o.overlapLeft, o.overlapRight),
      SUPPORTING_RUNS_OPTIONS,
      d.supportingRuns,
    ),
    progressionDribbling: pickEnum(o.progressionDribbling ?? legacyDribbling, DRIBBLING_OPTIONS, d.progressionDribbling),
    progressThrough: pickEnum(
      o.progressThrough ?? (o.focusPlay === 'default' ? 'balanced' : o.focusPlay),
      PROGRESS_THROUGH_OPTIONS,
      d.progressThrough,
    ),
    passReception: pickEnum(o.passReception ?? legacyPassReception, PASS_RECEPTION_OPTIONS, d.passReception),
    buildUpStrategy: pickEnum(o.buildUpStrategy ?? legacyBuildUp, BUILDUP_STRATEGY_OPTIONS, d.buildUpStrategy),
    goalKicks: pickEnum(o.goalKicks, GOAL_KICKS_OPTIONS, d.goalKicks),
    gkSpeed: pickEnum(o.gkSpeed === 'default' ? 'balanced' : o.gkSpeed, GK_SPEEDS, d.gkSpeed),
    gkDistribution: pickEnum(o.gkDistribution === 'default' ? 'balanced' : o.gkDistribution, GK_DISTRIBUTIONS, d.gkDistribution),
    lineOfEngagement: pickEnum(o.lineOfEngagement, ENGAGEMENT_LINES, d.lineOfEngagement),
    defensiveLine: pickEnum(o.defensiveLine, DEFENSIVE_LINES, d.defensiveLine),
    defensiveLineAction: pickEnum(
      o.defensiveLineAction === 'default' ? 'balanced' : o.defensiveLineAction,
      DEFENSIVE_LINE_ACTIONS,
      d.defensiveLineAction,
    ),
    triggerPress: pickEnum(o.triggerPress, TRIGGER_PRESS_LEVELS, d.triggerPress),
    inTransitionLost: pickEnum(
      o.inTransitionLost === 'default' ? 'balanced' : o.inTransitionLost,
      TRANSITION_LOST_OPTIONS,
      d.inTransitionLost,
    ),
    tackling: pickEnum(o.tackling === 'default' ? 'balanced' : o.tackling, TACKLING_OPTIONS, d.tackling),
    preventShortGk: pickBool(o.preventShortGk, d.preventShortGk),
    highPressTrap: pickEnum(
      o.highPressTrap ?? (o.pressingTrap === 'default' ? 'balanced' : o.pressingTrap),
      PRESSING_TRAP_OPTIONS,
      d.highPressTrap,
    ),
    midBlockTrap: pickEnum(
      o.midBlockTrap ?? (o.pressingTrap === 'default' ? 'balanced' : o.pressingTrap),
      PRESSING_TRAP_OPTIONS,
      d.midBlockTrap,
    ),
    stopCrosses: pickEnum(o.stopCrosses === 'default' ? 'balanced' : o.stopCrosses, STOP_CROSSES_OPTIONS, d.stopCrosses),
  }
}

export function normalizeTacticInstructions(raw: unknown): TacticInstructions {
  if (!raw || typeof raw !== 'object') return defaultTacticInstructions()
  const o = raw as Record<string, unknown>
  const team = normalizeTeamInstructions(o.team ?? o)
  const analysis = isValidAnalysis(o.analysis) ? o.analysis : undefined
  return analysis ? { team, analysis } : { team }
}

function isValidAnalysis(v: unknown): v is TacticAnalysis {
  if (!v || typeof v !== 'object') return false
  const a = v as Record<string, unknown>
  return (
    typeof a.styleId === 'string' &&
    typeof a.ipShape === 'string' &&
    typeof a.oopShape === 'string' &&
    typeof a.scores === 'object' && a.scores !== null &&
    Array.isArray(a.reasons)
  )
}

/** Nombre de consignes d'équipe différentes du réglage standard (hors mentalité neutre). */
export function countActiveTeamInstructions(team: TeamInstructions): number {
  const keys = Object.keys(DEFAULT_TEAM_INSTRUCTIONS) as (keyof TeamInstructions)[]
  let count = 0
  for (const k of keys) {
    if (team[k] !== DEFAULT_TEAM_INSTRUCTIONS[k]) count++
  }
  return count
}

/** Bascule une consigne individuelle sur un poste précis sans muter le tableau de slots. */
export function toggleInstructionOnSlots(slots: TacticSlot[], slotId: string, key: PlayerInstructionKey): TacticSlot[] {
  return slots.map((s) => {
    if (s.slotId !== slotId) return s
    const next = togglePlayerInstruction(s.instructions, key)
    return { ...s, instructions: next.length ? next : undefined }
  })
}
