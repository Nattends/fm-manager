import { DEFAULT_ROLE_BY_POSITION, DEFAULT_ROLES, defaultRoleFor } from './defaultRoles'
import {
  CUSTOM_FORMATION_ID, FORMATIONS, getFormation, makeSlot, matchPreset, type Formation, type FormationSlot,
} from './formations'
import { hungarianMax } from './hungarian'
import { formationName, isFieldCell, narrowCells, positionAt } from './pitch'
import type { Position } from './positions'
import type { AttributeKey } from './attributes'
import { rateRole, roleWeights, type RoleRating } from './rating'
import { isFmRole, roleFits, roleRule } from './roleRules'
import { sanitizePlayerInstructions } from './tacticInstructions'
import type { Phase, Player, RoleDefinition, SlotShape, TacticSlot } from './types'

export const BACKUPS_PER_SLOT = 2

export interface RatedPlayer {
  player: Player
  /** Note dans la phase affichée. */
  rating: RoleRating
  /** Note globale : moyenne des notes avec et sans ballon (critère du meilleur XI). */
  overall: number
}

export interface LineupSlot {
  /** Disposition du poste dans la phase affichée (case, poste, coordonnées). */
  slot: FormationSlot
  /** Poste enregistré dans la tactique (les deux phases). */
  tacticSlot: TacticSlot
  /** Case et rôle dans la phase affichée. */
  shape: SlotShape
  role: RoleDefinition
  starter: RatedPlayer | null
  locked: boolean
  backups: RatedPlayer[]
}

export interface Lineup {
  slots: LineupSlot[]
  /** Somme des notes globales des titulaires. */
  totalScore: number
  /** Somme des notes des titulaires dans chaque phase. */
  phaseScores: Record<Phase, number>
  /** Joueurs disponibles hors XI. */
  bench: Player[]
}

function shapeOf(s: SlotShape): SlotShape {
  return { row: s.row, col: s.col, roleId: s.roleId }
}

/** Les postes vus dans une phase : row / col / rôle de cette phase. */
export function phaseSlots(slots: TacticSlot[], phase: Phase): TacticSlot[] {
  return phase === 'ip' ? slots : slots.map((s) => ({ ...s, ...shapeOf(s.oop) }))
}

/** Réécrit dans la tactique les postes modifiés dans la vue d'une phase (inverse de phaseSlots). */
export function mergePhase(slots: TacticSlot[], phase: Phase, view: TacticSlot[], roles: RoleDefinition[] = DEFAULT_ROLES): TacticSlot[] {
  return slots.map((s) => {
    const v = view.find((x) => x.slotId === s.slotId)
    if (!v) return s
    const merged: TacticSlot = phase === 'ip'
      ? { ...s, ...shapeOf(v), lockedPlayerId: v.lockedPlayerId, ...(v.instructions?.length ? { instructions: v.instructions } : { instructions: undefined }) }
      : { ...s, oop: shapeOf(v), lockedPlayerId: v.lockedPlayerId }
    return s.pinned ? followCell(merged, phase, roles) : merged
  })
}

/** Poste verrouillé : l'autre phase reprend la case de la phase modifiée (rôle remplacé s'il n'existe pas à ce poste). */
function followCell(s: TacticSlot, from: Phase, roles: RoleDefinition[]): TacticSlot {
  const src = from === 'ip' ? s : s.oop
  const dst = from === 'ip' ? s.oop : shapeOf(s)
  if (dst.row === src.row && dst.col === src.col) return s
  const position = positionAt(src.row, src.col)
  if (!position) return s
  const other: Phase = from === 'ip' ? 'oop' : 'ip'
  const role = resolveRole(dst.roleId, roles, position, other)
  const roleId = role.id === dst.roleId && role.positions.includes(position) && (!isFmRole(role) || roleFits(role, position, other)) ? dst.roleId : defaultRoleFor(position, other)
  const next: SlotShape = { row: src.row, col: src.col, roleId }
  return from === 'ip' ? { ...s, oop: next } : { ...s, ...next }
}

/** Verrouille ou déverrouille un poste ; verrouillé, il reprend sans ballon sa case avec ballon. */
export function setPinned(slots: TacticSlot[], slotId: string, pinned: boolean, roles: RoleDefinition[] = DEFAULT_ROLES): TacticSlot[] {
  return slots.map((s) => (s.slotId === slotId ? pin({ ...s, pinned }, roles) : s))
}

/** Verrouille ou déverrouille tous les postes. */
export function setAllPinned(slots: TacticSlot[], pinned: boolean, roles: RoleDefinition[] = DEFAULT_ROLES): TacticSlot[] {
  return slots.map((s) => pin({ ...s, pinned }, roles))
}

function pin(s: TacticSlot, roles: RoleDefinition[]): TacticSlot {
  return s.pinned ? followCell(s, 'ip', roles) : s
}

/** Modifie la case ou le rôle d'un poste dans une phase. */
export function patchShape(slots: TacticSlot[], phase: Phase, slotId: string, patch: Partial<SlotShape>): TacticSlot[] {
  return slots.map((s) => {
    if (s.slotId !== slotId) return s
    const next = phase === 'ip' ? { ...s, ...patch } : { ...s, oop: { ...s.oop, ...patch } }
    if (!next.instructions?.length) return next
    const ipPos = positionAt(next.row, next.col) ?? 'MC'
    const oopPos = positionAt(next.oop.row, next.oop.col) ?? ipPos
    const instructions = sanitizePlayerInstructions(next.instructions, {
      ipPosition: ipPos,
      oopPosition: oopPos,
      ipRoleId: next.roleId,
      oopRoleId: next.oop.roleId,
    })
    return { ...next, instructions: instructions.length ? instructions : undefined }
  })
}

/** Sans ballon = avec ballon (même case, même rôle) pour tous les postes. */
export function copyInPossession(slots: TacticSlot[]): TacticSlot[] {
  // mêmes cases ; le rôle devient le rôle sans ballon par défaut du poste
  return slots.map((s) => ({ ...s, oop: { ...shapeOf(s), roleId: defaultRoleFor(positionAt(s.row, s.col) ?? 'MC', 'oop') } }))
}

/** Partie modifiable d'une tactique par glisser-déposer. */
export interface Assignment {
  slots: TacticSlot[]
  excludedPlayerIds: number[]
}

/** Slots de tactique par défaut pour une formation (rôle par défaut, aucun verrou). */
export function defaultTacticSlots(formation: Formation): TacticSlot[] {
  return formation.slots.map((s) => {
    const shape: SlotShape = { row: s.row, col: s.col, roleId: s.defaultRole }
    return { slotId: s.id, ...shape, oop: { ...shape, roleId: defaultRoleFor(s.position, 'oop') }, lockedPlayerId: null }
  })
}

/** Rôles de base (Full-Back, Winger…) : un seul rôle pour les deux phases avant la v0.52, une version sans ballon depuis. */
function currentOopRole(roleId: string): string {
  const oop = `${roleId}-oop`
  return DEFAULT_ROLES.some((r) => r.id === oop) ? oop : roleId
}

/**
 * Complète les slots d'une tactique enregistrée avant l'arrivée de la grille
 * (sans row/col) à partir de sa formation prédéfinie.
 */
export function normalizeTacticSlots(slots: Partial<TacticSlot>[], formationId: string): TacticSlot[] {
  const withCells = slots.length > 0 && slots.every((s) => s.row !== undefined && s.col !== undefined)
  const base: Partial<TacticSlot>[] = withCells ? slots : getFormation(formationId).slots.map((p) => {
    const s = slots.find((x) => x.slotId === p.id)
    return { ...s, slotId: p.id, row: s?.row ?? p.row, col: s?.col ?? p.col, roleId: s?.roleId ?? p.defaultRole }
  })
  // Tactiques enregistrées avant les phases de jeu : sans ballon = mêmes cases, rôle sans ballon par défaut.
  return base.map((s) => {
    // le devoir des anciennes tactiques (FM24) n'est pas repris
    const shape: SlotShape = { row: s.row!, col: s.col!, roleId: s.roleId! }
    const ipPos = positionAt(shape.row, shape.col) ?? 'MC'
    const oop = s.oop ? { ...shapeOf(s.oop), roleId: currentOopRole(s.oop.roleId) } : { ...shape, roleId: defaultRoleFor(ipPos, 'oop') }
    const oopPos = positionAt(oop.row, oop.col) ?? ipPos
    const instructions = sanitizePlayerInstructions(s.instructions, {
      ipPosition: ipPos,
      oopPosition: oopPos,
      ipRoleId: shape.roleId,
      oopRoleId: oop.roleId,
    })
    const slot: TacticSlot = {
      slotId: s.slotId!,
      ...shape,
      oop,
      lockedPlayerId: s.lockedPlayerId ?? null,
      ...(instructions.length ? { instructions } : {}),
    }
    // un poste verrouillé reste sur sa case avec ballon
    return s.pinned ? pin({ ...slot, pinned: true }, DEFAULT_ROLES) : slot
  })
}

/** Disposition sur le terrain issue des cases des slots de la tactique. */
export function layoutOf(slots: TacticSlot[]): FormationSlot[] {
  return slots.map((s) => {
    const position = positionAt(s.row, s.col) ?? 'MC'
    return makeSlot(s.slotId, s.row, s.col, DEFAULT_ROLE_BY_POSITION[position])
  })
}

/** Disposition : formation prédéfinie si elle correspond, et forme déduite des lignes (ex. « 4-1-1-3-1 »). */
export function layoutName(slots: TacticSlot[]): { presetId: string; shape: string } {
  const preset = matchPreset(slots)
  return { presetId: preset?.id ?? CUSTOM_FORMATION_ID, shape: formationName(slots) }
}

/**
 * Déplace une carte de poste vers une case. Si la case est occupée, les deux cartes
 * échangent leur place. Un rôle qui n'existe pas au nouveau poste, ou que FM27 n'y propose pas dans la
 * nouvelle forme (`roleRule`), est remplacé par le rôle par défaut de ce poste. `phase` : celle de la vue `slots`.
 */
export function moveSlot(slots: TacticSlot[], slotId: string, row: number, col: number, roles: RoleDefinition[], phase: Phase = 'ip'): TacticSlot[] {
  const moving = slots.find((s) => s.slotId === slotId)
  if (!moving || !isFieldCell(moving.row, moving.col) || !canPlace(slots, slotId, row, col)) return slots
  if (moving.row === row && moving.col === col) return slots
  const occupant = slots.find((s) => s.row === row && s.col === col)

  const cells = slots.map((s) => {
    if (s.slotId === slotId) return { row, col }
    return occupant && s.slotId === occupant.slotId ? { row: moving.row, col: moving.col } : s
  })

  const relocate = (s: TacticSlot, r: number, c: number): TacticSlot => {
    const position = positionAt(r, c)!
    const role = resolveRole(s.roleId, roles, position)
    const keepRole = role.id === s.roleId && role.positions.includes(position) && !roleRule(role, { row: r, col: c }, cells, phase)
    const nextRoleId = keepRole ? s.roleId : defaultRoleFor(position, phase)
    const oopPos = positionAt(s.oop.row, s.oop.col) ?? position
    const instructions = s.instructions
      ? sanitizePlayerInstructions(s.instructions, {
        ipPosition: position,
        oopPosition: oopPos,
        ipRoleId: nextRoleId,
        oopRoleId: s.oop.roleId,
      })
      : undefined
    const nextInst = instructions && instructions.length ? { instructions } : { instructions: undefined }
    return { ...s, row: r, col: c, roleId: nextRoleId, ...nextInst }
  }

  return slots.map((s) => {
    if (s.slotId === slotId) return relocate(s, row, col)
    if (occupant && s.slotId === occupant.slotId) return relocate(s, moving.row, moving.col)
    return s
  })
}

/**
 * Une carte peut aller sur toute case de champ (5 couloirs, 3 en attaque). Une case occupée
 * reste possible : les deux cartes échangent leur place.
 */
export function canPlace(slots: TacticSlot[], slotId: string, row: number, col: number): boolean {
  return slots.some((s) => s.slotId === slotId) && isFieldCell(row, col)
}

/**
 * Tactiques enregistrées avec la grille à 9 colonnes (demi-espaces) : chaque phase est ramenée
 * sur les 5 couloirs de FM (voir `narrowCells`).
 */
export function narrowHalfSpaceGrid(slots: Partial<TacticSlot>[]): Partial<TacticSlot>[] {
  const withCells = slots.every((s) => s.row !== undefined && s.col !== undefined)
  if (!withCells) return slots
  const ip = narrowCells(slots.map((s) => ({ row: s.row!, col: s.col! })))
  const oop = slots.every((s) => s.oop) ? narrowCells(slots.map((s) => ({ row: s.oop!.row, col: s.oop!.col }))) : null
  return slots.map((s, i) => ({ ...s, ...ip[i], ...(oop ? { oop: { ...s.oop!, ...oop[i] } } : {}) }))
}

/**
 * Rôle d'un poste. Si l'identifiant n'existe plus (ancienne tactique, rôle supprimé),
 * prend le rôle par défaut du poste pour la phase, puis le premier rôle disponible à ce poste.
 */
export function resolveRole(roleId: string, roles: RoleDefinition[], position: Position, phase: Phase = 'ip'): RoleDefinition {
  const byId = (id: string) => roles.find((r) => r.id === id) ?? DEFAULT_ROLES.find((r) => r.id === id)
  return (
    byId(roleId) ??
    byId(defaultRoleFor(position, phase)) ??
    roles.find((r) => r.positions.includes(position)) ??
    DEFAULT_ROLES[0]
  )
}

export function isAvailable(p: Player): boolean {
  return p.status !== 'unavailable' && !p.onLoan
}

/**
 * Calcule le meilleur XI : les joueurs verrouillés sont placés d'abord,
 * puis les postes restants sont pourvus par affectation optimale (algorithme hongrois)
 * en maximisant la somme des notes globales (moyenne des notes avec et sans ballon).
 * `phase` choisit la disposition et la note affichées. Avec `autoFill` à faux, seuls les
 * joueurs placés (verrouillés) sont titulaires : les autres postes restent vides.
 */
export function computeLineup(
  tacticSlots: TacticSlot[],
  players: Player[],
  roles: RoleDefinition[],
  excludedPlayerIds: number[] = [],
  phase: Phase = 'ip',
  autoFill = true,
): Lineup {
  const available = players.filter(isAvailable)
  const byId = new Map(available.map((p) => [p.id, p]))
  const excluded = new Set(excludedPlayerIds)

  const views = { ip: phaseSlots(tacticSlots, 'ip'), oop: phaseSlots(tacticSlots, 'oop') }
  const layouts = { ip: layoutOf(views.ip), oop: layoutOf(views.oop) }
  const entries = tacticSlots.map((tacticSlot, i) => {
    const at = (ph: Phase) => ({
      slot: layouts[ph][i],
      role: resolveRole(views[ph][i].roleId, roles, layouts[ph][i].position, ph),
    })
    return { tacticSlot, shape: shapeOf(views[phase][i]), ip: at('ip'), oop: at('oop') }
  })
  type Entry = (typeof entries)[number]

  const rate = (p: Player, e: Entry) => {
    const ip = rateRole(p, e.ip.role, e.ip.slot.position)
    const oop = rateRole(p, e.oop.role, e.oop.slot.position)
    return { ip, oop, overall: Math.round(((ip.score + oop.score) / 2) * 10) / 10 }
  }
  type Rated = ReturnType<typeof rate> & { player: Player }

  const used = new Set<number>()
  const starters = new Map<string, Rated>()
  const lockedSlots = new Set<string>()

  for (const e of entries) {
    const id = e.tacticSlot.lockedPlayerId
    const p = id !== null ? byId.get(id) : undefined
    if (p && !used.has(p.id)) {
      used.add(p.id)
      lockedSlots.add(e.tacticSlot.slotId)
      starters.set(e.tacticSlot.slotId, { player: p, ...rate(p, e) })
    }
  }

  const freeSlots = entries.filter((e) => !lockedSlots.has(e.tacticSlot.slotId))
  const pool = available.filter((p) => !used.has(p.id) && !excluded.has(p.id))

  if (autoFill && freeSlots.length > 0 && pool.length > 0) {
    const ratings = freeSlots.map((e) => pool.map((p) => rate(p, e)))
    // Colonnes fictives (score 0) si moins de joueurs que de postes : poste laissé vide.
    const padding = Math.max(0, freeSlots.length - pool.length)
    const matrix = ratings.map((row) => [...row.map((r) => r.overall), ...new Array<number>(padding).fill(0)])
    const assignment = hungarianMax(matrix)
    assignment.forEach((col, row) => {
      if (col < pool.length) {
        const p = pool[col]
        used.add(p.id)
        starters.set(freeSlots[row].tacticSlot.slotId, { player: p, ...ratings[row][col] })
      }
    })
  }

  const bench = available.filter((p) => !used.has(p.id) && !excluded.has(p.id))
  const shown = (r: Rated): RatedPlayer => ({ player: r.player, rating: r[phase], overall: r.overall })

  // Doublures exclusives : un remplaçant ne double qu'un seul poste. Chaque tour donne à chaque poste
  // sa meilleure doublure par affectation optimale parmi les remplaçants pas encore pris.
  const benchRatings = entries.map((e) => bench.map((p) => ({ player: p, ...rate(p, e) })))
  const backups = entries.map((): Rated[] => [])
  const taken = new Set<number>()
  for (let round = 0; round < BACKUPS_PER_SLOT; round++) {
    const cols = bench.map((_, j) => j).filter((j) => !taken.has(bench[j].id))
    if (cols.length === 0) break
    const padding = Math.max(0, entries.length - cols.length)
    const matrix = benchRatings.map((row) => [...cols.map((j) => row[j].overall), ...new Array<number>(padding).fill(0)])
    hungarianMax(matrix).forEach((col, i) => {
      if (col >= cols.length) return
      const j = cols[col]
      taken.add(bench[j].id)
      backups[i].push(benchRatings[i][j])
    })
  }

  const slots: LineupSlot[] = entries.map((e, i) => {
    const starter = starters.get(e.tacticSlot.slotId)
    return {
      slot: e[phase].slot,
      tacticSlot: e.tacticSlot,
      shape: e.shape,
      role: e[phase].role,
      starter: starter ? shown(starter) : null,
      locked: lockedSlots.has(e.tacticSlot.slotId),
      backups: backups[i].map(shown).sort((a, b) => b.overall - a.overall),
    }
  })

  const round = (n: number) => Math.round(n * 10) / 10
  const sum = (f: (r: Rated) => number) => round([...starters.values()].reduce((acc, r) => acc + f(r), 0))
  return {
    slots,
    totalScore: sum((r) => r.overall),
    phaseScores: { ip: sum((r) => r.ip.score), oop: sum((r) => r.oop.score) },
    bench,
  }
}

/**
 * Place un joueur sur un poste (verrouillé). S'il venait d'un autre poste du XI,
 * le titulaire du poste visé prend sa place (échange). S'il venait de l'effectif,
 * il remplace le titulaire, qui sort du XI.
 */
export function placePlayer(lineup: Lineup, excludedPlayerIds: number[], playerId: number, targetSlotId: string): Assignment {
  const source = lineup.slots.find((s) => s.starter?.player.id === playerId)?.slot.id
  const target = lineup.slots.find((s) => s.slot.id === targetSlotId)
  const displaced = target?.starter && target.starter.player.id !== playerId ? target.starter.player.id : null

  const slots = lineup.slots.map(({ tacticSlot: s }) => {
    if (s.slotId === targetSlotId) return { ...s, lockedPlayerId: playerId }
    if (source && s.slotId === source) return { ...s, lockedPlayerId: displaced }
    if (s.lockedPlayerId === playerId) return { ...s, lockedPlayerId: null }
    return s
  })
  return { slots, excludedPlayerIds: excludedPlayerIds.filter((id) => id !== playerId) }
}

/**
 * Comble les postes vides avec les meilleurs joueurs disponibles (non écartés), sans
 * toucher aux joueurs déjà placés. Les joueurs choisis sont placés (verrouillés).
 */
export function fillEmptySlots(slots: TacticSlot[], players: Player[], roles: RoleDefinition[], excludedPlayerIds: number[]): TacticSlot[] {
  const lineup = computeLineup(slots, players, roles, excludedPlayerIds)
  return slots.map((s) => ({ ...s, lockedPlayerId: lineup.slots.find((l) => l.tacticSlot.slotId === s.slotId)?.starter?.player.id ?? null }))
}

/** Remplace tout le XI par le meilleur effectif possible (placements et joueurs écartés oubliés). */
export function bestEleven(slots: TacticSlot[], players: Player[], roles: RoleDefinition[]): Assignment {
  return { slots: fillEmptySlots(clearEleven(slots), players, roles, []), excludedPlayerIds: [] }
}

/** Tactique optimale : formation, rôles et joueurs choisis ensemble. */
export interface OptimalTactic {
  formation: Formation
  slots: TacticSlot[]
  /** Somme des notes globales des titulaires. */
  totalScore: number
}

/**
 * Cherche la tactique la mieux notée pour l'effectif : pour chaque formation prédéfinie, chaque joueur
 * prend à chaque poste son meilleur rôle avec ballon et son meilleur rôle sans ballon (le choix du rôle
 * ne dépend que du joueur), puis l'affectation optimale (algorithme hongrois) choisit le XI.
 * La formation retenue est celle dont la somme des notes globales est la plus haute ; sans ballon,
 * chaque poste garde sa case. Les joueurs choisis sont placés (verrouillés).
 */
export function optimalTactic(players: Player[], roles: RoleDefinition[], excludedPlayerIds: number[] = []): OptimalTactic {
  const excluded = new Set(excludedPlayerIds)
  const pool = players.filter((p) => isAvailable(p) && !excluded.has(p.id))
  const fits = (r: RoleDefinition, position: Position, phase: Phase) => r.positions.includes(position) && (!r.phase || r.phase === phase)

  // Meilleur rôle de chaque joueur par poste et par phase (les postes reviennent d'une formation à l'autre).
  const cache = new Map<string, { roleId: string; score: number }>()
  const best = (p: Player, position: Position, phase: Phase) => {
    const key = `${p.id}:${position}:${phase}`
    let hit = cache.get(key)
    if (!hit) {
      hit = { roleId: defaultRoleFor(position, phase), score: -1 }
      for (const r of roles) {
        if (!fits(r, position, phase)) continue
        const score = rateRole(p, r, position).score
        if (score > hit.score) hit = { roleId: r.id, score }
      }
      cache.set(key, hit)
    }
    return hit
  }
  const overall = (p: Player, position: Position) => (best(p, position, 'ip').score + best(p, position, 'oop').score) / 2

  let result: OptimalTactic | null = null
  for (const formation of FORMATIONS) {
    const slots = defaultTacticSlots(formation)
    let totalScore = 0
    if (pool.length > 0) {
      const padding = Math.max(0, formation.slots.length - pool.length)
      const matrix = formation.slots.map((fs) => [...pool.map((p) => overall(p, fs.position)), ...new Array<number>(padding).fill(0)])
      hungarianMax(matrix).forEach((col, i) => {
        if (col >= pool.length) return
        const p = pool[col]
        const position = formation.slots[i].position
        totalScore += matrix[i][col]
        slots[i] = {
          ...slots[i],
          roleId: best(p, position, 'ip').roleId,
          oop: { ...slots[i].oop, roleId: best(p, position, 'oop').roleId },
          lockedPlayerId: p.id,
        }
      })
    }
    if (!result || totalScore > result.totalScore) result = { formation, slots, totalScore: Math.round(totalScore * 10) / 10 }
  }
  return result!
}

/** Retire tous les joueurs du terrain. */
export function clearEleven(slots: TacticSlot[]): TacticSlot[] {
  return slots.map((s) => ({ ...s, lockedPlayerId: null }))
}

/** Note d'un joueur sur un poste de la tactique, dans les deux phases. */
export interface SlotRating {
  ip: RoleRating
  oop: RoleRating
  /** Moyenne des deux phases (critère du meilleur XI). */
  overall: number
}

export function rateAtSlot(player: Player, ip: LineupSlot, oop: LineupSlot): SlotRating {
  const r = { ip: rateRole(player, ip.role, ip.slot.position), oop: rateRole(player, oop.role, oop.slot.position) }
  return { ...r, overall: Math.round(((r.ip.score + r.oop.score) / 2) * 10) / 10 }
}

/**
 * Attributs qui comptent le plus pour un poste : poids cumulés des rôles avec et sans
 * ballon, du plus lourd au plus léger.
 */
export function keyAttributesAt(ip: LineupSlot, oop: LineupSlot, count = 6): AttributeKey[] {
  const total = new Map<AttributeKey, number>()
  for (const role of ip.role.id === oop.role.id ? [ip.role] : [ip.role, oop.role]) {
    for (const [attr, w] of roleWeights(role)) total.set(attr, (total.get(attr) ?? 0) + w)
  }
  return [...total.entries()].sort((a, b) => b[1] - a[1]).slice(0, count).map(([a]) => a)
}

/**
 * Retire un joueur du XI. Avec `exclude`, il est aussi écarté : il ne sera plus choisi
 * quand on comble les postes vides.
 */
export function benchPlayer(lineup: Lineup, excludedPlayerIds: number[], playerId: number, exclude = true): Assignment {
  return {
    slots: lineup.slots.map(({ tacticSlot: s }) => (s.lockedPlayerId === playerId ? { ...s, lockedPlayerId: null } : s)),
    excludedPlayerIds: !exclude || excludedPlayerIds.includes(playerId) ? excludedPlayerIds : [...excludedPlayerIds, playerId],
  }
}

export type PitchLine = 'defence' | 'midfield' | 'attack'

const LINE_OF: Record<Position, PitchLine> = {
  GK: 'defence', DL: 'defence', DC: 'defence', DR: 'defence', WBL: 'defence', WBR: 'defence',
  DM: 'midfield', ML: 'midfield', MC: 'midfield', MR: 'midfield',
  AML: 'attack', AMC: 'attack', AMR: 'attack', ST: 'attack',
}

/** Ligne (défense, milieu, attaque) d'un poste ; le gardien compte en défense. */
export function lineOf(position: Position): PitchLine {
  return LINE_OF[position]
}

/** En dessous de « Confirmé » (17), un titulaire est considéré hors de son poste. */
export const OUT_OF_POSITION_BELOW = 17

export function isOutOfPosition(player: Player, position: Position): boolean {
  return (player.positions[position] ?? 0) < OUT_OF_POSITION_BELOW
}

export interface LineupSummary {
  /** Note moyenne du XI (postes vides comptés 0), moyenne des deux phases. */
  average: number
  /** Note moyenne du XI avec et sans ballon. */
  phases: Record<Phase, number>
  /** Âge moyen des titulaires (null si aucun). */
  averageAge: number | null
  /** Note moyenne des titulaires de chaque ligne (null si aucun titulaire notable). */
  lines: Record<PitchLine, number | null>
  outOfPosition: number
  emptySlots: number
}

export function summarizeLineup(lineup: Lineup): LineupSummary {
  const starters = lineup.slots.flatMap((s) => (s.starter ? [{ ...s.starter, position: s.slot.position }] : []))
  const per = (total: number) => (lineup.slots.length ? Math.round((total / lineup.slots.length) * 10) / 10 : 0)
  const avg = (ns: number[]) => (ns.length ? Math.round((ns.reduce((a, b) => a + b, 0) / ns.length) * 10) / 10 : null)
  const lineAvg = (line: PitchLine) =>
    avg(starters.filter((s) => LINE_OF[s.position] === line && s.rating.rated).map((s) => s.rating.score))
  return {
    average: per(lineup.totalScore),
    phases: { ip: per(lineup.phaseScores.ip), oop: per(lineup.phaseScores.oop) },
    averageAge: avg(starters.map((s) => s.player.age)),
    lines: { defence: lineAvg('defence'), midfield: lineAvg('midfield'), attack: lineAvg('attack') },
    outOfPosition: starters.filter((s) => isOutOfPosition(s.player, s.position)).length,
    emptySlots: lineup.slots.length - starters.length,
  }
}
