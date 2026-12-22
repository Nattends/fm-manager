import type { AttributeKey } from './attributes'
import { fixRoles, roleIssues } from './roleIssues'
import { patchShape, phaseSlots, resolveRole } from './lineup'
import { positionAt } from './pitch'
import type { Position } from './positions'
import { rateRole } from './rating'
import { roleFits, roleRule } from './roleRules'
import { formBonus, formConfidence, NO_FORM, type PlayerForm, type SquadForm } from './squadForm'
import type { Foot, Phase, Player, RoleDefinition, TacticSlot } from './types'

/**
 * Besoins collectifs d'une tactique : ce que font les rôles (largeur, couverture, création, surface…) et si les joueurs
 * placés, d'après leurs attributs et leurs stats de la saison, sont faits pour ces rôles.
 */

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

export function attrVal(p: Player, key: AttributeKey): number {
  return p.attributes[key] ?? 11
}

export function meanAttr(players: Player[], keys: AttributeKey[]): number {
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

export interface BalanceCheck {
  id: string
  status: 'good' | 'warn' | 'issue'
  title: string
  detail: string
}

export interface BalanceReport {
  /** 100 = aucun défaut ; chaque défaut retire des points et un point fort n'en compense jamais un. */
  score: number
  /** Points forts, hors note : départage les tactiques sans défaut dans l'optimiseur. */
  strengths: number
  checks: BalanceCheck[]
}

export interface SlotEvalItem {
  slot: TacticSlot
  ipPos: Position
  oopPos: Position
  ipRole: RoleDefinition
  oopRole: RoleDefinition
  ipTraits: RoleTraits
  oopTraits: RoleTraits
  player: Player | null
}

/** Note maximale tant qu'il reste un défaut grave : jamais affichée en vert. */
const MAX_SCORE_WITH_ISSUE = 79
/** Écart de moyenne (sur 20) avec le reste du XI à partir duquel un joueur n'a pas le volume de son rôle. */
const LEGS_GAP = 2.5

function footMatches(foot: Foot, side: 'left' | 'right', pref: RoleTraits['footPref']): number {
  if (pref === 'any' || foot === 'both') return 0.5
  const same = (side === 'left' && foot === 'left') || (side === 'right' && foot === 'right')
  if (pref === 'same') return same ? 1 : -0.6
  return same ? -0.6 : 1
}

/** Aptitude (0-100) : attributs, puis stats de la saison jusqu'à 40 % selon le temps de jeu. */
function ability(p: Player, attrs: AttributeKey[], level: number | null | undefined, form: PlayerForm | undefined): number {
  const base = attrs.reduce((sum, a) => sum + attrVal(p, a), 0) / attrs.length * 5
  if (level === null || level === undefined) return base
  const share = 0.4 * formConfidence(form)
  return base * (1 - share) + level * share
}

const names = (list: SlotEvalItem[]) => list.map((it) => it.player?.name).filter(Boolean).join(', ')

export function evaluateItemsBalance(items: SlotEvalItem[], form: SquadForm = NO_FORM): BalanceReport {
  const outfield = items.filter((it) => it.ipPos !== 'GK')
  const checks: BalanceCheck[] = []
  let score = 100
  let strengths = 0
  const add = (status: BalanceCheck['status'], cost: number, id: string, title: string, detail: string) => {
    score -= cost
    checks.push({ id, status, title, detail })
  }

  // 1) Couloirs : largeur et complémentarité
  for (const side of ['left', 'right'] as const) {
    const wideSlots = outfield.filter((it) => it.slot.col === (side === 'left' ? 0 : 4))
    const holders = wideSlots.filter((it) => it.ipTraits.width === 'wide')
    const label = side === 'left' ? 'Left flank' : 'Right flank'
    const id = `flank_${side}`
    if (wideSlots.length === 0) {
      add('warn', 8, id, `${label} width`, 'No player starts on this flank — relies on central runners or wide team width.')
    } else if (holders.length === 0) {
      add('issue', 22, id, `${label} width`, 'Every player on this flank cuts inside; nobody stretches the touchline.')
    } else if (wideSlots.length >= 2 && holders.length < wideSlots.length) {
      strengths += 4
      add('good', 0, id, `${label} balance`, 'Complementary pairing: one player holds width while the other attacks the half-space.')
    } else if (wideSlots.length >= 2 && wideSlots.every((it) => it.ipTraits.verticality === 'attack')) {
      add('warn', 8, id, `${label} exposure`, 'Both wide players attack aggressively, leaving space behind on transitions.')
    } else {
      add('good', 0, id, `${label} width`, 'Width is covered on this flank.')
    }
  }

  // 2) Couverture défensive avec ballon
  const holders = outfield.filter((it) => it.ipTraits.verticality === 'hold')
  const cbs = outfield.filter((it) => it.ipPos === 'DC')
  if (holders.length < 3) {
    add('issue', 25, 'rest_defence', 'Rest defence', `Only ${holders.length} holding player(s) in possession — very exposed to counter-attacks.`)
  } else if (cbs.length <= 2 && holders.every((it) => it.ipPos === 'DC')) {
    add('warn', 12, 'rest_defence', 'Rest defence', 'Only the two centre-backs hold position — add a holding midfielder or conservative full-back.')
  } else if (holders.length > 6) {
    add('warn', 10, 'rest_defence', 'Attacking support', `${holders.length} holding players may starve the attack of forward runners.`)
  } else {
    add('good', 0, 'rest_defence', 'Rest defence', `${holders.length} holding players secure transitions while letting others push up.`)
  }

  // 3) Création
  const creative = (it: SlotEvalItem) => {
    const f = form.get(it.player!.id)
    return ability(it.player!, ['vision', 'vision', 'passing', 'technique', 'decisions'], f?.creation, f)
  }
  const playmakers = outfield.filter((it) => it.ipTraits.isPlaymaker)
  const creators = outfield.filter((it) => it.ipTraits.isCreator)
  if (creators.length === 0) {
    add('warn', 14, 'creativity', 'Creativity', 'No dedicated playmaker or creative role to unlock compact defences.')
  } else if (playmakers.length >= 3) {
    add('issue', 22, 'creativity', 'Playmaker congestion', `${playmakers.length} playmakers compete for the ball in the same spaces.`)
  } else if (playmakers.length === 2 && playmakers[0].slot.row === playmakers[1].slot.row) {
    add('warn', 10, 'creativity', 'Playmaker overlap', 'Two playmakers on the same line tend to crowd each other.')
  } else {
    add('good', 0, 'creativity', 'Creativity', `${creators.length} creative outlet(s) with clean spacing${names(creators) ? `: ${names(creators)}` : ''}.`)
  }

  // 4) Présence dans la surface
  const boxThreats = outfield.filter((it) => it.ipTraits.isBoxThreat)
  const strikers = outfield.filter((it) => it.ipPos === 'ST')
  const loneDropping = strikers.length === 1 && ['fm-false-nine', 'fm-deep-lying-forward'].includes(strikers[0].ipRole.id)
  if (boxThreats.length < 2) {
    const who = names(boxThreats)
    add('issue', boxThreats.length ? 26 : 34, 'box_presence', 'Box presence',
      `Too few players attacking the penalty box to finish moves${boxThreats.length ? `: only ${who || boxThreats[0].ipRole.name}` : ''}. Give a forward-running role to a wide player or a midfielder.`)
  } else if (loneDropping && boxThreats.every((it) => it.ipPos === 'ST')) {
    add('issue', 22, 'box_presence', 'Striker support', 'A dropping striker needs at least one runner (Inside Forward, Second Striker, or Box-to-Box) attacking space behind.')
  } else if (boxThreats.length > 5) {
    add('warn', 8, 'box_presence', 'Box crowding', `${boxThreats.length} box-focused roles may leave midfield undermanned.`)
  } else {
    add('good', 0, 'box_presence', 'Box presence', `${boxThreats.length} goal threats attack the penalty area${names(boxThreats) ? `: ${names(boxThreats)}` : ''}.`)
  }

  // 5) Pied fort sur les côtés
  const feet = outfield
    .filter((it) => it.player && (it.slot.col === 0 || it.slot.col === 4) && it.ipTraits.footPref !== 'any')
    .map((it) => footMatches(it.player!.foot, it.slot.col === 0 ? 'left' : 'right', it.ipTraits.footPref))
  if (feet.length) {
    const avg = feet.reduce((a, b) => a + b, 0) / feet.length
    if (avg >= 0.35) {
      strengths += 3
      add('good', 0, 'footing', 'Flank footing', 'Wide players match their roles’ preferred foot (inverted vs touchline).')
    } else if (avg < -0.15) {
      add('warn', 6, 'footing', 'Flank footing', 'Some wide roles clash with the starters’ preferred foot.')
    }
  }

  // 6) Bloc sans ballon
  const cbStyles = new Set(items.filter((it) => it.oopPos === 'DC').map((it) => it.oopTraits.oopStyle))
  if (cbStyles.has('press') && cbStyles.has('cover')) strengths += 2
  const outlets = outfield.filter((it) => it.oopTraits.oopStyle === 'outlet')
  if (outlets.length > 3) {
    add('warn', 10, 'oop_work', 'Out-of-possession work', `${outlets.length} players stay high as outlets — risk of being outnumbered defensively.`)
  } else {
    add('good', 0, 'oop_work', 'Out-of-possession block', 'Balanced mix of defensive workers and transition outlets.')
  }

  // 7) Les bons joueurs dans les bons rôles (attributs et stats)
  const placed = outfield.filter((it) => it.player)
  const forward = placed.filter((it) => it.slot.row <= 3 && it.ipPos !== 'WBL' && it.ipPos !== 'WBR')
  const top = (list: SlotEvalItem[], value: (it: SlotEvalItem) => number) =>
    list.map((it) => ({ it, v: value(it) })).sort((a, b) => b.v - a.v)

  const danger = (it: SlotEvalItem) => {
    const f = form.get(it.player!.id)
    return ability(it.player!, ['finishing', 'finishing', 'offTheBall', 'composure', 'anticipation'], f?.threat, f)
  }
  const output = (it: SlotEvalItem) => {
    const f = form.get(it.player!.id)
    return f?.threat90 && formConfidence(f) ? `, ${f.threat90.value.toFixed(2)} ${f.threat90.label}/90` : ''
  }
  const byDanger = top(forward, danger)
  const inBox = byDanger.filter((x) => x.it.ipTraits.isBoxThreat)
  const best = byDanger[0]
  if (best && inBox.length && !best.it.ipTraits.isBoxThreat && best.v - inBox[inBox.length - 1].v >= 5) {
    add('warn', 8, 'finisher', 'Best finisher', `${best.it.player!.name} is your main goal threat (finishing ${attrVal(best.it.player!, 'finishing')}${output(best.it)}) but plays ${best.it.ipRole.name}, a role that stays out of the box.`)
  } else if (best && inBox.length) {
    add('good', 0, 'finisher', 'Best finisher', `${inBox[0].it.player!.name} (finishing ${attrVal(inBox[0].it.player!, 'finishing')}${output(inBox[0].it)}) attacks the box.`)
  }
  const quiet = inBox.filter(({ it }) => {
    const f = form.get(it.player!.id)
    return it.slot.row <= 1 && formConfidence(f) >= 0.5 && (f!.threat ?? 100) < 25
  })
  if (quiet.length) {
    add('warn', 5 * quiet.length, 'output', 'Goal output', `${quiet.map(({ it }) => `${it.player!.name}${output(it)}`).join('; ')}: among the least dangerous attackers this season for a goalscoring role.`)
  }

  const byCreation = top(forward, creative)
  const inCreation = byCreation.find((x) => x.it.ipTraits.isCreator)
  if (inCreation && byCreation[0].v - inCreation.v >= 8) {
    const p = byCreation[0].it.player!
    add('warn', 6, 'creator', 'Best creator', `${p.name} (vision ${attrVal(p, 'vision')}, passing ${attrVal(p, 'passing')}) creates more than the players in creative roles, but plays ${byCreation[0].it.ipRole.name}.`)
  }

  if (placed.length >= 8) {
    const team = placed.map((it) => it.player!)
    const tired = (list: SlotEvalItem[], attrs: AttributeKey[]) => {
      const usual = meanAttr(team, attrs)
      return list.filter((it) => meanAttr([it.player!], attrs) <= usual - LEGS_GAP)
    }
    const runners = tired(placed.filter((it) => it.ipTraits.verticality !== 'hold' && it.slot.row >= 3 && it.ipPos !== 'DC'), ['stamina', 'workRate'])
    if (runners.length) {
      add('warn', 5 * runners.length, 'engine', 'Running power', `${names(runners)}: stamina and work rate too low for a role that covers the whole pitch.`)
    }
    const pressers = tired(placed.filter((it) => it.oopTraits.oopStyle === 'press' && it.oopPos !== 'DC'), ['stamina', 'workRate', 'aggression'])
    if (pressers.length) {
      add('warn', 5 * pressers.length, 'pressers', 'Pressing roles', `${names(pressers)}: too little stamina, work rate and aggression for a pressing role.`)
    }
  }
  const target = placed.find((it) => it.ipRole.id === 'fm-target-forward')
  const wide = placed.filter((it) => it.ipTraits.width === 'wide')
  if (target && wide.every((it) => attrVal(it.player!, 'crossing') < 11)) {
    add('warn', 6, 'service', 'Service', `${target.player!.name} is a Target Forward, but no wide player can cross (crossing under 11).`)
  }

  return finish(score, strengths, checks)
}

/** Défauts d'abord, du plus grave au moins grave ; note plafonnée tant qu'il reste un défaut grave. */
function finish(score: number, strengths: number, checks: BalanceCheck[]): BalanceReport {
  const order = { issue: 0, warn: 1, good: 2 }
  const cap = checks.some((c) => c.status === 'issue') ? MAX_SCORE_WITH_ISSUE : 100
  return {
    score: Math.max(0, Math.min(cap, Math.round(score))),
    strengths,
    checks: checks.slice().sort((a, b) => order[a.status] - order[b.status]),
  }
}

function itemsOf(slots: TacticSlot[], players: Player[], roles: RoleDefinition[]): SlotEvalItem[] {
  const byId = new Map(players.map((p) => [p.id, p]))
  return slots.map((slot) => {
    const ipPos = positionAt(slot.row, slot.col) ?? 'MC'
    const oopPos = positionAt(slot.oop.row, slot.oop.col) ?? ipPos
    const ipRole = resolveRole(slot.roleId, roles, ipPos, 'ip')
    const oopRole = resolveRole(slot.oop.roleId, roles, oopPos, 'oop')
    return {
      slot, ipPos, oopPos, ipRole, oopRole, ipTraits: traitsOf(ipRole), oopTraits: traitsOf(oopRole),
      player: slot.lockedPlayerId !== null ? (byId.get(slot.lockedPlayerId) ?? null) : null,
    }
  })
}

/** Diagnostic d'équilibre collectif pour n'importe quelle tactique (manuelle ou générée). */
export function analyzeTacticBalance(slots: TacticSlot[], players: Player[], roles: RoleDefinition[], form: SquadForm = NO_FORM): BalanceReport {
  const report = evaluateItemsBalance(itemsOf(slots, players, roles), form)
  const issues = roleIssues(slots, roles)
  if (!issues.length) return report
  const list = [...new Set(issues.map((i) => i.role.name))].join(', ')
  return finish(report.score - 8 * issues.length, report.strengths, [
    { id: 'role_availability', status: 'issue', title: 'Unavailable roles', detail: `FM27 does not offer these roles in this shape: ${list}.` },
    ...report.checks,
  ])
}

export interface RoleChange {
  slotId: string
  phase: Phase
  position: Position
  player: Player | null
  from: RoleDefinition
  to: RoleDefinition
}

/** Points de note qu'un joueur peut perdre pour régler un défaut d'équipe. */
export const MAX_FIX_SACRIFICE = 10
const MAX_CHANGES = 8

/**
 * Corrige les défauts d'une tactique en changeant le moins de rôles possible : mêmes joueurs, mêmes cases. À chaque
 * étape, le changement qui améliore le plus l'équipe, à condition que la note d'équilibre monte.
 */
export function improveRoles(
  slots: TacticSlot[], players: Player[], roles: RoleDefinition[], form: SquadForm = NO_FORM,
): { slots: TacticSlot[]; changes: RoleChange[]; score: number } {
  const byId = new Map(players.map((p) => [p.id, p]))
  const playerOf = (s: TacticSlot) => (s.lockedPlayerId !== null ? byId.get(s.lockedPlayerId) ?? null : null)
  const fit = (p: Player | null, role: RoleDefinition, position: Position, phase: Phase) =>
    p ? rateRole(p, role, position).score + formBonus(p, role, phase, form.get(p.id)) : 0

  let current = fixRoles(slots, players, roles)
  let report = analyzeTacticBalance(current, players, roles, form)
  for (let step = 0; step < MAX_CHANGES && report.score < 100; step++) {
    let best: { slots: TacticSlot[]; report: BalanceReport; gain: number } | null = null
    for (const phase of ['ip', 'oop'] as const) {
      const view = phaseSlots(current, phase)
      for (const s of view) {
        const position = positionAt(s.row, s.col)
        if (!position) continue
        const player = playerOf(s)
        const now = fit(player, resolveRole(s.roleId, roles, position, phase), position, phase)
        for (const role of roles) {
          if (role.id === s.roleId || !roleFits(role, position, phase) || roleRule(role, s, view, phase)) continue
          const loss = now - fit(player, role, position, phase)
          if (loss > MAX_FIX_SACRIFICE) continue
          const next = patchShape(current, phase, s.slotId, { roleId: role.id })
          const after = analyzeTacticBalance(next, players, roles, form)
          if (after.score <= report.score) continue
          const gain = after.score - report.score + 0.5 * (after.strengths - report.strengths) - loss
          if (gain > 0 && (!best || gain > best.gain)) best = { slots: next, report: after, gain }
        }
      }
    }
    if (!best) break
    current = best.slots
    report = best.report
  }

  const changes = (['ip', 'oop'] as const).flatMap((phase) => {
    const after = phaseSlots(current, phase)
    return phaseSlots(slots, phase).flatMap((s, i): RoleChange[] => {
      const position = positionAt(s.row, s.col)
      if (!position || s.roleId === after[i].roleId) return []
      return [{
        slotId: s.slotId, phase, position, player: playerOf(s),
        from: resolveRole(s.roleId, roles, position, phase), to: resolveRole(after[i].roleId, roles, position, phase),
      }]
    })
  })
  return { slots: changes.length ? current : slots, changes, score: report.score }
}
