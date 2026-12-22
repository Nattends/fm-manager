import { DEFAULT_ROLES, defaultRoleFor } from './defaultRoles'
import { phaseSlots, resolveRole } from './lineup'
import { positionAt } from './pitch'
import type { Position } from './positions'
import { roleRule } from './roleRules'
import {
  normalizeTeamInstructions, PLAYER_INSTRUCTION_DEFS, sanitizePlayerInstructions,
  type DribblingOption, type PlayerInstructionKey, type PressingTrapOption, type TacticInstructions, type TeamInstructions,
} from './tacticInstructions'
import type { Phase, RoleDefinition, TacticSlot } from './types'

/**
 * Écrit une tactique au format binaire de FM27 (`.tac`, contenu dans une archive `.fmf` construite par `fm_tactic.rs`).
 * Le format est décrit dans docs/tactic-format.md. Rien n'est lu dans le jeu : les numéros ci-dessous sont des constantes.
 */

type Duty = 'defend' | 'support' | 'attack'
/** Bit du devoir, écrit avec celui du rôle ; il est fixe pour chaque rôle de FM27. */
const DUTY_BIT: Record<Duty, number> = { defend: 21, support: 22, attack: 23 }

/** Numéro de bit et devoir de chaque rôle avec ballon. */
const IP_ROLES: Record<string, readonly [number, Duty]> = {
  'fm-goalkeeper': [0, 'defend'],
  'fm-ball-playing-goalkeeper': [12, 'support'],
  'fm-no-nonsense-goalkeeper': [53, 'defend'],
  'fm-centre-back': [1, 'defend'],
  'fm-ball-playing-centre-back': [24, 'defend'],
  'fm-no-nonsense-centre-back': [29, 'defend'],
  'fm-wide-centre-back': [51, 'defend'],
  'fm-advanced-centre-back': [14, 'defend'],
  'fm-overlapping-centre-back': [54, 'attack'],
  'fm-full-back': [2, 'support'],
  'fm-inside-full-back': [52, 'defend'],
  'fm-inside-wing-back': [44, 'defend'],
  'fm-playmaking-wing-back': [55, 'support'],
  'fm-wing-back': [3, 'support'],
  'fm-advanced-wing-back': [38, 'attack'],
  'fm-defensive-midfielder': [4, 'defend'],
  'fm-box-to-box-midfielder': [16, 'support'],
  'fm-box-to-box-playmaker': [46, 'support'],
  'fm-deep-lying-playmaker': [15, 'support'],
  'fm-half-back': [35, 'defend'],
  'fm-central-midfielder': [5, 'support'],
  'fm-advanced-playmaker': [17, 'attack'],
  'fm-midfield-playmaker': [57, 'support'],
  'fm-wide-central-midfielder': [48, 'support'],
  'fm-wide-midfielder': [6, 'support'],
  'fm-inside-winger': [49, 'support'],
  'fm-playmaking-winger': [43, 'support'],
  'fm-winger': [7, 'support'],
  'fm-attacking-midfielder': [9, 'attack'],
  'fm-channel-midfielder': [56, 'attack'],
  'fm-free-role': [32, 'attack'],
  'fm-second-striker': [41, 'attack'],
  'fm-wide-forward': [45, 'attack'],
  'fm-inside-forward': [27, 'attack'],
  'fm-centre-forward': [11, 'attack'],
  'fm-channel-forward': [31, 'attack'],
  'fm-deep-lying-forward': [10, 'attack'],
  'fm-false-nine': [40, 'attack'],
  'fm-poacher': [19, 'attack'],
  'fm-target-forward': [18, 'attack'],
}

/** Numéro de bit et devoir de chaque rôle sans ballon (numérotation séparée de celle des rôles avec ballon). */
const OOP_ROLES: Record<string, readonly [number, Duty]> = {
  'fm-goalkeeper-oop': [0, 'support'],
  'fm-sweeper-keeper': [1, 'attack'],
  'fm-line-holding-keeper': [2, 'defend'],
  'fm-centre-back-oop': [3, 'defend'],
  'fm-stopping-centre-back': [4, 'defend'],
  'fm-covering-centre-back': [5, 'defend'],
  'fm-wide-centre-back-oop': [6, 'defend'],
  'fm-stopping-wide-centre-back': [7, 'defend'],
  'fm-covering-wide-centre-back': [8, 'defend'],
  'fm-full-back-oop': [9, 'defend'],
  'fm-pressing-full-back': [10, 'support'],
  'fm-holding-full-back': [11, 'defend'],
  'fm-wing-back-oop': [12, 'defend'],
  'fm-pressing-wing-back': [13, 'support'],
  'fm-holding-wing-back': [14, 'defend'],
  'fm-defensive-midfielder-oop': [15, 'defend'],
  'fm-dropping-defensive-midfielder': [16, 'defend'],
  'fm-pressing-defensive-midfielder': [17, 'support'],
  'fm-screening-defensive-midfielder': [18, 'defend'],
  'fm-wide-covering-defensive-midfielder': [19, 'defend'],
  'fm-central-midfielder-oop': [20, 'support'],
  'fm-pressing-central-midfielder': [27, 'attack'],
  'fm-screening-central-midfielder': [28, 'defend'],
  'fm-wide-covering-central-midfielder': [29, 'support'],
  'fm-attacking-midfielder-oop': [30, 'support'],
  'fm-tracking-attacking-midfielder': [31, 'defend'],
  'fm-central-outlet-attacking-midfielder': [32, 'attack'],
  'fm-splitting-outlet-attacking-midfielder': [33, 'attack'],
  'fm-wide-midfielder-oop': [35, 'support'],
  'fm-tracking-wide-midfielder': [36, 'defend'],
  'fm-wide-outlet-wide-midfielder': [37, 'attack'],
  'fm-winger-oop': [38, 'support'],
  'fm-tracking-winger': [39, 'defend'],
  'fm-inside-outlet-winger': [40, 'attack'],
  'fm-wide-outlet-winger': [41, 'attack'],
  'fm-centre-forward-oop': [42, 'support'],
  'fm-tracking-centre-forward': [43, 'defend'],
  'fm-central-outlet-centre-forward': [44, 'attack'],
  'fm-splitting-outlet-centre-forward': [45, 'attack'],
}

const ROLES: Record<Phase, Record<string, readonly [number, Duty]>> = { ip: IP_ROLES, oop: OOP_ROLES }

/** Poste de FM : un bit, plus un bit de côté pour les places axiales gauche et droite. */
const POSITION_BIT: Record<Position, number> = {
  GK: 0, DR: 2, DL: 3, DC: 4, WBR: 5, WBL: 6, DM: 7, MR: 8, ML: 9, MC: 10, AMR: 11, AML: 12, AMC: 13, ST: 14,
}
const LEFT_LANE = 0x100000
const RIGHT_LANE = 0x200000

function positionMask(row: number, col: number): number {
  const position = positionAt(row, col)
  if (!position) throw new Error(`Case hors terrain : ${row}/${col}`)
  return (1 << POSITION_BIT[position]) | (col === 1 ? LEFT_LANE : col === 3 ? RIGHT_LANE : 0)
}

/** Numéro de bit de chaque consigne individuelle. */
const PLAYER_BIT: Record<PlayerInstructionKey, number> = {
  pass_it_shorter: 1, more_direct_passes: 2, take_more_risks: 3, take_fewer_risks: 4,
  cross_more_often: 5, cross_less_often: 6, cross_from_deep: 7, cross_from_byline: 8,
  dribble_more: 13, dribble_less: 14, run_wide_with_ball: 15, cut_inside_with_ball: 16,
  hold_up_ball: 17, shoot_more_often: 18, shoot_less_often: 19,
  get_further_forward: 22, hold_position: 23, roam_from_position: 24,
  stay_wider: 25, sit_narrower: 26, move_into_channels: 27,
  trigger_press_more: 29, trigger_press_less: 30, tackle_harder: 31, ease_off_tackles: 32, mark_tighter: 33,
}

const PHASE_OF = new Map(PLAYER_INSTRUCTION_DEFS.map((d) => [d.key, d.phase]))

/** Consigne d'équipe → bit de chaque valeur ; une valeur absente est celle par défaut de FM (aucun bit). */
type TeamBits = { [K in Exclude<keyof TeamInstructions, 'mentality' | 'preventShortGk'>]?: Partial<Record<TeamInstructions[K], number>> }

/** Dribbles et piège au pressing : un seul réglage dans FM27, deux dans l'appli (voir `teamBits`). */
const DRIBBLING_BIT: Partial<Record<DribblingOption, number>> = { run_at_defence: 13, dribble_less: 14 }
const TRAP_BIT: Partial<Record<PressingTrapOption, number>> = { trap_inside: 80, trap_outside: 81 }
const PREVENT_SHORT_GK_BIT = 69

const TEAM_BITS: TeamBits = {
  passingDirectness: { much_more_direct: 1, more_direct: 2, shorter: 3, much_shorter: 4 },
  passReception: { pass_into_space: 5, pass_to_feet: 6 },
  buildUpStrategy: { play_through_press: 7, bypass_press: 8 },
  patience: { hit_early_crosses: 9, work_ball_into_box: 17 },
  crossing: { floated_crosses: 10, whipped_crosses: 11, low_crosses: 12 },
  shotsFromDistance: { shoot_on_sight: 15, discourage_long_shots: 16 },
  playForSetPieces: { play_for_set_pieces: 18 },
  creativeFreedom: { be_more_expressive: 19, more_disciplined: 20 },
  progressThrough: { left: 21, right: 22, middle: 23, both_flanks: 24 },
  supportingRuns: { overlap_both: 25, overlap_left: 26, overlap_right: 27, underlap_both: 28, underlap_left: 29, underlap_right: 30 },
  gkDistribution: { centre_backs: 35, full_backs: 36, flanks: 37, over_opposition_defence: 38, playmaker: 39, target_forward: 40 },
  gkSpeed: { distribute_quickly: 42, slow_pace_down: 43 },
  goalKicks: { short: 44, long: 45 },
  tempo: { much_higher: 46, higher: 47, lower: 48, much_lower: 49 },
  attackingWidth: { much_wider: 50, wider: 51, narrower: 52, much_narrower: 53 },
  attackingTransition: { counter: 54, hold_shape: 55 },
  defensiveLine: { much_higher: 56, higher: 57, lower: 58, much_lower: 59 },
  // le bloc médian a son bit : aucun réglage n'est « absent » ici
  lineOfEngagement: { high_press: 61, mid_block: 62, low_block: 63 },
  triggerPress: { much_more_often: 65, more_often: 66, less_often: 67, much_less_often: 68 },
  inTransitionLost: { counter_press: 70, regroup: 71 },
  tackling: { get_stuck_in: 72, stay_on_feet: 73 },
  defensiveLineAction: { step_up_more: 76, drop_off_more: 77 },
  timeWasting: { frequently: 78, never: 79 },
  stopCrosses: { stop_crosses: 82, invite_crosses: 83 },
}

const MENTALITY: Record<TeamInstructions['mentality'], number> = {
  very_defensive: 1, defensive: 2, cautious: 3, balanced: 4, positive: 5, attacking: 6, very_attacking: 7,
}

/** Ce que le fichier ne peut pas reprendre à l'identique, à signaler à l'utilisateur. */
export type FmTacticNotice =
  /** Rôle créé par l'utilisateur, ou inconnu à ce poste : remplacé par le rôle de base du poste. */
  | { kind: 'role_replaced'; phase: Phase; position: Position; roleId: string; usedId: string }
  /** Rôle que FM27 ne propose pas dans cette forme : écrit tel quel. */
  | { kind: 'role_rule'; phase: Phase; position: Position; roleId: string }
  /** Relance courte du gardien : cette cible n'existe pas dans FM27. */
  | { kind: 'gk_short' }
  /** Deux réglages différents dans l'appli pour un seul dans FM27 ; `used` est celui qui est écrit. */
  | { kind: 'single_setting'; field: 'dribbling' | 'pressingTrap'; used: DribblingOption | PressingTrapOption }

/** Un seul réglage pour deux champs : celui qui n'est pas neutre, sinon `first` (signalé s'ils se contredisent). */
function merged<T extends DribblingOption | PressingTrapOption>(
  field: 'dribbling' | 'pressingTrap', first: T, second: T, notices: FmTacticNotice[],
): T {
  const used = first === 'balanced' ? second : first
  if (first !== second && first !== 'balanced' && second !== 'balanced') notices.push({ kind: 'single_setting', field, used })
  return used
}

/** Numéros des bits des consignes d'équipe. */
function teamBits(team: TeamInstructions, notices: FmTacticNotice[]): number[] {
  const bits: (number | undefined)[] = (Object.keys(TEAM_BITS) as (keyof TeamBits)[])
    .map((k) => (TEAM_BITS[k] as Record<string, number>)[team[k]])
  if (team.preventShortGk) bits.push(PREVENT_SHORT_GK_BIT)
  if (team.gkDistribution === 'short') notices.push({ kind: 'gk_short' })
  bits.push(DRIBBLING_BIT[merged('dribbling', team.finalThirdDribbling, team.progressionDribbling, notices)])
  // si les deux pièges se contredisent, celui de la hauteur de bloc choisie l'emporte
  const [first, second] = team.lineOfEngagement === 'high_press'
    ? [team.highPressTrap, team.midBlockTrap]
    : [team.midBlockTrap, team.highPressTrap]
  bits.push(TRAP_BIT[merged('pressingTrap', first, second, notices)])
  return bits.filter((b) => b !== undefined)
}

class Writer {
  private readonly bytes: number[] = []
  raw(...values: number[]) { this.bytes.push(...values) }
  u32(v: number) { for (let i = 0; i < 4; i++) this.bytes.push((v >>> (8 * i)) & 255) }
  /** Entier de `size` octets dont seuls ces bits valent 1 (petit-boutiste). */
  bits(size: number, bits: readonly number[]) {
    const out = new Array<number>(size).fill(0)
    for (const b of bits) out[b >> 3] |= 1 << (b & 7)
    this.bytes.push(...out)
  }
  ascii(s: string) { for (const c of s) this.bytes.push(c.charCodeAt(0)) }
  hex(s: string) { for (let i = 0; i < s.length; i += 2) this.bytes.push(parseInt(s.slice(i, i + 2), 16)) }
  done() { return Uint8Array.from(this.bytes) }
}

/**
 * Anciens réglages individuels (curseurs 0-20) écrits en fin de fichier : FM les garde sans les accorder à la tactique
 * (ses propres fichiers en contiennent d'autres rôles). Valeurs neutres, par ligne du terrain (0 = attaque).
 */
const PLAYER_SETTINGS = [
  '25494a10086002000f11090e0f', '25524c10088801000a0f090c0a', '25514a10086001000a0a090a0a',
  '95484910086001000505090a05', '95244910086001000505090705', '95244910086001000505090705',
]
const WIDE_DEFENDER_SETTINGS = '25494a10086001000a0a09090a'
/** Anciens réglages d'équipe (44 octets), neutres eux aussi. */
const TEAM_SETTINGS = '49204a420a0a0b0a0a0a0a090a04'.padEnd(88, '0')

export interface FmTacticFile {
  /** Contenu du `.tac` après le nom de la tactique (l'en-tête et le nom sont ajoutés en Rust). */
  body: Uint8Array
  notices: FmTacticNotice[]
}

/** Convertit une tactique de l'appli : postes et rôles des deux phases, mentalité, consignes d'équipe et individuelles. */
export function encodeFmTactic(slots: TacticSlot[], roles: RoleDefinition[], instructions?: TacticInstructions): FmTacticFile {
  if (slots.length !== 11) throw new Error(`Une tactique FM a 11 postes, pas ${slots.length}`)
  const notices: FmTacticNotice[] = []
  const team = normalizeTeamInstructions(instructions?.team)
  // du gardien aux attaquants, de droite à gauche, comme FM
  const ordered = [...slots].sort((a, b) => b.row - a.row || b.col - a.col)
  const views: Record<Phase, TacticSlot[]> = { ip: phaseSlots(ordered, 'ip'), oop: phaseSlots(ordered, 'oop') }

  /** Rôle écrit pour un poste : celui de la tactique s'il existe dans FM, sinon le rôle de base du poste. */
  const fmRole = (i: number, phase: Phase): string => {
    const cell = views[phase][i]
    const position = positionAt(cell.row, cell.col)!
    const shown = resolveRole(cell.roleId, roles, position, phase)
    // postes d'origine des rôles FM, même si l'utilisateur les a modifiés dans l'appli
    const role = DEFAULT_ROLES.find((r) => r.id === shown.id) ?? shown
    const rule = roleRule(role, cell, views[phase], phase)
    if (!ROLES[phase][role.id] || rule === 'position') {
      const usedId = defaultRoleFor(position, phase)
      notices.push({ kind: 'role_replaced', phase, position, roleId: role.id, usedId })
      return usedId
    }
    if (rule) notices.push({ kind: 'role_rule', phase, position, roleId: role.id })
    return role.id
  }

  const w = new Writer()
  w.raw(...new Array<number>(12).fill(0)) // trois textes vides
  w.raw(4, 2, MENTALITY[team.mentality], 7, 2, 3)
  w.bits(12, teamBits(team, notices))
  w.raw(0xff)
  w.u32(6)
  w.ascii('Custom')
  w.ascii('LLUN') // aucun style de jeu prédéfini

  ordered.forEach((slot, i) => {
    const used: Record<Phase, string> = { ip: fmRole(i, 'ip'), oop: fmRole(i, 'oop') }
    const kept = sanitizePlayerInstructions(slot.instructions, {
      ipPosition: positionAt(slot.row, slot.col)!,
      oopPosition: positionAt(slot.oop.row, slot.oop.col)!,
      ipRoleId: used.ip,
      oopRoleId: used.oop,
      team,
    })
    for (const phase of ['ip', 'oop'] as const) {
      const cell = views[phase][i]
      const [bit, duty] = ROLES[phase][used[phase]]
      w.raw(0x44, 0, 2)
      w.u32(positionMask(cell.row, cell.col))
      w.raw(0, 1, 1)
      w.u32(1) // un seul rôle décrit : celui qui est choisi
      w.bits(8, [bit])
      w.raw(2, 2, 2)
      w.bits(8, kept.filter((k) => PHASE_OF.get(k) === phase).map((k) => PLAYER_BIT[k]))
      w.raw(0xff, 0, 0, 0, 0) // aucun joueur à marquer
      w.u32(0)
      w.bits(8, [bit, DUTY_BIT[duty]])
    }
    w.raw(i) // même joueur, même rang dans les deux phases
  })

  w.raw(1)
  w.raw(...new Array<number>(12).fill(0))
  w.u32(1)
  for (const s of ordered) {
    const wideDefender = (s.row === 3 || s.row === 4) && (s.col === 0 || s.col === 4)
    w.hex(wideDefender ? WIDE_DEFENDER_SETTINGS : PLAYER_SETTINGS[s.row])
  }
  w.hex(TEAM_SETTINGS)
  return { body: w.done(), notices }
}
