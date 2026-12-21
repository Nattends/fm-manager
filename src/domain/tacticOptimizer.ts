import type { AttributeKey } from './attributes'
import { defaultRoleFor } from './defaultRoles'
import { CUSTOM_FORMATION_ID, matchPreset } from './formations'
import { hungarianMax } from './hungarian'
import { isAvailable, resolveRole } from './lineup'
import { formationName, positionAt, type Cell } from './pitch'
import type { Position } from './positions'
import { rateRole } from './rating'
import { roleIssues } from './roleIssues'
import { roleFits, roleRule } from './roleRules'
import {
  DEFAULT_TEAM_INSTRUCTIONS,
  sanitizePlayerInstructions,
  togglePlayerInstruction,
  type LeagueContext,
  type LeagueTier,
  type Mentality,
  type PlayerInstructionKey,
  type SquadProfile,
  type TacticalStyleId,
  type TacticAnalysis,
  type TacticExplanation,
  type TacticInstructions,
  type TeamInstructions,
} from './tacticInstructions'
import type { Foot, Phase, Player, RoleDefinition, TacticSlot } from './types'

/**
 * Optimiseur tactique complet : choisit ensemble les formations avec et sans ballon,
 * les rôles équilibrés collectivement, le XI titulaire (en tenant compte de la profondeur de banc
 * et du niveau relatif en championnat), les consignes d'équipe et les consignes individuelles.
 */

// ---------------------------------------------------------------------------
// 1. Traits tactiques des rôles FM26/27
// ---------------------------------------------------------------------------

export interface RoleTraits {
  width: 'wide' | 'half_space' | 'central'
  verticality: 'hold' | 'balanced' | 'attack'
  isPlaymaker: boolean
  isCreator: boolean
  isBoxThreat: boolean
  isBallPlayingDef: boolean
  footPref: 'same' | 'inverted' | 'any'
  oopStyle: 'press' | 'hold' | 'cover' | 'outlet' | 'track'
}

const DEFAULT_TRAITS: RoleTraits = {
  width: 'central',
  verticality: 'balanced',
  isPlaymaker: false,
  isCreator: false,
  isBoxThreat: false,
  isBallPlayingDef: false,
  footPref: 'any',
  oopStyle: 'hold',
}

const t = (patch: Partial<RoleTraits>): RoleTraits => ({ ...DEFAULT_TRAITS, ...patch })

const ROLE_TRAITS: Record<string, RoleTraits> = {
  // Gardiens
  'fm-goalkeeper': t({ verticality: 'hold' }),
  'fm-ball-playing-goalkeeper': t({ verticality: 'hold', isBallPlayingDef: true }),
  'fm-no-nonsense-goalkeeper': t({ verticality: 'hold' }),
  'fm-goalkeeper-oop': t({ verticality: 'hold' }),
  'fm-line-holding-keeper': t({ verticality: 'hold', oopStyle: 'hold' }),
  'fm-sweeper-keeper': t({ verticality: 'hold', oopStyle: 'cover' }),
  // Défenseurs centraux
  'fm-centre-back': t({ verticality: 'hold' }),
  'fm-ball-playing-centre-back': t({ verticality: 'hold', isBallPlayingDef: true }),
  'fm-no-nonsense-centre-back': t({ verticality: 'hold' }),
  'fm-wide-centre-back': t({ width: 'half_space', verticality: 'hold', isBallPlayingDef: true }),
  'fm-advanced-centre-back': t({ verticality: 'balanced', isBallPlayingDef: true }),
  'fm-overlapping-centre-back': t({ width: 'wide', verticality: 'balanced', isBallPlayingDef: true, footPref: 'same' }),
  'fm-centre-back-oop': t({}),
  'fm-wide-centre-back-oop': t({ width: 'half_space' }),
  'fm-covering-centre-back': t({ oopStyle: 'cover' }),
  'fm-stopping-centre-back': t({ oopStyle: 'press' }),
  'fm-covering-wide-centre-back': t({ width: 'half_space', oopStyle: 'cover' }),
  'fm-stopping-wide-centre-back': t({ width: 'half_space', oopStyle: 'press' }),
  // Latéraux & pistons
  'fm-full-back': t({ width: 'wide', verticality: 'hold', footPref: 'same' }),
  'fm-inside-full-back': t({ width: 'central', verticality: 'hold' }),
  'fm-inside-wing-back': t({ width: 'central', verticality: 'hold', footPref: 'inverted' }),
  'fm-playmaking-wing-back': t({ width: 'half_space', verticality: 'balanced', isPlaymaker: true, isCreator: true, footPref: 'inverted' }),
  'fm-wing-back': t({ width: 'wide', verticality: 'balanced', footPref: 'same' }),
  'fm-advanced-wing-back': t({ width: 'wide', verticality: 'attack', footPref: 'same' }),
  'fm-full-back-oop': t({ width: 'wide' }),
  'fm-wing-back-oop': t({ width: 'wide' }),
  'fm-holding-full-back': t({ width: 'wide', oopStyle: 'hold' }),
  'fm-pressing-full-back': t({ width: 'wide', oopStyle: 'press' }),
  'fm-holding-wing-back': t({ width: 'wide', oopStyle: 'hold' }),
  'fm-pressing-wing-back': t({ width: 'wide', oopStyle: 'press' }),
  // Milieux défensifs
  'fm-defensive-midfielder': t({ verticality: 'hold' }),
  'fm-half-back': t({ verticality: 'hold' }),
  'fm-deep-lying-playmaker': t({ verticality: 'hold', isPlaymaker: true, isCreator: true }),
  'fm-box-to-box-midfielder': t({ verticality: 'balanced', isBoxThreat: true }),
  'fm-box-to-box-playmaker': t({ verticality: 'balanced', isPlaymaker: true, isCreator: true }),
  'fm-defensive-midfielder-oop': t({}),
  'fm-dropping-defensive-midfielder': t({ oopStyle: 'cover' }),
  'fm-pressing-defensive-midfielder': t({ oopStyle: 'press' }),
  'fm-screening-defensive-midfielder': t({ oopStyle: 'hold' }),
  'fm-wide-covering-defensive-midfielder': t({ oopStyle: 'cover' }),
  // Milieux centraux
  'fm-central-midfielder': t({ verticality: 'balanced' }),
  'fm-midfield-playmaker': t({ verticality: 'balanced', isPlaymaker: true, isCreator: true }),
  'fm-advanced-playmaker': t({ verticality: 'attack', isPlaymaker: true, isCreator: true }),
  'fm-wide-central-midfielder': t({ width: 'half_space', verticality: 'balanced' }),
  'fm-central-midfielder-oop': t({}),
  'fm-pressing-central-midfielder': t({ oopStyle: 'press' }),
  'fm-screening-central-midfielder': t({ oopStyle: 'hold' }),
  'fm-wide-covering-central-midfielder': t({ oopStyle: 'cover' }),
  // Milieux excentrés & ailiers
  'fm-wide-midfielder': t({ width: 'wide', verticality: 'balanced', footPref: 'same' }),
  'fm-winger': t({ width: 'wide', verticality: 'attack', footPref: 'same' }),
  'fm-inside-winger': t({ width: 'half_space', verticality: 'balanced', isCreator: true, footPref: 'inverted' }),
  'fm-playmaking-winger': t({ width: 'half_space', verticality: 'balanced', isPlaymaker: true, isCreator: true, footPref: 'inverted' }),
  'fm-wide-forward': t({ width: 'wide', verticality: 'attack', isBoxThreat: true, footPref: 'any' }),
  'fm-inside-forward': t({ width: 'half_space', verticality: 'attack', isBoxThreat: true, footPref: 'inverted' }),
  'fm-wide-midfielder-oop': t({ width: 'wide' }),
  'fm-winger-oop': t({ width: 'wide' }),
  'fm-tracking-wide-midfielder': t({ width: 'wide', oopStyle: 'track' }),
  'fm-wide-outlet-wide-midfielder': t({ width: 'wide', oopStyle: 'outlet' }),
  'fm-tracking-winger': t({ width: 'wide', oopStyle: 'track' }),
  'fm-inside-outlet-winger': t({ width: 'half_space', oopStyle: 'outlet' }),
  'fm-wide-outlet-winger': t({ width: 'wide', oopStyle: 'outlet' }),
  // Milieux offensifs axiaux
  'fm-attacking-midfielder': t({ verticality: 'attack', isCreator: true, isBoxThreat: true }),
  'fm-channel-midfielder': t({ width: 'half_space', verticality: 'attack', isCreator: true }),
  'fm-free-role': t({ verticality: 'attack', isPlaymaker: true, isCreator: true }),
  'fm-second-striker': t({ verticality: 'attack', isBoxThreat: true }),
  'fm-attacking-midfielder-oop': t({}),
  'fm-central-outlet-attacking-midfielder': t({ oopStyle: 'outlet' }),
  'fm-splitting-outlet-attacking-midfielder': t({ oopStyle: 'outlet' }),
  'fm-tracking-attacking-midfielder': t({ oopStyle: 'track' }),
  // Buteurs
  'fm-centre-forward': t({ verticality: 'attack', isBoxThreat: true }),
  'fm-channel-forward': t({ width: 'half_space', verticality: 'attack', isBoxThreat: true }),
  'fm-deep-lying-forward': t({ verticality: 'balanced', isCreator: true, isBoxThreat: true }),
  'fm-false-nine': t({ verticality: 'balanced', isCreator: true }),
  'fm-poacher': t({ verticality: 'attack', isBoxThreat: true }),
  'fm-target-forward': t({ verticality: 'attack', isBoxThreat: true }),
  'fm-centre-forward-oop': t({}),
  'fm-central-outlet-centre-forward': t({ oopStyle: 'outlet' }),
  'fm-splitting-outlet-centre-forward': t({ oopStyle: 'outlet' }),
  'fm-tracking-centre-forward': t({ oopStyle: 'track' }),
}

export function traitsOf(role: RoleDefinition): RoleTraits {
  const known = ROLE_TRAITS[role.id]
  if (known) return known
  // Rôle personnalisé : déduction légère depuis ses postes et sa phase.
  const isWide = role.positions.some((p) => p === 'DL' || p === 'DR' || p === 'WBL' || p === 'WBR' || p === 'ML' || p === 'MR' || p === 'AML' || p === 'AMR')
  const isDef = role.positions.every((p) => p === 'GK' || p === 'DC' || p === 'DM')
  const isAtt = role.positions.some((p) => p === 'ST' || p === 'AMC' || p === 'AML' || p === 'AMR')
  return t({
    width: isWide ? 'wide' : 'central',
    verticality: isDef ? 'hold' : isAtt ? 'attack' : 'balanced',
    isCreator: (role.weights.vision ?? 0) >= 3 && (role.weights.passing ?? 0) >= 3,
    isBoxThreat: role.positions.includes('ST'),
  })
}

// ---------------------------------------------------------------------------
// 2. Catalogue de schémas bicéphales (avec ballon → sans ballon)
// ---------------------------------------------------------------------------

export interface BlueprintSlot {
  slotId: string
  ip: { row: number; col: number }
  oop: { row: number; col: number }
}

export interface TacticalBlueprint {
  id: string
  /** Nom court de la forme avec / sans ballon. */
  ipLabel: string
  oopLabel: string
  slots: BlueprintSlot[]
}

const bp = (slotId: string, ipRow: number, ipCol: number, oopRow = ipRow, oopCol = ipCol): BlueprintSlot => ({
  slotId,
  ip: { row: ipRow, col: ipCol },
  oop: { row: oopRow, col: oopCol },
})

const GK_BP = bp('gk', 5, 2)
const BACK4_BP = [bp('dl', 4, 0), bp('dcl', 4, 1), bp('dcr', 4, 3), bp('dr', 4, 4)]
const BACK3_BP = [bp('dcl', 4, 1), bp('dc', 4, 2), bp('dcr', 4, 3)]

export const TACTICAL_BLUEPRINTS: TacticalBlueprint[] = [
  // 4-2-3-1 IP → 4-4-2 OOP (repli des ailiers + 10 qui monte presser avec le 9)
  {
    id: '4-2-3-1__4-4-2',
    ipLabel: '4-2-3-1',
    oopLabel: '4-4-2',
    slots: [
      GK_BP, ...BACK4_BP,
      bp('dml', 3, 1, 2, 1), bp('dmr', 3, 3, 2, 3),
      bp('aml', 1, 0, 2, 0), bp('amc', 1, 2, 0, 1), bp('amr', 1, 4, 2, 4),
      bp('st', 0, 2, 0, 3),
    ],
  },
  // 4-2-3-1 symétrique
  {
    id: '4-2-3-1__4-2-3-1',
    ipLabel: '4-2-3-1',
    oopLabel: '4-2-3-1',
    slots: [
      GK_BP, ...BACK4_BP,
      bp('dml', 3, 1), bp('dmr', 3, 3),
      bp('aml', 1, 0), bp('amc', 1, 2), bp('amr', 1, 4),
      bp('st', 0, 2),
    ],
  },
  // 4-3-3 IP → 4-1-4-1 OOP (ailiers qui ferment les couloirs)
  {
    id: '4-3-3__4-1-4-1',
    ipLabel: '4-3-3',
    oopLabel: '4-1-4-1',
    slots: [
      GK_BP, ...BACK4_BP,
      bp('dm', 3, 2),
      bp('mcl', 2, 1), bp('mcr', 2, 3),
      bp('aml', 1, 0, 2, 0), bp('amr', 1, 4, 2, 4),
      bp('st', 0, 2),
    ],
  },
  // 4-3-3 IP → 4-4-2 OOP (un milieu monte en pointe, ailiers en milieux excentrés)
  {
    id: '4-3-3__4-4-2',
    ipLabel: '4-3-3',
    oopLabel: '4-4-2',
    slots: [
      GK_BP, ...BACK4_BP,
      bp('dm', 3, 2, 2, 1),
      bp('mcl', 2, 1, 2, 3), bp('mcr', 2, 3, 0, 3),
      bp('aml', 1, 0, 2, 0), bp('amr', 1, 4, 2, 4),
      bp('st', 0, 2, 0, 1),
    ],
  },
  // 4-3-3 symétrique (pressing haut)
  {
    id: '4-3-3__4-3-3',
    ipLabel: '4-3-3',
    oopLabel: '4-3-3',
    slots: [
      GK_BP, ...BACK4_BP,
      bp('dm', 3, 2),
      bp('mcl', 2, 1), bp('mcr', 2, 3),
      bp('aml', 1, 0), bp('amr', 1, 4),
      bp('st', 0, 2),
    ],
  },
  // 4-2-4 IP → 4-4-2 OOP (double pointe + ailiers hauts avec ballon, 4-4-2 compact sans ballon)
  {
    id: '4-2-4__4-4-2',
    ipLabel: '4-2-4',
    oopLabel: '4-4-2',
    slots: [
      GK_BP, ...BACK4_BP,
      bp('dml', 3, 1, 2, 1), bp('dmr', 3, 3, 2, 3),
      bp('aml', 1, 0, 2, 0), bp('amr', 1, 4, 2, 4),
      bp('stl', 0, 1), bp('str', 0, 3),
    ],
  },
  // 4-4-2 classique
  {
    id: '4-4-2__4-4-2',
    ipLabel: '4-4-2',
    oopLabel: '4-4-2',
    slots: [
      GK_BP, ...BACK4_BP,
      bp('ml', 2, 0), bp('mcl', 2, 1), bp('mcr', 2, 3), bp('mr', 2, 4),
      bp('stl', 0, 1), bp('str', 0, 3),
    ],
  },
  // 4-1-4-1 symétrique (bloc compact)
  {
    id: '4-1-4-1__4-1-4-1',
    ipLabel: '4-1-4-1',
    oopLabel: '4-1-4-1',
    slots: [
      GK_BP, ...BACK4_BP,
      bp('dm', 3, 2),
      bp('ml', 2, 0), bp('mcl', 2, 1), bp('mcr', 2, 3), bp('mr', 2, 4),
      bp('st', 0, 2),
    ],
  },
  // 4-3-1-2 losange (axe dense + latéraux offensifs)
  {
    id: '4-3-1-2__4-3-1-2',
    ipLabel: '4-3-1-2',
    oopLabel: '4-3-1-2',
    slots: [
      GK_BP, ...BACK4_BP,
      bp('dm', 3, 2),
      bp('mcl', 2, 1), bp('mcr', 2, 3),
      bp('amc', 1, 2),
      bp('stl', 0, 1), bp('str', 0, 3),
    ],
  },
  // 3-2-4-1 IP → 4-4-2 OOP (jeu de position : un latéral glisse en DC, l'autre en DM)
  {
    id: '3-2-4-1__4-4-2',
    ipLabel: '3-2-4-1',
    oopLabel: '4-4-2',
    slots: [
      GK_BP,
      bp('dl', 4, 1, 4, 0), bp('dcl', 4, 2, 4, 1), bp('dcr', 4, 3, 4, 3),
      bp('dr', 3, 3, 4, 4),
      bp('dm', 3, 1, 2, 1),
      bp('aml', 1, 0, 2, 0), bp('amcl', 1, 1, 2, 3), bp('amcr', 1, 3, 0, 3), bp('amr', 1, 4, 2, 4),
      bp('st', 0, 2, 0, 1),
    ],
  },
  // 3-5-2 IP → 5-3-2 OOP (pistons qui redescendent en ligne de 5)
  {
    id: '3-5-2__5-3-2',
    ipLabel: '3-5-2',
    oopLabel: '5-3-2',
    slots: [
      GK_BP, ...BACK3_BP,
      bp('wbl', 3, 0, 4, 0), bp('wbr', 3, 4, 4, 4),
      bp('dm', 3, 2, 2, 2),
      bp('mcl', 2, 1), bp('mcr', 2, 3),
      bp('stl', 0, 1), bp('str', 0, 3),
    ],
  },
  // 3-4-2-1 IP → 5-2-2-1 OOP (défense à 3 + 2 milieux offensifs intérieurs)
  {
    id: '3-4-2-1__5-2-2-1',
    ipLabel: '3-4-2-1',
    oopLabel: '5-2-2-1',
    slots: [
      GK_BP, ...BACK3_BP,
      bp('wbl', 3, 0, 4, 0), bp('wbr', 3, 4, 4, 4),
      bp('mcl', 2, 1), bp('mcr', 2, 3),
      bp('amcl', 1, 1), bp('amcr', 1, 3),
      bp('st', 0, 2),
    ],
  },
  // 3-4-2-1 IP → 5-4-1 OOP (bloc bas/médian très hermétique sans ballon)
  {
    id: '3-4-2-1__5-4-1',
    ipLabel: '3-4-2-1',
    oopLabel: '5-4-1',
    slots: [
      GK_BP, ...BACK3_BP,
      bp('wbl', 3, 0, 4, 0), bp('wbr', 3, 4, 4, 4),
      bp('dml', 3, 1, 2, 1), bp('dmr', 3, 3, 2, 3),
      bp('amcl', 1, 1, 2, 0), bp('amcr', 1, 3, 2, 4),
      bp('st', 0, 2),
    ],
  },
  // 3-4-3 IP → 5-2-3 OOP
  {
    id: '3-4-3__5-2-3',
    ipLabel: '3-4-3',
    oopLabel: '5-2-3',
    slots: [
      GK_BP, ...BACK3_BP,
      bp('wbl', 3, 0, 4, 0), bp('wbr', 3, 4, 4, 4),
      bp('mcl', 2, 1), bp('mcr', 2, 3),
      bp('aml', 1, 0), bp('amr', 1, 4),
      bp('st', 0, 2),
    ],
  },
]

// ---------------------------------------------------------------------------
// 3. Diagnostic d'équilibre collectif (utilisable sur toute tactique)
// ---------------------------------------------------------------------------

export interface BalanceCheck {
  id: string
  status: 'good' | 'warn' | 'issue'
  title: string
  detail: string
}

export interface BalanceReport {
  score: number
  checks: BalanceCheck[]
}

interface SlotEvalItem {
  slot: TacticSlot
  ipPos: Position
  oopPos: Position
  ipRole: RoleDefinition
  oopRole: RoleDefinition
  ipTraits: RoleTraits
  oopTraits: RoleTraits
  player: Player | null
}

function footMatches(foot: Foot, side: 'left' | 'right', pref: RoleTraits['footPref']): number {
  if (pref === 'any' || foot === 'both') return 0.5
  const same = (side === 'left' && foot === 'left') || (side === 'right' && foot === 'right')
  if (pref === 'same') return same ? 1 : -0.6
  return same ? -0.6 : 1
}

function evaluateItemsBalance(items: SlotEvalItem[]): BalanceReport {
  const outfield = items.filter((it) => it.ipPos !== 'GK')
  const checks: BalanceCheck[] = []
  let score = 100

  // 1) Équilibre des couloirs gauche et droit (largeur + complémentarité)
  for (const side of ['left', 'right'] as const) {
    const col = side === 'left' ? 0 : 4
    const wideSlots = outfield.filter((it) => it.slot.col === col)
    const wideHolders = wideSlots.filter((it) => it.ipTraits.width === 'wide')
    const interiorCutters = wideSlots.filter((it) => it.ipTraits.width !== 'wide')
    const label = side === 'left' ? 'Left flank' : 'Right flank'

    if (wideSlots.length === 0) {
      // Formation étroite sans aucun joueur sur ce couloir : pénalité modérée
      score -= 10
      checks.push({ id: `flank_${side}`, status: 'warn', title: `${label} width`, detail: 'No player starts on this flank — relies on central runners or wide team width.' })
    } else if (wideHolders.length === 0) {
      // Tous les joueurs du couloir rentrent dans l'axe : manque de largeur
      score -= 14
      checks.push({ id: `flank_${side}`, status: 'issue', title: `${label} width`, detail: 'Every player on this flank cuts inside; nobody stretches the touchline.' })
    } else if (wideSlots.length >= 2 && wideHolders.length >= 1 && interiorCutters.length >= 1) {
      // Combinaison complémentaire idéale (ex. Inside Forward + Wing-Back, ou Winger + IWB)
      score += 4
      checks.push({ id: `flank_${side}`, status: 'good', title: `${label} balance`, detail: 'Complementary pairing: one player holds width while the other attacks the half-space.' })
    } else if (wideSlots.length >= 2 && wideSlots.every((it) => it.ipTraits.verticality === 'attack')) {
      score -= 6
      checks.push({ id: `flank_${side}`, status: 'warn', title: `${label} exposure`, detail: 'Both wide players attack aggressively, leaving space behind on transitions.' })
    } else {
      checks.push({ id: `flank_${side}`, status: 'good', title: `${label} width`, detail: 'Width is covered on this flank.' })
    }
  }

  // 2) Couverture défensive avec ballon (rest defence)
  const holders = outfield.filter((it) => it.ipTraits.verticality === 'hold')
  const nonCbHolders = holders.filter((it) => it.ipPos !== 'DC')
  const cbs = outfield.filter((it) => it.ipPos === 'DC')
  if (holders.length < 3) {
    score -= 18
    checks.push({ id: 'rest_defence', status: 'issue', title: 'Rest defence', detail: `Only ${holders.length} holding player(s) in possession — very exposed to counter-attacks.` })
  } else if (cbs.length <= 2 && nonCbHolders.length === 0) {
    score -= 12
    checks.push({ id: 'rest_defence', status: 'warn', title: 'Rest defence', detail: 'Only the two centre-backs hold position — add a holding midfielder or conservative full-back.' })
  } else if (holders.length > 6) {
    score -= 10
    checks.push({ id: 'rest_defence', status: 'warn', title: 'Attacking support', detail: `${holders.length} holding players may starve the attack of forward runners.` })
  } else {
    score += 3
    checks.push({ id: 'rest_defence', status: 'good', title: 'Rest defence', detail: `${holders.length} holding players secure transitions while letting others push up.` })
  }

  // 3) Créativité & discipline des meneurs de jeu
  const playmakers = outfield.filter((it) => it.ipTraits.isPlaymaker)
  const creators = outfield.filter((it) => it.ipTraits.isCreator)
  const pmRows = new Set(playmakers.map((it) => it.slot.row))
  if (creators.length === 0) {
    score -= 12
    checks.push({ id: 'creativity', status: 'warn', title: 'Creativity', detail: 'No dedicated playmaker or creative role to unlock compact defences.' })
  } else if (playmakers.length >= 3) {
    score -= 14
    checks.push({ id: 'creativity', status: 'issue', title: 'Playmaker congestion', detail: `${playmakers.length} playmakers compete for the ball in the same spaces.` })
  } else if (playmakers.length === 2 && pmRows.size === 1) {
    score -= 10
    checks.push({ id: 'creativity', status: 'warn', title: 'Playmaker overlap', detail: 'Two playmakers on the same line tend to crowd each other.' })
  } else {
    score += 3
    checks.push({ id: 'creativity', status: 'good', title: 'Creativity', detail: `${creators.length} creative outlet(s) with clean spacing.` })
  }

  // 4) Présence dans la surface & soutien au buteur
  const boxThreats = outfield.filter((it) => it.ipTraits.isBoxThreat)
  const strikers = outfield.filter((it) => it.ipPos === 'ST')
  const nonStThreats = boxThreats.filter((it) => it.ipPos !== 'ST')
  const loneDroppingSt = strikers.length === 1 && (strikers[0].ipRole.id === 'fm-false-nine' || strikers[0].ipRole.id === 'fm-deep-lying-forward')
  if (boxThreats.length < 2) {
    score -= 14
    checks.push({ id: 'box_presence', status: 'issue', title: 'Box presence', detail: 'Too few players attacking the penalty box to finish moves.' })
  } else if (loneDroppingSt && nonStThreats.length === 0) {
    score -= 12
    checks.push({ id: 'box_presence', status: 'issue', title: 'Striker support', detail: 'A dropping striker needs at least one runner (Inside Forward, Second Striker, or Box-to-Box) attacking space behind.' })
  } else if (boxThreats.length >= 2 && boxThreats.length <= 5) {
    score += 3
    checks.push({ id: 'box_presence', status: 'good', title: 'Box presence', detail: `${boxThreats.length} goal threats attack the penalty area.` })
  } else {
    score -= 5
    checks.push({ id: 'box_presence', status: 'warn', title: 'Box crowding', detail: `${boxThreats.length} box-focused roles may leave midfield undermanned.` })
  }

  // 5) Cohérence du pied fort sur les côtés
  let footScore = 0
  let footChecks = 0
  for (const it of outfield) {
    if (!it.player) continue
    if (it.slot.col !== 0 && it.slot.col !== 4) continue
    if (it.ipTraits.footPref === 'any') continue
    footChecks++
    footScore += footMatches(it.player.foot, it.slot.col === 0 ? 'left' : 'right', it.ipTraits.footPref)
  }
  if (footChecks > 0) {
    const avgFoot = footScore / footChecks
    if (avgFoot >= 0.35) {
      score += 3
      checks.push({ id: 'footing', status: 'good', title: 'Flank footing', detail: 'Wide players match their roles’ preferred foot (inverted vs touchline).' })
    } else if (avgFoot < -0.15) {
      score -= 6
      checks.push({ id: 'footing', status: 'warn', title: 'Flank footing', detail: 'Some wide roles clash with the starters’ preferred foot.' })
    }
  }

  // 6) Cohérence sans ballon (charnière + couverture)
  const oopCbs = items.filter((it) => it.oopPos === 'DC')
  if (oopCbs.length >= 2) {
    const styles = new Set(oopCbs.map((it) => it.oopTraits.oopStyle))
    if (styles.has('press') && styles.has('cover')) score += 2
  }
  const oopOutlets = outfield.filter((it) => it.oopTraits.oopStyle === 'outlet')
  if (oopOutlets.length > 3) {
    score -= 8
    checks.push({ id: 'oop_work', status: 'warn', title: 'Out-of-possession work', detail: `${oopOutlets.length} players stay high as outlets — risk of being outnumbered defensively.` })
  } else {
    checks.push({ id: 'oop_work', status: 'good', title: 'Out-of-possession block', detail: 'Balanced mix of defensive workers and transition outlets.' })
  }

  return { score: Math.max(0, Math.min(100, Math.round(score))), checks }
}

/** Diagnostic d'équilibre collectif pour n'importe quelle tactique (manuelle ou générée). */
export function analyzeTacticBalance(slots: TacticSlot[], players: Player[], roles: RoleDefinition[]): BalanceReport {
  const byId = new Map(players.map((p) => [p.id, p]))
  const items: SlotEvalItem[] = slots.map((slot) => {
    const ipPos = positionAt(slot.row, slot.col) ?? 'MC'
    const oopPos = positionAt(slot.oop.row, slot.oop.col) ?? ipPos
    const ipRole = resolveRole(slot.roleId, roles, ipPos, 'ip')
    const oopRole = resolveRole(slot.oop.roleId, roles, oopPos, 'oop')
    return {
      slot,
      ipPos,
      oopPos,
      ipRole,
      oopRole,
      ipTraits: traitsOf(ipRole),
      oopTraits: traitsOf(oopRole),
      player: slot.lockedPlayerId !== null ? (byId.get(slot.lockedPlayerId) ?? null) : null,
    }
  })
  const report = evaluateItemsBalance(items)
  const issues = roleIssues(slots, roles)
  if (issues.length > 0) {
    const names = [...new Set(issues.map((i) => i.role.name))].join(', ')
    report.checks.unshift({ id: 'role_availability', status: 'issue', title: 'Unavailable roles', detail: `FM27 does not offer these roles in this shape: ${names}.` })
    report.score = Math.max(0, report.score - 8 * issues.length)
  }
  return report
}

// ---------------------------------------------------------------------------
// 4. Profilage de l'effectif & choix du style de jeu
// ---------------------------------------------------------------------------

function attrVal(p: Player, key: AttributeKey): number {
  return p.attributes[key] ?? 11
}

function meanAttr(players: Player[], keys: AttributeKey[]): number {
  if (players.length === 0) return 11
  let sum = 0
  let count = 0
  for (const p of players) {
    for (const k of keys) {
      sum += attrVal(p, k)
      count++
    }
  }
  return count ? Math.round((sum / count) * 10) / 10 : 11
}

/** Profil de l'équipe sur 7 axes (sur 20) à partir du XI retenu. */
export function profileSquad(items: SlotEvalItem[]): SquadProfile {
  const starters = items.flatMap((it) => (it.player ? [it] : []))
  const outfield = starters.filter((it) => it.ipPos !== 'GK').map((it) => it.player!)
  const midsAndAtt = starters.filter((it) => it.slot.row <= 3).map((it) => it.player!)
  const buildUp = starters.filter((it) => it.ipPos === 'GK' || it.ipPos === 'DC' || it.ipPos === 'DM' || it.ipPos === 'MC').map((it) => it.player!)
  const cbs = starters.filter((it) => it.ipPos === 'DC' || it.oopPos === 'DC').map((it) => it.player!)
  const widePlayers = starters.filter((it) => it.slot.col === 0 || it.slot.col === 4).map((it) => it.player!)
  const attackers = starters.filter((it) => it.slot.row <= 1).map((it) => it.player!)
  const strikers = starters.filter((it) => it.ipPos === 'ST').map((it) => it.player!)

  const poolAtt = attackers.length ? attackers : outfield
  const poolSt = strikers.length ? strikers : poolAtt
  const poolWide = widePlayers.length ? widePlayers : outfield
  const poolCb = cbs.length ? cbs : outfield
  const poolBuild = buildUp.length ? buildUp : outfield

  return {
    pressing: meanAttr(midsAndAtt.length ? midsAndAtt : outfield, ['stamina', 'workRate', 'acceleration', 'aggression', 'anticipation']),
    possession: meanAttr(poolBuild, ['passing', 'firstTouch', 'technique', 'composure', 'decisions', 'vision']),
    paceCounter: meanAttr(poolAtt, ['pace', 'acceleration', 'offTheBall', 'dribbling', 'anticipation']),
    aerial: meanAttr(poolSt, ['jumpingReach', 'heading', 'strength']),
    crossing: meanAttr(poolWide, ['crossing', 'technique', 'decisions']),
    defenceLine: meanAttr(poolCb, ['pace', 'acceleration', 'anticipation', 'positioning', 'concentration']),
    attackThreat: meanAttr(poolAtt, ['finishing', 'composure', 'offTheBall', 'flair', 'technique']),
  }
}

/** Catégorie de niveau par rapport au championnat. */
export function classifyLeagueTier(delta: number): LeagueTier {
  if (delta >= 3.5) return 'dominant'
  if (delta >= 1.0) return 'strong'
  if (delta > -2.5) return 'average'
  return 'underdog'
}

function chooseTacticalStyle(
  profile: SquadProfile,
  items: SlotEvalItem[],
  leagueContext: LeagueContext | null,
): { styleId: TacticalStyleId; styleFit: number } {
  const tier: LeagueTier = leagueContext?.tier ?? 'average'
  const wideCount = items.filter((it) => it.slot.col === 0 || it.slot.col === 4).length
  const strikerCount = items.filter((it) => it.ipPos === 'ST').length
  const midCount = items.filter((it) => it.slot.row === 2 || it.slot.row === 3).length

  const norm = (v: number) => ((v - 10) / 8) * 50 + 50 // ~10 → 50, ~14 → 75, ~18 → 100

  const scores: Record<TacticalStyleId, number> = {
    gegenpress:
      0.50 * norm(profile.pressing) +
      0.22 * norm(profile.paceCounter) +
      0.16 * norm(profile.defenceLine) +
      0.12 * norm(profile.possession) +
      (tier === 'dominant' ? 6 : tier === 'strong' ? 4 : tier === 'average' ? 2 : -10),

    control_possession:
      0.50 * norm(profile.possession) +
      0.20 * norm(profile.attackThreat) +
      0.16 * norm(profile.defenceLine) +
      0.14 * norm(profile.pressing) +
      (tier === 'dominant' ? 10 : tier === 'strong' ? 5 : tier === 'underdog' ? -12 : -2) +
      (midCount >= 3 ? 3 : 0),

    vertical_tiki_taka:
      0.38 * norm(profile.possession) +
      0.28 * norm(profile.attackThreat) +
      0.18 * norm(profile.pressing) +
      0.16 * norm(profile.paceCounter) +
      (tier === 'dominant' || tier === 'strong' ? 5 : tier === 'underdog' ? -8 : 0) +
      (wideCount <= 2 ? 6 : 0),

    fluid_counter:
      0.42 * norm(profile.paceCounter) +
      0.24 * norm(profile.possession) +
      0.20 * norm(profile.attackThreat) +
      0.14 * norm(profile.pressing) +
      (tier === 'underdog' ? 8 : tier === 'average' ? 2 : tier === 'dominant' ? -8 : -2) +
      (profile.pressing < 14 ? 3 : -4),

    direct_counter:
      0.40 * norm(profile.paceCounter) +
      0.26 * norm(profile.aerial) +
      0.18 * norm(profile.crossing) +
      0.16 * norm(profile.defenceLine) +
      (tier === 'underdog' ? 12 : tier === 'average' ? 3 : tier === 'dominant' ? -10 : -4) +
      (strikerCount >= 2 ? 4 : 0),

    wing_play:
      0.42 * norm(profile.crossing) +
      0.34 * norm(profile.aerial) +
      0.14 * norm(profile.paceCounter) +
      0.10 * norm(profile.pressing) +
      (wideCount <= 2 ? -15 : 0) +
      (strikerCount >= 2 ? 4 : 0),

    mid_block_control:
      0.30 * norm(profile.defenceLine) +
      0.28 * norm(profile.possession) +
      0.22 * norm(profile.attackThreat) +
      0.20 * norm(profile.pressing) +
      (tier === 'average' ? 2 : tier === 'underdog' ? 6 : -4),
  }

  let bestStyle: TacticalStyleId = 'gegenpress'
  let bestScore = -Infinity
  for (const [id, sc] of Object.entries(scores) as [TacticalStyleId, number][]) {
    if (sc > bestScore) {
      bestScore = sc
      bestStyle = id
    }
  }
  return { styleId: bestStyle, styleFit: Math.max(0, Math.min(100, Math.round(bestScore))) }
}

// ---------------------------------------------------------------------------
// 5. Génération des consignes d'équipe et individuelles
// ---------------------------------------------------------------------------

function buildTeamInstructions(
  styleId: TacticalStyleId,
  profile: SquadProfile,
  items: SlotEvalItem[],
  leagueContext: LeagueContext | null,
): { team: TeamInstructions; reasons: TacticExplanation[] } {
  const tier: LeagueTier = leagueContext?.tier ?? 'average'
  const team: TeamInstructions = { ...DEFAULT_TEAM_INSTRUCTIONS }
  const reasons: TacticExplanation[] = []

  // --- Mentalité (niveau en ligue + style) ---
  let mentality: Mentality = 'balanced'
  if (tier === 'dominant') {
    mentality = styleId === 'direct_counter' || styleId === 'mid_block_control' ? 'positive' : 'attacking'
  } else if (tier === 'strong') {
    mentality = styleId === 'direct_counter' ? 'balanced' : 'positive'
  } else if (tier === 'underdog') {
    mentality = styleId === 'gegenpress' || styleId === 'control_possession' ? 'balanced' : 'cautious'
  } else {
    mentality = styleId === 'gegenpress' || styleId === 'control_possession' || styleId === 'vertical_tiki_taka' ? 'positive' : 'balanced'
  }
  team.mentality = mentality

  reasons.push({
    category: 'mentality',
    title: leagueContext
      ? `League tier: ${tier} (${leagueContext.delta >= 0 ? '+' : ''}${leagueContext.delta.toFixed(1)} vs ${leagueContext.leagueName})`
      : 'Squad-driven mentality (no league data loaded)',
    detail: leagueContext
      ? `Your club level (${leagueContext.ownLevel.toFixed(1)}) vs ${leagueContext.leagueName} (${leagueContext.leagueLevel.toFixed(1)}) supports a ${mentality.replace('_', ' ')} mentality.`
      : `Without a scouting database loaded, mentality is set to ${mentality.replace('_', ' ')} to match your ${styleId.replace(/_/g, ' ')} profile.`,
  })

  // --- Construction & jeu de passes ---
  const gk = items.find((it) => it.ipPos === 'GK')?.player
  const cbs = items.filter((it) => it.ipPos === 'DC').flatMap((it) => (it.player ? [it.player] : []))
  const defPassing = meanAttr([...(gk ? [gk] : []), ...cbs], ['passing', 'composure', 'decisions'])
  const canBuildShort = defPassing >= 11.8 || (profile.possession >= 12.8 && styleId !== 'direct_counter')

  if (styleId === 'control_possession') {
    team.passingDirectness = 'shorter'
    team.tempo = profile.possession >= 14.5 ? 'standard' : 'lower'
    team.buildUpStrategy = canBuildShort ? 'play_through_press' : 'balanced'
    team.goalKicks = canBuildShort ? 'short' : 'mixed'
    team.gkDistribution = canBuildShort ? 'centre_backs' : 'short'
    team.gkSpeed = 'slow_pace_down'
    team.patience = 'work_ball_into_box'
    team.shotsFromDistance = 'discourage_long_shots'
    team.passReception = 'pass_to_feet'
    team.playForSetPieces = 'keep_ball_in_play'
    team.attackingTransition = profile.paceCounter >= 14 ? 'counter' : 'hold_shape'
    team.creativeFreedom = profile.attackThreat >= 13.5 ? 'be_more_expressive' : 'balanced'
  } else if (styleId === 'vertical_tiki_taka') {
    team.passingDirectness = 'shorter'
    team.tempo = 'higher'
    team.buildUpStrategy = canBuildShort ? 'play_through_press' : 'balanced'
    team.goalKicks = canBuildShort ? 'short' : 'mixed'
    team.gkDistribution = canBuildShort ? 'centre_backs' : 'short'
    team.gkSpeed = 'distribute_quickly'
    team.passReception = profile.paceCounter >= 12.5 ? 'pass_into_space' : 'balanced'
    team.patience = 'work_ball_into_box'
    team.attackingTransition = 'counter'
    team.creativeFreedom = profile.attackThreat >= 13.2 ? 'be_more_expressive' : 'balanced'
  } else if (styleId === 'gegenpress') {
    team.passingDirectness = profile.possession >= 13.2 ? 'standard' : 'more_direct'
    team.tempo = 'higher'
    team.buildUpStrategy = canBuildShort ? 'play_through_press' : 'balanced'
    team.goalKicks = canBuildShort ? 'short' : 'mixed'
    team.gkDistribution = canBuildShort ? 'centre_backs' : 'flanks'
    team.gkSpeed = 'distribute_quickly'
    team.passReception = profile.paceCounter >= 12.8 ? 'pass_into_space' : 'balanced'
    team.patience = profile.possession >= 13.5 ? 'work_ball_into_box' : 'standard'
    team.attackingTransition = 'counter'
  } else if (styleId === 'fluid_counter') {
    team.passingDirectness = 'standard'
    team.tempo = 'higher'
    team.buildUpStrategy = canBuildShort && defPassing >= 12.5 ? 'play_through_press' : 'balanced'
    team.goalKicks = 'mixed'
    team.gkDistribution = 'flanks'
    team.gkSpeed = 'distribute_quickly'
    team.passReception = 'pass_into_space'
    team.attackingTransition = 'counter'
  } else if (styleId === 'direct_counter') {
    team.passingDirectness = 'more_direct'
    team.tempo = 'higher'
    team.buildUpStrategy = 'bypass_press'
    team.goalKicks = 'long'
    const hasTarget = items.some((it) => it.ipRole.id === 'fm-target-forward')
    team.gkDistribution = hasTarget ? 'target_forward' : profile.paceCounter >= 13.5 ? 'over_opposition_defence' : 'flanks'
    team.gkSpeed = 'distribute_quickly'
    team.passReception = 'pass_into_space'
    team.patience = profile.crossing >= 12.5 ? 'hit_early_crosses' : 'standard'
    team.attackingTransition = 'counter'
    team.creativeFreedom = tier === 'underdog' ? 'more_disciplined' : 'balanced'
    team.playForSetPieces = profile.aerial >= 13.5 ? 'play_for_set_pieces' : 'balanced'
  } else if (styleId === 'wing_play') {
    team.passingDirectness = profile.possession >= 13 ? 'standard' : 'more_direct'
    team.tempo = 'higher'
    team.buildUpStrategy = canBuildShort ? 'play_through_press' : 'balanced'
    team.goalKicks = canBuildShort ? 'short' : 'mixed'
    team.gkDistribution = 'flanks'
    team.gkSpeed = 'distribute_quickly'
    team.progressThrough = 'both_flanks'
    team.passReception = profile.paceCounter >= 13 ? 'pass_into_space' : 'balanced'
    team.patience = profile.aerial >= 13.5 ? 'hit_early_crosses' : 'standard'
    team.attackingTransition = 'counter'
  } else {
    // mid_block_control
    team.passingDirectness = profile.possession >= 13 ? 'shorter' : 'standard'
    team.tempo = 'standard'
    team.buildUpStrategy = canBuildShort ? 'play_through_press' : 'balanced'
    team.goalKicks = canBuildShort ? 'short' : 'mixed'
    team.gkDistribution = canBuildShort ? 'full_backs' : 'short'
    team.passReception = profile.paceCounter >= 13.2 ? 'pass_into_space' : 'balanced'
    team.patience = profile.possession >= 13 ? 'work_ball_into_box' : 'standard'
    team.attackingTransition = profile.paceCounter >= 13 ? 'counter' : 'standard'
  }

  // --- Largeur, courses de soutien & côté fort ---
  const leftSlots = items.filter((it) => it.slot.col === 0)
  const rightSlots = items.filter((it) => it.slot.col === 4)
  const narrowShape = leftSlots.length + rightSlots.length <= 2
  if (narrowShape) {
    team.attackingWidth = 'wider'
    if (team.progressThrough === 'balanced') team.progressThrough = 'middle'
  } else if (styleId === 'vertical_tiki_taka') {
    team.attackingWidth = 'narrower'
  } else if (styleId === 'wing_play') {
    team.attackingWidth = 'wider'
  }

  const checkFlankOverlap = (flank: SlotEvalItem[]): 'overlap' | 'underlap' | null => {
    const high = flank.find((it) => it.slot.row <= 2)
    const low = flank.find((it) => it.slot.row >= 3)
    if (!high || !low) return null
    // Ailier intérieur + latéral offensif → dédoublement extérieur (overlap)
    if (high.ipTraits.width !== 'wide' && low.ipTraits.width === 'wide' && low.ipTraits.verticality !== 'hold') return 'overlap'
    // Ailier collé à la ligne + latéral intérieur → dédoublement intérieur (underlap)
    if (high.ipTraits.width === 'wide' && low.ipTraits.width !== 'wide') return 'underlap'
    return null
  }
  const leftRun = checkFlankOverlap(leftSlots)
  const rightRun = checkFlankOverlap(rightSlots)
  if (leftRun === 'overlap' && rightRun === 'overlap') team.supportingRuns = 'overlap_both'
  else if (leftRun === 'underlap' && rightRun === 'underlap') team.supportingRuns = 'underlap_both'
  else if (leftRun === 'overlap') team.supportingRuns = 'overlap_left'
  else if (rightRun === 'overlap') team.supportingRuns = 'overlap_right'
  else if (leftRun === 'underlap') team.supportingRuns = 'underlap_left'
  else if (rightRun === 'underlap') team.supportingRuns = 'underlap_right'

  // Si un couloir est nettement plus fort que l'autre (+4 pts de moyenne), orienter la progression dessus
  if (team.progressThrough === 'balanced' && leftSlots.length > 0 && rightSlots.length > 0) {
    const flankAvg = (flank: SlotEvalItem[]) => {
      const rated = flank.filter((it) => it.player).map((it) => rateRole(it.player!, it.ipRole, it.ipPos).score)
      return rated.length ? rated.reduce((a, b) => a + b, 0) / rated.length : 0
    }
    const diff = flankAvg(leftSlots) - flankAvg(rightSlots)
    if (diff >= 4) team.progressThrough = 'left'
    else if (diff <= -4) team.progressThrough = 'right'
  }

  // --- Centres, tirs de loin & dribbles (dernier tiers et progression) ---
  if (profile.aerial >= 13.8) team.crossing = 'floated_crosses'
  else if (profile.aerial <= 11.4 && profile.paceCounter >= 12.5) team.crossing = 'low_crosses'
  else if (profile.crossing >= 13.2) team.crossing = 'whipped_crosses'

  const attPlayers = items.filter((it) => it.slot.row <= 1 && it.player).map((it) => it.player!)
  const midPlayers = items.filter((it) => (it.slot.row === 2 || it.slot.row === 3) && it.player).map((it) => it.player!)
  const attDrib = meanAttr(attPlayers, ['dribbling', 'agility', 'flair'])
  if (attDrib >= 13.8) team.finalThirdDribbling = 'run_at_defence'
  else if (attDrib <= 10.5 && (styleId === 'control_possession' || styleId === 'mid_block_control')) team.finalThirdDribbling = 'dribble_less'

  const midDrib = meanAttr(midPlayers, ['dribbling', 'agility', 'firstTouch'])
  if (midDrib >= 14.2) team.progressionDribbling = 'run_at_defence'
  else if (midDrib <= 10.8 && (styleId === 'control_possession' || styleId === 'mid_block_control')) team.progressionDribbling = 'dribble_less'

  if (team.shotsFromDistance === 'balanced') {
    const attLongShots = meanAttr(attPlayers, ['longShots', 'technique'])
    if (attLongShots >= 14.5 && team.patience !== 'work_ball_into_box') team.shotsFromDistance = 'shoot_on_sight'
    else if (team.patience === 'work_ball_into_box' || attLongShots < 11) team.shotsFromDistance = 'discourage_long_shots'
  }

  reasons.push({
    category: 'in_possession',
    title: `In possession: ${styleId.replace(/_/g, ' ')}`,
    detail: `Passing/technique avg ${profile.possession.toFixed(1)}, attacking pace ${profile.paceCounter.toFixed(1)}, aerial threat ${profile.aerial.toFixed(1)} → ${team.passingDirectness.replace(/_/g, ' ')} passing, ${team.tempo.replace(/_/g, ' ')} tempo${team.buildUpStrategy !== 'balanced' ? `, ${team.buildUpStrategy.replace(/_/g, ' ')}` : ''}${team.crossing !== 'balanced' ? `, ${team.crossing.replace(/_/g, ' ')}` : ''}.`,
  })

  // --- Sans ballon : bloc, ligne défensive, pressing, duels ---
  const highPressCapable = profile.pressing >= 12.8 && tier !== 'underdog'
  if (
    styleId === 'gegenpress' ||
    (styleId === 'control_possession' && highPressCapable) ||
    (styleId === 'vertical_tiki_taka' && highPressCapable) ||
    (styleId === 'wing_play' && profile.pressing >= 14.5 && tier !== 'underdog')
  ) {
    team.lineOfEngagement = 'high_press'
    team.triggerPress = profile.pressing >= 14.2 ? 'much_more_often' : 'more_often'
    team.inTransitionLost = 'counter_press'
    team.preventShortGk = true
  } else if (styleId === 'direct_counter' || tier === 'underdog') {
    team.lineOfEngagement = profile.pressing < 11.8 || tier === 'underdog' ? 'low_block' : 'mid_block'
    team.triggerPress = team.lineOfEngagement === 'low_block' ? 'less_often' : 'standard'
    team.inTransitionLost = 'regroup'
    team.preventShortGk = false
  } else {
    team.lineOfEngagement = 'mid_block'
    team.triggerPress = profile.pressing >= 13.2 ? 'more_often' : 'standard'
    team.inTransitionLost = profile.pressing >= 13 ? 'counter_press' : 'regroup'
    team.preventShortGk = profile.pressing >= 13.5
  }

  // Ligne défensive : cohérente avec la hauteur du bloc ET la vitesse des centraux
  const cbPace = meanAttr(cbs, ['pace', 'acceleration'])
  const cbRead = meanAttr(cbs, ['anticipation', 'positioning', 'concentration'])
  if (team.lineOfEngagement === 'high_press') {
    if (cbPace >= 12.8) {
      team.defensiveLine = 'higher'
      team.defensiveLineAction = cbRead >= 13 ? 'step_up_more' : 'balanced'
    } else {
      team.defensiveLine = 'standard'
      team.defensiveLineAction = cbPace < 11.2 ? 'drop_off_more' : 'balanced'
    }
  } else if (team.lineOfEngagement === 'low_block') {
    team.defensiveLine = cbPace < 12 ? 'lower' : 'standard'
    team.defensiveLineAction = cbPace < 11.5 ? 'drop_off_more' : 'balanced'
  } else {
    team.defensiveLine = cbPace >= 13.5 && tier !== 'underdog' ? 'higher' : cbPace < 11.2 ? 'lower' : 'standard'
    team.defensiveLineAction = cbPace >= 13.5 && cbRead >= 13.2 ? 'step_up_more' : cbPace < 11 ? 'drop_off_more' : 'balanced'
  }

  // Tacles (discipline vs agressivité)
  const outfieldPlayers = items.filter((it) => it.ipPos !== 'GK' && it.player).map((it) => it.player!)
  const teamTackle = meanAttr(outfieldPlayers, ['tackling', 'decisions', 'composure'])
  const teamAgg = meanAttr(outfieldPlayers, ['aggression', 'bravery'])
  if (teamTackle >= 12.8 && teamAgg >= 12.5 && (styleId === 'gegenpress' || styleId === 'direct_counter')) {
    team.tackling = 'get_stuck_in'
  } else if (teamTackle < 11 || (teamAgg >= 14 && meanAttr(outfieldPlayers, ['decisions', 'composure']) < 11.5)) {
    team.tackling = 'stay_on_feet'
  }

  // Pièges de pressing (High Press & Mid Block) & centres adverses (Low Block)
  const cbAerial = meanAttr(cbs, ['jumpingReach', 'heading'])
  const centralMidCount = items.filter((it) => (it.oopPos === 'DM' || it.oopPos === 'MC') && it.slot.oop.col >= 1 && it.slot.oop.col <= 3).length
  if (cbAerial >= 13.8) {
    team.highPressTrap = 'trap_outside'
    team.midBlockTrap = centralMidCount >= 3 && profile.pressing >= 13.2 ? 'trap_inside' : 'trap_outside'
    team.stopCrosses = cbAerial >= 15 ? 'invite_crosses' : 'balanced'
  } else if (centralMidCount >= 3 && profile.pressing >= 12.5) {
    team.highPressTrap = 'trap_inside'
    team.midBlockTrap = 'trap_inside'
    team.stopCrosses = 'stop_crosses'
  } else if (cbAerial < 12) {
    team.stopCrosses = 'stop_crosses'
  }

  reasons.push({
    category: 'out_of_possession',
    title: `Out of possession: ${team.lineOfEngagement.replace(/_/g, ' ')}`,
    detail: `Pressing engine ${profile.pressing.toFixed(1)} & CB pace ${cbPace.toFixed(1)} → ${team.defensiveLine.replace(/_/g, ' ')} defensive line, ${team.triggerPress.replace(/_/g, ' ')} press, ${team.inTransitionLost.replace(/_/g, ' ')}.`,
  })

  return { team, reasons }
}

/** Calcule les consignes individuelles FM26/27 sur mesure pour chaque titulaire. */
function buildPlayerInstructions(
  items: SlotEvalItem[],
  team: TeamInstructions,
): Map<string, PlayerInstructionKey[]> {
  const out = new Map<string, PlayerInstructionKey[]>()

  for (const it of items) {
    const p = it.player
    if (!p) {
      out.set(it.slot.slotId, [])
      continue
    }
    let list: PlayerInstructionKey[] = []
    const add = (key: PlayerInstructionKey) => {
      list = togglePlayerInstruction(list, key)
    }

    if (it.ipPos === 'GK') {
      if (team.buildUpStrategy === 'play_through_press') {
        add('pass_it_shorter')
      } else if (team.passingDirectness === 'more_direct' || team.passingDirectness === 'much_more_direct' || team.buildUpStrategy === 'bypass_press') {
        add('more_direct_passes')
      }
      if ((attrVal(p, 'passing') + attrVal(p, 'composure')) / 2 >= 13 && team.buildUpStrategy === 'play_through_press') {
        add('take_more_risks')
      } else if (attrVal(p, 'passing') < 11) {
        add('take_fewer_risks')
      }
      out.set(
        it.slot.slotId,
        sanitizePlayerInstructions(list, {
          ipPosition: it.ipPos,
          oopPosition: it.oopPos,
          ipRoleId: it.ipRole.id,
          oopRoleId: it.oopRole.id,
          team,
        }),
      )
      continue
    }

    const pos = it.ipPos
    const vis = attrVal(p, 'vision')
    const pas = attrVal(p, 'passing')
    const dec = attrVal(p, 'decisions')
    const comp = attrVal(p, 'composure')
    const dri = attrVal(p, 'dribbling')
    const agi = attrVal(p, 'agility')
    const cro = attrVal(p, 'crossing')
    const ls = attrVal(p, 'longShots')
    const fin = attrVal(p, 'finishing')
    const otb = attrVal(p, 'offTheBall')
    const pac = attrVal(p, 'pace')
    const acc = attrVal(p, 'acceleration')
    const sta = attrVal(p, 'stamina')
    const wr = attrVal(p, 'workRate')
    const agg = attrVal(p, 'aggression')
    const tac = attrVal(p, 'tackling')
    const mar = attrVal(p, 'marking')
    const ant = attrVal(p, 'anticipation')
    const flr = attrVal(p, 'flair')

    // 1) Risque et longueur de passe
    if ((it.ipTraits.isCreator || it.ipTraits.isBallPlayingDef || pos === 'MC' || pos === 'AMC') && (vis + pas + dec) / 3 >= 13.8) {
      add('take_more_risks')
    } else if (pos === 'DC' && !it.ipTraits.isBallPlayingDef && (pas + dec) / 2 < 11.5) {
      add('take_fewer_risks')
    } else if (it.ipTraits.verticality === 'hold' && (pas + vis) / 2 < 11.2) {
      add('take_fewer_risks')
    }

    if (team.buildUpStrategy === 'play_through_press' && (pos === 'DC' || pos === 'DM') && pas < 13 && !it.ipTraits.isPlaymaker) {
      add('pass_it_shorter')
    } else if ((team.passingDirectness === 'more_direct' || team.attackingTransition === 'counter') && it.ipTraits.isPlaymaker && vis >= 13.5 && pas >= 13.5) {
      add('more_direct_passes')
    }

    // 2) Tirs
    const isAttacker = pos === 'ST' || pos === 'AMC' || pos === 'AML' || pos === 'AMR'
    if (pos !== 'ST' && pos !== 'DC' && (ls < 11 && fin < 12)) {
      add('shoot_less_often')
    } else if (isAttacker && team.patience !== 'work_ball_into_box' && team.shotsFromDistance !== 'discourage_long_shots' && ls >= 15 && attrVal(p, 'technique') >= 14) {
      add('shoot_more_often')
    }

    // 3) Dribbles
    if (pos !== 'DC' && (dri + agi) / 2 >= 14 && (it.ipTraits.verticality !== 'hold' || pos === 'WBL' || pos === 'WBR')) {
      add('dribble_more')
    } else if ((pos === 'DC' || pos === 'DM' || pos === 'MC') && dri < 10) {
      add('dribble_less')
    }

    // 4) Largeur, repiquage et centres sur les couloirs
    const isWideCol = it.slot.col === 0 || it.slot.col === 4
    if (isWideCol) {
      if (it.ipTraits.width === 'wide') {
        add('stay_wider')
        if (cro >= 13.2 && pos !== 'DC') {
          add('cross_more_often')
          if ((pac + acc + dri) / 3 >= 13.5) add('cross_from_byline')
          else if (vis >= 12.5) add('cross_from_deep')
        } else if (cro < 10 && pos !== 'DC') {
          add('cross_less_often')
        }
      } else if (it.ipTraits.width === 'half_space') {
        add('sit_narrower')
        if ((dri + fin) / 2 >= 12.5 || it.ipTraits.footPref === 'inverted') add('cut_inside_with_ball')
      }
    }

    // 5) Mouvements verticaux & liberté
    if (it.ipTraits.verticality === 'hold' && pos !== 'DC') {
      add('hold_position')
    } else if ((pos === 'MC' || pos === 'WBL' || pos === 'WBR' || pos === 'DL' || pos === 'DR') && it.ipTraits.verticality !== 'hold' && (otb + sta) / 2 >= 13.5) {
      add('get_further_forward')
    }

    if ((it.ipTraits.isPlaymaker || pos === 'AMC' || it.ipRole.id === 'fm-false-nine') && (otb + ant + vis + flr) / 4 >= 13.8) {
      add('roam_from_position')
    }
    if ((pos === 'ST' || pos === 'AMC') && (pac + acc + otb) / 3 >= 13.5 && it.ipRole.id !== 'fm-target-forward') {
      add('move_into_channels')
    }
    if ((pos === 'ST' || pos === 'AMC') && attrVal(p, 'strength') >= 14 && attrVal(p, 'balance') >= 13 && (team.passingDirectness === 'more_direct' || team.passingDirectness === 'much_more_direct')) {
      add('hold_up_ball')
    }

    // 6) Sans ballon : pressing, marquage, tacles
    const pressEngine = (wr + sta + agg) / 3
    if (it.oopTraits.oopStyle === 'outlet' || (sta < 10.5 && isAttacker)) {
      add('trigger_press_less')
    } else if (pressEngine >= 14 && team.lineOfEngagement !== 'low_block' && pos !== 'DC') {
      add('trigger_press_more')
    }

    if ((pos === 'DC' || pos === 'DM' || pos === 'DL' || pos === 'DR') && (mar + ant + attrVal(p, 'concentration')) / 3 >= 13.8) {
      add('mark_tighter')
    }

    if (tac >= 14 && agg >= 13 && comp >= 12 && team.tackling !== 'stay_on_feet') {
      add('tackle_harder')
    } else if (tac < 10 || (agg >= 15 && dec < 11)) {
      add('ease_off_tackles')
    }

    out.set(
      it.slot.slotId,
      sanitizePlayerInstructions(list, {
        ipPosition: it.ipPos,
        oopPosition: it.oopPos,
        ipRoleId: it.ipRole.id,
        oopRoleId: it.oopRole.id,
        team,
      }),
    )
  }

  return out
}

// ---------------------------------------------------------------------------
// 6. Optimisation complète (Schéma IP/OOP × Rôles équilibrés × Profondeur × Ligue)
// ---------------------------------------------------------------------------

export interface OptimizedTacticResult {
  formationId: string
  ipShape: string
  oopShape: string
  slots: TacticSlot[]
  instructions: TacticInstructions
  analysis: TacticAnalysis
  /** Somme des notes globales du XI (moyenne IP/OOP par joueur). */
  totalScore: number
}

/** Perte de note individuelle maximale acceptée pour améliorer l'équilibre collectif. */
const MAX_ROLE_SACRIFICE = 4.5

/**
 * Calcule la meilleure tactique complète pour l'effectif en un clic :
 * - compare tous les schémas bicéphales IP/OOP du catalogue
 * - optimise l'affectation des titulaires et mesure la profondeur de banc (doublures)
 * - ajuste les rôles IP et OOP pour maximiser l'équilibre collectif (largeur, couverture, créativité, surface, pied fort)
 * - choisit le style, la mentalité, les consignes d'équipe et individuelles adaptées au XI et au niveau en championnat.
 */
export function optimizeTactic(
  players: Player[],
  roles: RoleDefinition[],
  options: { excludedPlayerIds?: number[]; leagueContext?: LeagueContext | null } = {},
): OptimizedTacticResult {
  const excluded = new Set(options.excludedPlayerIds ?? [])
  const pool = players.filter((p) => isAvailable(p) && !excluded.has(p.id))
  const leagueContext = options.leagueContext ?? null

  /** Rôles que FM27 propose à une case, dans la forme de la phase. */
  const candidateRoles = (cell: Cell, cells: Cell[], position: Position, phase: Phase): RoleDefinition[] => {
    const list = roles.filter((r) => roleFits(r, position, phase) && !roleRule(r, cell, cells, phase))
    return list.length ? list : [resolveRole(defaultRoleFor(position, phase), roles, position, phase)]
  }

  // Cache de notes joueur × rôle × poste
  const rateCache = new Map<string, number>()
  const scoreOf = (p: Player, role: RoleDefinition, position: Position): number => {
    const key = `${p.id}:${role.id}:${position}`
    let hit = rateCache.get(key)
    if (hit === undefined) {
      hit = rateRole(p, role, position).score
      rateCache.set(key, hit)
    }
    return hit
  }

  let winner: {
    blueprint: TacticalBlueprint
    items: SlotEvalItem[]
    xiMean: number
    depthMean: number
    balance: BalanceReport
    styleId: TacticalStyleId
    styleFit: number
    profile: SquadProfile
    composite: number
  } | null = null

  for (const blueprint of TACTICAL_BLUEPRINTS) {
    const bpPositions = blueprint.slots.map((s) => ({
      ipPos: positionAt(s.ip.row, s.ip.col) ?? 'MC',
      oopPos: positionAt(s.oop.row, s.oop.col) ?? 'MC',
    }))

    const ipCells = blueprint.slots.map((s) => s.ip)
    const oopCells = blueprint.slots.map((s) => s.oop)
    const candidates = blueprint.slots.map((s, i) => ({
      ip: candidateRoles(s.ip, ipCells, bpPositions[i].ipPos, 'ip'),
      oop: candidateRoles(s.oop, oopCells, bpPositions[i].oopPos, 'oop'),
    }))
    // Meilleur rôle de chaque joueur à chaque poste du schéma (les rôles possibles dépendent de sa forme)
    const bestRoleCache = new Map<string, { role: RoleDefinition; score: number }>()
    const bestFor = (p: Player, i: number, phase: Phase) => {
      const key = `${p.id}:${i}:${phase}`
      let hit = bestRoleCache.get(key)
      if (!hit) {
        const position = phase === 'ip' ? bpPositions[i].ipPos : bpPositions[i].oopPos
        hit = { role: candidates[i][phase][0], score: -1 }
        for (const role of candidates[i][phase]) {
          const score = scoreOf(p, role, position)
          if (score > hit.score) hit = { role, score }
        }
        bestRoleCache.set(key, hit)
      }
      return hit
    }

    // Étape 1 : affectation initiale des titulaires (meilleur rôle individuel par poste IP + OOP)
    const initialAssigned: (Player | null)[] = new Array(blueprint.slots.length).fill(null)
    if (pool.length > 0) {
      const padding = Math.max(0, blueprint.slots.length - pool.length)
      const matrix = blueprint.slots.map((_, i) => {
        return [
          ...pool.map((p) => (bestFor(p, i, 'ip').score + bestFor(p, i, 'oop').score) / 2),
          ...new Array<number>(padding).fill(0),
        ]
      })
      hungarianMax(matrix).forEach((col, i) => {
        if (col < pool.length) initialAssigned[i] = pool[col]
      })
    }

    const buildItems = (assigned: (Player | null)[], ipRoleIds?: string[], oopRoleIds?: string[]): SlotEvalItem[] =>
      blueprint.slots.map((s, i) => {
        const { ipPos, oopPos } = bpPositions[i]
        const p = assigned[i]
        const ipRole = ipRoleIds
          ? resolveRole(ipRoleIds[i], roles, ipPos, 'ip')
          : p ? bestFor(p, i, 'ip').role : resolveRole(defaultRoleFor(ipPos, 'ip'), roles, ipPos, 'ip')
        const oopRole = oopRoleIds
          ? resolveRole(oopRoleIds[i], roles, oopPos, 'oop')
          : p ? bestFor(p, i, 'oop').role : resolveRole(defaultRoleFor(oopPos, 'oop'), roles, oopPos, 'oop')
        const slot: TacticSlot = {
          slotId: s.slotId,
          row: s.ip.row,
          col: s.ip.col,
          roleId: ipRole.id,
          oop: { row: s.oop.row, col: s.oop.col, roleId: oopRole.id },
          lockedPlayerId: p?.id ?? null,
        }
        return {
          slot,
          ipPos,
          oopPos,
          ipRole,
          oopRole,
          ipTraits: traitsOf(ipRole),
          oopTraits: traitsOf(oopRole),
          player: p,
        }
      })

    let items = buildItems(initialAssigned)

    // Étape 2 : profondeur de banc (1re doublure exclusive sur les remplaçants)
    const computeDepth = (current: SlotEvalItem[]): number => {
      const used = new Set(current.flatMap((it) => (it.player ? [it.player.id] : [])))
      const bench = pool.filter((p) => !used.has(p.id))
      if (bench.length === 0) return 0
      const padding = Math.max(0, current.length - bench.length)
      const matrix = current.map((it) => [
        ...bench.map((p) => (scoreOf(p, it.ipRole, it.ipPos) + scoreOf(p, it.oopRole, it.oopPos)) / 2),
        ...new Array<number>(padding).fill(0),
      ])
      let sum = 0
      let covered = 0
      hungarianMax(matrix).forEach((col, i) => {
        if (col < bench.length) {
          const sc = matrix[i][col]
          sum += sc
          if (sc >= 45) covered++
        }
      })
      const avg = sum / current.length
      // Bonus/malus léger selon la proportion de postes couverts
      const coverageFactor = 0.85 + 0.15 * (covered / current.length)
      return avg * coverageFactor
    }

    const xiMeanOf = (current: SlotEvalItem[]): number => {
      let sum = 0
      for (const it of current) {
        if (!it.player) continue
        sum += (scoreOf(it.player, it.ipRole, it.ipPos) + scoreOf(it.player, it.oopRole, it.oopPos)) / 2
      }
      return sum / current.length
    }

    // Étape 3 : descente coordonnée sur les rôles IP puis OOP pour optimiser la cohérence collective
    const scoreItems = (current: SlotEvalItem[], depthMean: number) => {
      const xiMean = xiMeanOf(current)
      const balance = evaluateItemsBalance(current)
      const profile = profileSquad(current)
      const { styleId, styleFit } = chooseTacticalStyle(profile, current, leagueContext)
      // Si la tactique est trop asymétrique entre IP et OOP sans gain réel, légère préférence pour la simplicité
      const composite = 0.64 * xiMean + 0.13 * depthMean + 0.17 * balance.score + 0.06 * styleFit
      return { xiMean, balance, profile, styleId, styleFit, composite }
    }

    let depthMean = computeDepth(items)
    let evalState = scoreItems(items, depthMean)

    for (let pass = 0; pass < 2; pass++) {
      let improved = false
      for (let i = 0; i < items.length; i++) {
        const it = items[i]
        if (!it.player) continue

        // Optimisation du rôle avec ballon
        const bestIpScore = bestFor(it.player, i, 'ip').score
        for (const cand of candidates[i].ip) {
          if (cand.id === it.ipRole.id) continue
          if (bestIpScore - scoreOf(it.player, cand, it.ipPos) > MAX_ROLE_SACRIFICE) continue
          const trial = items.slice()
          trial[i] = { ...it, ipRole: cand, ipTraits: traitsOf(cand), slot: { ...it.slot, roleId: cand.id } }
          const next = scoreItems(trial, depthMean)
          if (next.composite > evalState.composite + 0.02) {
            items = trial
            evalState = next
            improved = true
          }
        }

        // Optimisation du rôle sans ballon (cohérence avec la hauteur de pressing et la charnière)
        const cur = items[i]
        const bestOopScore = bestFor(cur.player!, i, 'oop').score
        for (const cand of candidates[i].oop) {
          if (cand.id === cur.oopRole.id) continue
          if (bestOopScore - scoreOf(cur.player!, cand, cur.oopPos) > MAX_ROLE_SACRIFICE) continue
          const trial = items.slice()
          trial[i] = {
            ...cur,
            oopRole: cand,
            oopTraits: traitsOf(cand),
            slot: { ...cur.slot, oop: { ...cur.slot.oop, roleId: cand.id } },
          }
          const next = scoreItems(trial, depthMean)
          // Bonus de cohérence OOP selon le style choisi (ex. pressing vs bloc bas / gardien libéro)
          const oopStyleBonus = oopCoherenceBonus(trial, next.styleId, next.profile) - oopCoherenceBonus(items, evalState.styleId, evalState.profile)
          if (next.composite + oopStyleBonus > evalState.composite + 0.02) {
            items = trial
            evalState = next
            improved = true
          }
        }
      }
      if (!improved) break
    }

    // Étape 4 : ré-affectation hongroise rapide avec les rôles raffinés (vérifie si un échange de joueurs gagne encore)
    if (pool.length > 0) {
      const padding = Math.max(0, items.length - pool.length)
      const matrix = items.map((it) => [
        ...pool.map((p) => (scoreOf(p, it.ipRole, it.ipPos) + scoreOf(p, it.oopRole, it.oopPos)) / 2),
        ...new Array<number>(padding).fill(0),
      ])
      const refinedPlayers: (Player | null)[] = new Array(items.length).fill(null)
      hungarianMax(matrix).forEach((col, i) => {
        if (col < pool.length) refinedPlayers[i] = pool[col]
      })
      const refinedItems = buildItems(
        refinedPlayers,
        items.map((it) => it.ipRole.id),
        items.map((it) => it.oopRole.id),
      )
      const refinedDepth = computeDepth(refinedItems)
      const refinedState = scoreItems(refinedItems, refinedDepth)
      if (refinedState.composite > evalState.composite) {
        items = refinedItems
        depthMean = refinedDepth
        evalState = refinedState
      } else {
        depthMean = computeDepth(items)
        evalState = scoreItems(items, depthMean)
      }
    }

    if (!winner || evalState.composite > winner.composite) {
      winner = {
        blueprint,
        items,
        xiMean: evalState.xiMean,
        depthMean,
        balance: evalState.balance,
        styleId: evalState.styleId,
        styleFit: evalState.styleFit,
        profile: evalState.profile,
        composite: evalState.composite,
      }
    }
  }

  const best = winner!
  const { team, reasons: teamReasons } = buildTeamInstructions(best.styleId, best.profile, best.items, leagueContext)
  const playerInsts = buildPlayerInstructions(best.items, team)

  const slots: TacticSlot[] = best.items.map((it) => {
    const inst = playerInsts.get(it.slot.slotId) ?? []
    return {
      ...it.slot,
      ...(inst.length ? { instructions: inst } : {}),
    }
  })

  const ipShape = formationName(slots)
  const oopShape = formationName(slots.map((s) => s.oop))
  const preset = matchPreset(slots)

  // Synthèse des raisons claires pour le panneau d'explications
  const movingCount = slots.filter((s) => s.row !== s.oop.row || s.col !== s.oop.col).length
  const totalPi = [...playerInsts.values()].reduce((acc, l) => acc + l.length, 0)
  const reasons: TacticExplanation[] = [
    {
      category: 'shape',
      title: ipShape === oopShape ? `Shape: ${ipShape}` : `Dual shape: ${ipShape} in possession → ${oopShape} out of possession`,
      detail: movingCount > 0
        ? `${movingCount} player(s) shift position between phases so your XI attacks with ${ipShape} structure and defends in a compact ${oopShape} block.`
        : `${ipShape} gives the strongest combined XI rating (${best.xiMean.toFixed(1)}), balance (${best.balance.score}/100), and squad depth (${best.depthMean.toFixed(1)}).`,
    },
    {
      category: 'roles',
      title: `Role balance: ${best.balance.score}/100`,
      detail: best.balance.checks.filter((c) => c.status === 'good').slice(0, 3).map((c) => c.detail).join(' ') || 'Roles were tuned for width, rest defence, creativity, and box presence.',
    },
    ...teamReasons,
    {
      category: 'player_instructions',
      title: `${totalPi} tailored player instructions`,
      detail: 'Individual instructions are derived from each starter’s attributes (vision, passing, long shots, crossing, dribbling, stamina, tackling) and flank pairings.',
    },
    {
      category: 'depth',
      title: `Squad depth: ${best.depthMean.toFixed(1)} avg first back-up`,
      detail: best.depthMean >= 55
        ? 'Your bench covers this shape well with reliable first back-ups across lines.'
        : 'Bench depth is thinner on some slots — check the Back-ups tab to spot recruitment priorities.',
    },
  ]

  const analysis: TacticAnalysis = {
    styleId: best.styleId,
    ipShape,
    oopShape,
    leagueContext,
    squadProfile: best.profile,
    scores: {
      xi: Math.round(best.xiMean * 10) / 10,
      depth: Math.round(best.depthMean * 10) / 10,
      balance: best.balance.score,
      styleFit: best.styleFit,
      total: Math.round(best.composite * 10) / 10,
    },
    reasons,
  }

  return {
    formationId: preset?.id ?? CUSTOM_FORMATION_ID,
    ipShape,
    oopShape,
    slots,
    instructions: { team, analysis },
    analysis,
    totalScore: Math.round(best.xiMean * slots.length * 10) / 10,
  }
}

/** Petit bonus de cohérence des rôles sans ballon selon le style de pressing et la défense. */
function oopCoherenceBonus(items: SlotEvalItem[], styleId: TacticalStyleId, profile: SquadProfile): number {
  let bonus = 0
  const pressingStyle = styleId === 'gegenpress' || styleId === 'vertical_tiki_taka' || styleId === 'control_possession'
  const counterStyle = styleId === 'direct_counter' || styleId === 'fluid_counter'

  for (const it of items) {
    if (it.oopPos === 'GK') {
      if (pressingStyle && profile.defenceLine >= 12.5 && it.oopRole.id === 'fm-sweeper-keeper') bonus += 0.35
      if (counterStyle && it.oopRole.id === 'fm-line-holding-keeper') bonus += 0.2
      continue
    }
    if (pressingStyle && (it.oopTraits.oopStyle === 'press' || it.oopTraits.oopStyle === 'track')) bonus += 0.18
    if (counterStyle && (it.oopTraits.oopStyle === 'hold' || it.oopTraits.oopStyle === 'cover')) bonus += 0.15
    if (counterStyle && it.oopTraits.oopStyle === 'outlet' && it.slot.row <= 1 && it.player && attrVal(it.player, 'pace') >= 13.5) {
      bonus += 0.3
    }
  }
  return bonus
}

// ---------------------------------------------------------------------------
// 7. Résumé texte prêt à recopier dans FM27
// ---------------------------------------------------------------------------

export interface SummaryLabels {
  mentality: Record<Mentality, string>
  style: Record<TacticalStyleId, string>
  teamValues: Record<string, string>
  playerInstructions: Record<PlayerInstructionKey, string>
  positions: Record<Position, string>
  roleName: (r: RoleDefinition) => string
}

/** Formate la tactique complète (formations, mentalité, consignes équipe + par poste) pour la recopier dans FM27. */
export function formatTacticSummary(
  name: string,
  slots: TacticSlot[],
  players: Player[],
  roles: RoleDefinition[],
  instructions: TacticInstructions,
  labels: SummaryLabels,
): string {
  const byId = new Map(players.map((p) => [p.id, p]))
  const ipShape = formationName(slots)
  const oopShape = formationName(slots.map((s) => s.oop))
  const team = instructions.team
  const lines: string[] = []

  lines.push(`=== ${name} ===`)
  if (instructions.analysis) {
    lines.push(`Style: ${labels.style[instructions.analysis.styleId]}`)
  }
  lines.push(`Formation: ${ipShape} (In Possession) / ${oopShape} (Out of Possession)`)
  lines.push(`Mentality: ${labels.mentality[team.mentality]}`)
  lines.push('')

  // Consignes d'équipe actives — Avec ballon (sections exactes FM27)
  const val = (v: string) => labels.teamValues[v] ?? v
  const ipOverview: string[] = []
  if (team.passingDirectness !== 'standard') ipOverview.push(`Passing Directness: ${val(team.passingDirectness)}`)
  if (team.tempo !== 'standard') ipOverview.push(`Tempo: ${val(team.tempo)}`)
  if (team.attackingWidth !== 'standard') ipOverview.push(`Attacking Width: ${val(team.attackingWidth)}`)
  if (team.attackingTransition !== 'standard') ipOverview.push(`Attacking Transition: ${val(team.attackingTransition)}`)
  if (team.creativeFreedom !== 'balanced') ipOverview.push(`Creative Freedom: ${val(team.creativeFreedom)}`)
  if (team.timeWasting !== 'standard') ipOverview.push(`Time Wasting: ${val(team.timeWasting)}`)
  if (team.playForSetPieces !== 'balanced') ipOverview.push(`Play for Set Pieces: ${val(team.playForSetPieces)}`)

  const ipFinalThird: string[] = []
  if (team.patience !== 'standard') ipFinalThird.push(`Patience: ${val(team.patience)}`)
  if (team.shotsFromDistance !== 'balanced') ipFinalThird.push(`Shots from Distance: ${val(team.shotsFromDistance)}`)
  if (team.crossing !== 'balanced') ipFinalThird.push(`Crossing Style: ${val(team.crossing)}`)
  if (team.finalThirdDribbling !== 'balanced') ipFinalThird.push(`Dribbling: ${val(team.finalThirdDribbling)}`)

  const ipProgression: string[] = []
  if (team.supportingRuns !== 'balanced') ipProgression.push(`Supporting Runs: ${val(team.supportingRuns)}`)
  if (team.progressionDribbling !== 'balanced') ipProgression.push(`Dribbling: ${val(team.progressionDribbling)}`)
  if (team.progressThrough !== 'balanced') ipProgression.push(`Progress Through: ${val(team.progressThrough)}`)
  if (team.passReception !== 'balanced') ipProgression.push(`Pass Reception: ${val(team.passReception)}`)

  const ipBuildUp: string[] = []
  if (team.buildUpStrategy !== 'balanced') ipBuildUp.push(`Build-Up Strategy: ${val(team.buildUpStrategy)}`)
  if (team.goalKicks !== 'mixed') ipBuildUp.push(`Goal Kicks: ${val(team.goalKicks)}`)
  if (team.gkSpeed !== 'balanced') ipBuildUp.push(`GK Distribution (Speed): ${val(team.gkSpeed)}`)
  if (team.gkDistribution !== 'balanced') ipBuildUp.push(`GK Distribution: ${val(team.gkDistribution)}`)

  const ipActive: string[] = [
    ...ipOverview.map((s) => `[Overview] ${s}`),
    ...ipFinalThird.map((s) => `[Final Third] ${s}`),
    ...ipProgression.map((s) => `[Progression] ${s}`),
    ...ipBuildUp.map((s) => `[Buildup] ${s}`),
  ]

  const oopOverview: string[] = []
  oopOverview.push(`Line of Engagement: ${val(team.lineOfEngagement)}`)
  if (team.defensiveLine !== 'standard') oopOverview.push(`Defensive Line: ${val(team.defensiveLine)}`)
  if (team.defensiveLineAction !== 'balanced') oopOverview.push(`Defensive Line Behaviour: ${val(team.defensiveLineAction)}`)
  if (team.triggerPress !== 'standard') oopOverview.push(`Trigger Press: ${val(team.triggerPress)}`)
  if (team.inTransitionLost !== 'balanced') oopOverview.push(`Defensive Transition: ${val(team.inTransitionLost)}`)
  if (team.tackling !== 'balanced') oopOverview.push(`Tackling: ${val(team.tackling)}`)

  const oopHighPress: string[] = []
  if (team.preventShortGk) oopHighPress.push('Short Goalkeeper Distribution: Yes')
  if (team.highPressTrap !== 'balanced') oopHighPress.push(`Pressing Trap: ${val(team.highPressTrap)}`)

  const oopMidBlock: string[] = []
  if (team.midBlockTrap !== 'balanced') oopMidBlock.push(`Pressing Trap: ${val(team.midBlockTrap)}`)

  const oopLowBlock: string[] = []
  if (team.stopCrosses !== 'balanced') oopLowBlock.push(`Cross Engagement: ${val(team.stopCrosses)}`)

  const oopActive: string[] = [
    ...oopOverview.map((s) => `[Overview] ${s}`),
    ...oopHighPress.map((s) => `[High Press] ${s}`),
    ...oopMidBlock.map((s) => `[Mid Block] ${s}`),
    ...oopLowBlock.map((s) => `[Low Block] ${s}`),
  ]

  lines.push('--- In Possession (Team) ---')
  lines.push(ipActive.length ? ipActive.map((s) => `• ${s}`).join('\n') : '• Standard / Default')
  lines.push('')
  lines.push('--- Out of Possession (Team) ---')
  lines.push(oopActive.map((s) => `• ${s}`).join('\n'))
  lines.push('')
  lines.push('--- Roles & Player Instructions ---')
  for (const s of slots) {
    const ipPos = positionAt(s.row, s.col) ?? 'MC'
    const oopPos = positionAt(s.oop.row, s.oop.col) ?? ipPos
    const ipRole = resolveRole(s.roleId, roles, ipPos, 'ip')
    const oopRole = resolveRole(s.oop.roleId, roles, oopPos, 'oop')
    const starter = s.lockedPlayerId !== null ? byId.get(s.lockedPlayerId) : null
    const posTag = ipPos === oopPos ? labels.positions[ipPos] : `${labels.positions[ipPos]}→${labels.positions[oopPos]}`
    const validPi = sanitizePlayerInstructions(s.instructions, {
      ipPosition: ipPos, oopPosition: oopPos, ipRoleId: ipRole.id, oopRoleId: oopRole.id, team,
    })
    const piList = validPi.map((k) => labels.playerInstructions[k]).join(', ')
    lines.push(
      `• ${posTag} | ${starter?.name ?? '—'} | IP: ${labels.roleName(ipRole)} | OOP: ${labels.roleName(oopRole)}${piList ? ` | PI: ${piList}` : ''}`,
    )
  }

  return lines.join('\n')
}
