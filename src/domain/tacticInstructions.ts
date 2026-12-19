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

export const TIME_WASTING_LEVELS = ['never', 'sometimes', 'frequently'] as const
export type TimeWastingLevel = (typeof TIME_WASTING_LEVELS)[number]

export const GK_DISTRIBUTIONS = [
  'default',
  'short',
  'centre_backs',
  'full_backs',
  'playmaker',
  'flanks',
  'target_forward',
  'over_opposition_defence',
] as const
export type GkDistribution = (typeof GK_DISTRIBUTIONS)[number]

export const GK_SPEEDS = ['default', 'distribute_quickly', 'slow_pace_down'] as const
export type GkSpeed = (typeof GK_SPEEDS)[number]

export const FOCUS_PLAY_OPTIONS = ['default', 'left', 'right', 'both_flanks', 'middle'] as const
export type FocusPlay = (typeof FOCUS_PLAY_OPTIONS)[number]

export const OVERLAP_OPTIONS = ['default', 'overlap', 'underlap'] as const
export type OverlapOption = (typeof OVERLAP_OPTIONS)[number]

export const CREATIVE_FREEDOM_OPTIONS = ['more_disciplined', 'default', 'be_more_expressive'] as const
export type CreativeFreedom = (typeof CREATIVE_FREEDOM_OPTIONS)[number]

export const DRIBBLING_OPTIONS = ['dribble_less', 'default', 'run_at_defence'] as const
export type DribblingOption = (typeof DRIBBLING_OPTIONS)[number]

export const FINAL_THIRD_OPTIONS = ['default', 'work_ball_into_box', 'hit_early_crosses', 'shoot_on_sight'] as const
export type FinalThirdOption = (typeof FINAL_THIRD_OPTIONS)[number]

export const CROSSING_OPTIONS = ['default', 'low_crosses', 'whipped_crosses', 'floated_crosses'] as const
export type CrossingOption = (typeof CROSSING_OPTIONS)[number]

export const TRANSITION_WON_OPTIONS = ['default', 'counter', 'hold_shape'] as const
export type TransitionWonOption = (typeof TRANSITION_WON_OPTIONS)[number]

export const ENGAGEMENT_LINES = ['low_block', 'mid_block', 'high_press'] as const
export type EngagementLine = (typeof ENGAGEMENT_LINES)[number]

export const DEFENSIVE_LINES = ['much_lower', 'lower', 'standard', 'higher', 'much_higher'] as const
export type DefensiveLine = (typeof DEFENSIVE_LINES)[number]

export const DEFENSIVE_LINE_ACTIONS = ['default', 'step_up_more', 'drop_off_more'] as const
export type DefensiveLineAction = (typeof DEFENSIVE_LINE_ACTIONS)[number]

export const TRIGGER_PRESS_LEVELS = ['much_less_often', 'less_often', 'standard', 'more_often', 'much_more_often'] as const
export type TriggerPressLevel = (typeof TRIGGER_PRESS_LEVELS)[number]

export const TRANSITION_LOST_OPTIONS = ['default', 'counter_press', 'regroup'] as const
export type TransitionLostOption = (typeof TRANSITION_LOST_OPTIONS)[number]

export const TACKLING_OPTIONS = ['stay_on_feet', 'default', 'get_stuck_in'] as const
export type TacklingOption = (typeof TACKLING_OPTIONS)[number]

export const PRESSING_TRAP_OPTIONS = ['default', 'trap_outside', 'trap_inside'] as const
export type PressingTrapOption = (typeof PRESSING_TRAP_OPTIONS)[number]

export const STOP_CROSSES_OPTIONS = ['default', 'stop_crosses', 'invite_crosses'] as const
export type StopCrossesOption = (typeof STOP_CROSSES_OPTIONS)[number]

/** Consignes d'équipe FM26/27 : mentalité + phases avec et sans ballon. */
export interface TeamInstructions {
  mentality: Mentality
  // Avec ballon — Construction & rythme
  attackingWidth: WidthLevel
  passingDirectness: PassingLevel
  tempo: TempoLevel
  playOutOfDefence: boolean
  gkDistribution: GkDistribution
  gkSpeed: GkSpeed
  timeWasting: TimeWastingLevel
  // Avec ballon — Progression & approche
  focusPlay: FocusPlay
  overlapLeft: OverlapOption
  overlapRight: OverlapOption
  passIntoSpace: boolean
  playForSetPieces: boolean
  creativeFreedom: CreativeFreedom
  dribbling: DribblingOption
  // Avec ballon — Dernier tiers & transition offensive
  finalThird: FinalThirdOption
  crossing: CrossingOption
  inTransitionWon: TransitionWonOption
  // Sans ballon — Bloc, pressing & duels
  lineOfEngagement: EngagementLine
  defensiveLine: DefensiveLine
  defensiveLineAction: DefensiveLineAction
  triggerPress: TriggerPressLevel
  preventShortGk: boolean
  inTransitionLost: TransitionLostOption
  tackling: TacklingOption
  pressingTrap: PressingTrapOption
  stopCrosses: StopCrossesOption
}

export const DEFAULT_TEAM_INSTRUCTIONS: TeamInstructions = {
  mentality: 'balanced',
  attackingWidth: 'standard',
  passingDirectness: 'standard',
  tempo: 'standard',
  playOutOfDefence: false,
  gkDistribution: 'default',
  gkSpeed: 'default',
  timeWasting: 'sometimes',
  focusPlay: 'default',
  overlapLeft: 'default',
  overlapRight: 'default',
  passIntoSpace: false,
  playForSetPieces: false,
  creativeFreedom: 'default',
  dribbling: 'default',
  finalThird: 'default',
  crossing: 'default',
  inTransitionWon: 'default',
  lineOfEngagement: 'mid_block',
  defensiveLine: 'standard',
  defensiveLineAction: 'default',
  triggerPress: 'standard',
  preventShortGk: false,
  inTransitionLost: 'default',
  tackling: 'default',
  pressingTrap: 'default',
  stopCrosses: 'default',
}

/** Toutes les consignes individuelles FM26/27 gérées par l'application. */
export const PLAYER_INSTRUCTION_KEYS = [
  // Avec ballon — Gardien
  'roll_it_out',
  'throw_it_long',
  'take_short_kicks',
  'take_long_kicks',
  // Avec ballon — Passes & risque
  'take_more_risks',
  'take_fewer_risks',
  'pass_it_shorter',
  'more_direct_passes',
  // Avec ballon — Tirs & dribbles
  'shoot_more_often',
  'shoot_less_often',
  'dribble_more',
  'dribble_less',
  // Avec ballon — Centres
  'cross_more_often',
  'cross_less_often',
  'cross_from_deep',
  'cross_from_byline',
  // Avec ballon — Placement & déplacements
  'stay_wider',
  'sit_narrower',
  'cut_inside_with_ball',
  'run_wide_with_ball',
  'get_further_forward',
  'hold_position',
  'roam_from_position',
  'move_into_channels',
  // Sans ballon — Pressing & duels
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
  /** Groupe d'exclusion mutuelle (deux consignes du même groupe ne s'activent pas ensemble). */
  group: string
  /** Postes autorisés ; vide = tous les joueurs de champ. */
  positions: 'gk' | 'outfield' | Position[]
}

const WIDE_AND_FB: Position[] = ['DL', 'DR', 'WBL', 'WBR', 'ML', 'MR', 'AML', 'AMR']
const ATTACKING_CHANNELS: Position[] = ['ST', 'AMC', 'AML', 'AMR', 'MC']
const WIDE_CARRIERS: Position[] = ['ST', 'AMC', 'AML', 'AMR', 'ML', 'MR']
const CAN_PUSH_UP: Position[] = ['DL', 'DR', 'WBL', 'WBR', 'DM', 'MC', 'ML', 'MR', 'AMC', 'AML', 'AMR']

export const PLAYER_INSTRUCTION_DEFS: PlayerInstructionDef[] = [
  // Gardien
  { key: 'roll_it_out', phase: 'ip', group: 'gk_dist', positions: 'gk' },
  { key: 'throw_it_long', phase: 'ip', group: 'gk_dist', positions: 'gk' },
  { key: 'take_short_kicks', phase: 'ip', group: 'gk_kick', positions: 'gk' },
  { key: 'take_long_kicks', phase: 'ip', group: 'gk_kick', positions: 'gk' },
  // Passes & risque
  { key: 'take_more_risks', phase: 'ip', group: 'pass_risk', positions: 'outfield' },
  { key: 'take_fewer_risks', phase: 'ip', group: 'pass_risk', positions: 'outfield' },
  { key: 'pass_it_shorter', phase: 'ip', group: 'pass_len', positions: 'outfield' },
  { key: 'more_direct_passes', phase: 'ip', group: 'pass_len', positions: 'outfield' },
  // Tirs & dribbles
  { key: 'shoot_more_often', phase: 'ip', group: 'shooting', positions: 'outfield' },
  { key: 'shoot_less_often', phase: 'ip', group: 'shooting', positions: 'outfield' },
  { key: 'dribble_more', phase: 'ip', group: 'dribbling', positions: 'outfield' },
  { key: 'dribble_less', phase: 'ip', group: 'dribbling', positions: 'outfield' },
  // Centres
  { key: 'cross_more_often', phase: 'ip', group: 'cross_freq', positions: WIDE_AND_FB },
  { key: 'cross_less_often', phase: 'ip', group: 'cross_freq', positions: WIDE_AND_FB },
  { key: 'cross_from_deep', phase: 'ip', group: 'cross_spot', positions: WIDE_AND_FB },
  { key: 'cross_from_byline', phase: 'ip', group: 'cross_spot', positions: WIDE_AND_FB },
  // Placement & mouvements
  { key: 'stay_wider', phase: 'ip', group: 'width', positions: 'outfield' },
  { key: 'sit_narrower', phase: 'ip', group: 'width', positions: 'outfield' },
  { key: 'cut_inside_with_ball', phase: 'ip', group: 'wide_carry', positions: WIDE_AND_FB },
  { key: 'run_wide_with_ball', phase: 'ip', group: 'wide_carry', positions: WIDE_CARRIERS },
  { key: 'get_further_forward', phase: 'ip', group: 'vertical', positions: CAN_PUSH_UP },
  { key: 'hold_position', phase: 'ip', group: 'vertical', positions: 'outfield' },
  { key: 'roam_from_position', phase: 'ip', group: 'roam', positions: 'outfield' },
  { key: 'move_into_channels', phase: 'ip', group: 'channels', positions: ATTACKING_CHANNELS },
  // Sans ballon
  { key: 'trigger_press_more', phase: 'oop', group: 'press', positions: 'outfield' },
  { key: 'trigger_press_less', phase: 'oop', group: 'press', positions: 'outfield' },
  { key: 'mark_tighter', phase: 'oop', group: 'marking', positions: 'outfield' },
  { key: 'tackle_harder', phase: 'oop', group: 'tackling', positions: 'outfield' },
  { key: 'ease_off_tackles', phase: 'oop', group: 'tackling', positions: 'outfield' },
]

const DEF_BY_KEY = new Map<PlayerInstructionKey, PlayerInstructionDef>(
  PLAYER_INSTRUCTION_DEFS.map((d) => [d.key, d]),
)

export function isPlayerInstructionKey(v: unknown): v is PlayerInstructionKey {
  return typeof v === 'string' && DEF_BY_KEY.has(v as PlayerInstructionKey)
}

export function playerInstructionDef(key: PlayerInstructionKey): PlayerInstructionDef {
  return DEF_BY_KEY.get(key)!
}

/** Consignes individuelles disponibles pour un poste (éventuellement filtrées par phase). */
export function availablePlayerInstructions(position: Position, phase?: Phase): PlayerInstructionDef[] {
  return PLAYER_INSTRUCTION_DEFS.filter((d) => {
    if (phase && d.phase !== phase) return false
    if (d.positions === 'gk') return position === 'GK'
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

/** Filtre les consignes d'un poste pour ne garder que celles valides et compatibles avec ce poste. */
export function sanitizePlayerInstructions(
  list: unknown,
  position?: Position,
): PlayerInstructionKey[] {
  if (!Array.isArray(list)) return []
  const allowed = position ? new Set(availablePlayerInstructions(position).map((d) => d.key)) : null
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

/** Normalise un objet JSON quelconque (base, sauvegarde ancienne) en `TeamInstructions` complet. */
export function normalizeTeamInstructions(raw: unknown): TeamInstructions {
  const o = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}
  const d = DEFAULT_TEAM_INSTRUCTIONS
  return {
    mentality: pickEnum(o.mentality, MENTALITIES, d.mentality),
    attackingWidth: pickEnum(o.attackingWidth, WIDTH_LEVELS, d.attackingWidth),
    passingDirectness: pickEnum(o.passingDirectness, PASSING_LEVELS, d.passingDirectness),
    tempo: pickEnum(o.tempo, TEMPO_LEVELS, d.tempo),
    playOutOfDefence: pickBool(o.playOutOfDefence, d.playOutOfDefence),
    gkDistribution: pickEnum(o.gkDistribution, GK_DISTRIBUTIONS, d.gkDistribution),
    gkSpeed: pickEnum(o.gkSpeed, GK_SPEEDS, d.gkSpeed),
    timeWasting: pickEnum(o.timeWasting, TIME_WASTING_LEVELS, d.timeWasting),
    focusPlay: pickEnum(o.focusPlay, FOCUS_PLAY_OPTIONS, d.focusPlay),
    overlapLeft: pickEnum(o.overlapLeft, OVERLAP_OPTIONS, d.overlapLeft),
    overlapRight: pickEnum(o.overlapRight, OVERLAP_OPTIONS, d.overlapRight),
    passIntoSpace: pickBool(o.passIntoSpace, d.passIntoSpace),
    playForSetPieces: pickBool(o.playForSetPieces, d.playForSetPieces),
    creativeFreedom: pickEnum(o.creativeFreedom, CREATIVE_FREEDOM_OPTIONS, d.creativeFreedom),
    dribbling: pickEnum(o.dribbling, DRIBBLING_OPTIONS, d.dribbling),
    finalThird: pickEnum(o.finalThird, FINAL_THIRD_OPTIONS, d.finalThird),
    crossing: pickEnum(o.crossing, CROSSING_OPTIONS, d.crossing),
    inTransitionWon: pickEnum(o.inTransitionWon, TRANSITION_WON_OPTIONS, d.inTransitionWon),
    lineOfEngagement: pickEnum(o.lineOfEngagement, ENGAGEMENT_LINES, d.lineOfEngagement),
    defensiveLine: pickEnum(o.defensiveLine, DEFENSIVE_LINES, d.defensiveLine),
    defensiveLineAction: pickEnum(o.defensiveLineAction, DEFENSIVE_LINE_ACTIONS, d.defensiveLineAction),
    triggerPress: pickEnum(o.triggerPress, TRIGGER_PRESS_LEVELS, d.triggerPress),
    preventShortGk: pickBool(o.preventShortGk, d.preventShortGk),
    inTransitionLost: pickEnum(o.inTransitionLost, TRANSITION_LOST_OPTIONS, d.inTransitionLost),
    tackling: pickEnum(o.tackling, TACKLING_OPTIONS, d.tackling),
    pressingTrap: pickEnum(o.pressingTrap, PRESSING_TRAP_OPTIONS, d.pressingTrap),
    stopCrosses: pickEnum(o.stopCrosses, STOP_CROSSES_OPTIONS, d.stopCrosses),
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
