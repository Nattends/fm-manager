import { describe, expect, it } from 'vitest'
import { ALL_ATTRIBUTES, type AttributeKey } from './attributes'
import { DEFAULT_ROLES } from './defaultRoles'
import { defaultTacticSlots, moveSlot, normalizeTacticSlots } from './lineup'
import { getFormation } from './formations'
import { GK_COL, GK_ROW, isFieldCell, positionAt } from './pitch'
import type { Position } from './positions'
import {
  DEFAULT_TEAM_INSTRUCTIONS,
  PLAYER_INSTRUCTION_KEYS,
  availablePlayerInstructions,
  countActiveTeamInstructions,
  normalizeTacticInstructions,
  sanitizePlayerInstructions,
  togglePlayerInstruction,
  type LeagueContext,
  type PlayerInstructionKey,
} from './tacticInstructions'
import {
  TACTICAL_BLUEPRINTS,
  classifyLeagueTier,
  formatTacticSummary,
  optimizeTactic,
} from './tacticOptimizer'
import { analyzeTacticBalance, improveRoles } from './tacticBalance'
import type { Attributes, Foot, Player, TacticSlot } from './types'

let idSeq = 1
function makePlayer(
  name: string,
  positions: Partial<Record<Position, number>>,
  base: number,
  overrides: Partial<Record<AttributeKey, number>> = {},
  foot: Foot = 'right',
): Player {
  const attributes: Attributes = {
    ...Object.fromEntries(ALL_ATTRIBUTES.map((a) => [a, base])),
    ...overrides,
  }
  return {
    id: idSeq++,
    name,
    age: 24,
    nationality: 'fr',
    clubId: 1,
    club: '',
    onLoan: false,
    foot,
    positions,
    caStars: 3.5,
    paStars: 4,
    contractEnd: null,
    wage: null,
    value: null,
    status: 'rotation',
    notes: '',
    attributes,
    photo: null,
    photoLookup: null,
  }
}

/** Construit un effectif complet réaliste (11 titulaires + doublures optionnelles) orienté 4-2-3-1 / 4-3-3. */
function makeSquad(profile: 'pressing' | 'possession' | 'direct_aerial', withBench = true): Player[] {
  const base = profile === 'direct_aerial' ? 12 : 14
  const mod = (extra: Partial<Record<AttributeKey, number>>): Partial<Record<AttributeKey, number>> => {
    if (profile === 'pressing') {
      return { stamina: 17, workRate: 17, pace: 16, acceleration: 16, aggression: 15, anticipation: 15, ...extra }
    }
    if (profile === 'possession') {
      return { passing: 17, firstTouch: 17, technique: 17, composure: 17, vision: 16, decisions: 16, stamina: 13, pace: 13, ...extra }
    }
    return { pace: 15, acceleration: 15, jumpingReach: 16, heading: 16, strength: 16, passing: 10, firstTouch: 10, vision: 10, stamina: 11, ...extra }
  }

  const starters: Player[] = [
    makePlayer('GK1', { GK: 20 }, base, mod({ reflexes: 16, agility: 15, handling: 15, kicking: 14, throwing: 15 })),
    makePlayer('DL1', { DL: 20, WBL: 17 }, base, mod({ crossing: 15, tackling: 14, pace: 16, stamina: 16, longShots: 8 }), 'left'),
    makePlayer('DC1', { DC: 20 }, base, mod({ marking: 16, tackling: 16, positioning: 16, heading: 16, jumpingReach: 16 })),
    makePlayer('DC2', { DC: 20 }, base, mod({ marking: 15, tackling: 15, positioning: 15, heading: 15, jumpingReach: 15 })),
    makePlayer('DR1', { DR: 20, WBR: 17 }, base, mod({ crossing: 15, tackling: 14, pace: 16, stamina: 16, longShots: 8 }), 'right'),
    makePlayer('DM1', { DM: 20, MC: 17 }, base, mod({ tackling: 16, positioning: 16, passing: 14, longShots: 8, finishing: 8 })),
    makePlayer('DM2', { DM: 18, MC: 20 }, base, mod({ passing: 17, vision: 17, decisions: 16, firstTouch: 16 })),
    makePlayer('AML1', { AML: 20, ML: 18 }, base, mod({ dribbling: 16, finishing: 15, pace: 16, agility: 16 }), 'right'),
    makePlayer('AMC1', { AMC: 20, ST: 17, MC: 16 }, base, mod({ vision: 17, passing: 16, offTheBall: 16, flair: 16, anticipation: 16 })),
    makePlayer('AMR1', { AMR: 20, MR: 18 }, base, mod({ dribbling: 16, crossing: 16, pace: 16, agility: 16 }), 'left'),
    makePlayer('ST1', { ST: 20 }, base, mod({ finishing: 17, composure: 16, offTheBall: 16, ...(profile === 'direct_aerial' ? { jumpingReach: 18, heading: 18, strength: 18 } : { jumpingReach: 10, heading: 10 }) })),
  ]

  if (!withBench) return starters

  const bench: Player[] = [
    makePlayer('GK2', { GK: 20 }, base - 2),
    makePlayer('DL2', { DL: 20, WBL: 16 }, base - 2, {}, 'left'),
    makePlayer('DC3', { DC: 20 }, base - 2),
    makePlayer('DC4', { DC: 20 }, base - 2),
    makePlayer('DR2', { DR: 20, WBR: 16 }, base - 2, {}, 'right'),
    makePlayer('DM3', { DM: 20, MC: 18 }, base - 2),
    makePlayer('MC3', { MC: 20, DM: 16 }, base - 2),
    makePlayer('AML2', { AML: 20, ML: 18 }, base - 2),
    makePlayer('AMC2', { AMC: 20, MC: 17 }, base - 2),
    makePlayer('AMR2', { AMR: 20, MR: 18 }, base - 2),
    makePlayer('ST2', { ST: 20 }, base - 2),
  ]
  return [...starters, ...bench]
}

describe('catalogue de schémas bicéphales', () => {
  it('chaque schéma a 11 postes uniques et des cases valides sans collision dans les deux phases', () => {
    for (const bp of TACTICAL_BLUEPRINTS) {
      expect(bp.slots, bp.id).toHaveLength(11)
      expect(new Set(bp.slots.map((s) => s.slotId)).size, bp.id).toBe(11)

      const ipCells = new Set<string>()
      const oopCells = new Set<string>()
      let gkCount = 0

      for (const s of bp.slots) {
        const ipPos = positionAt(s.ip.row, s.ip.col)
        const oopPos = positionAt(s.oop.row, s.oop.col)
        expect(ipPos, `${bp.id}/${s.slotId} IP`).not.toBeNull()
        expect(oopPos, `${bp.id}/${s.slotId} OOP`).not.toBeNull()
        if (s.ip.row === GK_ROW && s.ip.col === GK_COL) {
          gkCount++
          expect(s.oop.row).toBe(GK_ROW)
          expect(s.oop.col).toBe(GK_COL)
        } else {
          expect(isFieldCell(s.ip.row, s.ip.col), `${bp.id}/${s.slotId} IP field`).toBe(true)
          expect(isFieldCell(s.oop.row, s.oop.col), `${bp.id}/${s.slotId} OOP field`).toBe(true)
        }
        const ipKey = `${s.ip.row}:${s.ip.col}`
        const oopKey = `${s.oop.row}:${s.oop.col}`
        expect(ipCells.has(ipKey), `${bp.id} collision IP ${ipKey}`).toBe(false)
        expect(oopCells.has(oopKey), `${bp.id} collision OOP ${oopKey}`).toBe(false)
        ipCells.add(ipKey)
        oopCells.add(oopKey)
      }
      expect(gkCount, `${bp.id} GK`).toBe(1)
    }
  })
})

describe('consignes tactiques (modèle et garde-fous)', () => {
  it('normalise les objets vides ou corrompus et migre les anciens réglages vers FM27', () => {
    expect(normalizeTacticInstructions(null).team).toEqual(DEFAULT_TEAM_INSTRUCTIONS)
    expect(
      normalizeTacticInstructions({
        team: {
          mentality: 'invalid',
          tempo: 'higher',
          playOutOfDefence: true,
          passIntoSpace: true,
          playForSetPieces: true,
          focusPlay: 'both_flanks',
          overlapLeft: 'overlap',
          overlapRight: 'overlap',
          finalThird: 'work_ball_into_box',
          inTransitionWon: 'counter',
          dribbling: 'run_at_defence',
          pressingTrap: 'trap_inside',
          defensiveLineAction: 'default',
        },
      }).team,
    ).toMatchObject({
      mentality: 'balanced',
      tempo: 'higher',
      buildUpStrategy: 'play_through_press',
      passReception: 'pass_into_space',
      playForSetPieces: 'play_for_set_pieces',
      progressThrough: 'both_flanks',
      supportingRuns: 'overlap_both',
      patience: 'work_ball_into_box',
      attackingTransition: 'counter',
      finalThirdDribbling: 'run_at_defence',
      progressionDribbling: 'run_at_defence',
      highPressTrap: 'trap_inside',
      midBlockTrap: 'trap_inside',
      defensiveLineAction: 'balanced',
    })
    expect(countActiveTeamInstructions(DEFAULT_TEAM_INSTRUCTIONS)).toBe(0)
  })

  it('respecte l’exclusion mutuelle et les postes autorisés pour les consignes individuelles', () => {
    let list = togglePlayerInstruction([], 'shoot_more_often')
    expect(list).toEqual(['shoot_more_often'])
    // Basculer vers l'opposé remplace la consigne du même groupe
    list = togglePlayerInstruction(list, 'shoot_less_often')
    expect(list).toEqual(['shoot_less_often'])
    // Re-cliquer la même consigne la désactive
    list = togglePlayerInstruction(list, 'shoot_less_often')
    expect(list).toEqual([])

    // Un gardien No-Nonsense n'a que Passing Strategy (pass_it_shorter / more_direct_passes) en possession et aucune consigne OOP
    expect(availablePlayerInstructions('GK', 'ip', 'fm-no-nonsense-goalkeeper').map((d) => d.key)).toEqual([
      'pass_it_shorter',
      'more_direct_passes',
    ])
    expect(availablePlayerInstructions('GK', 'oop', 'fm-sweeper-keeper')).toEqual([])
    expect(
      sanitizePlayerInstructions(['pass_it_shorter', 'take_more_risks', 'tackle_harder', 'shoot_less_often'], {
        ipPosition: 'GK',
        oopPosition: 'GK',
        ipRoleId: 'fm-no-nonsense-goalkeeper',
        oopRoleId: 'fm-sweeper-keeper',
      }),
    ).toEqual(['pass_it_shorter'])

    // Defensive Midfielder (IP) : seuls Shooting, Passing Risk et Passing Strategy sont déverrouillés ; Screening DM (OOP) : Trigger Press verrouillé
    expect(availablePlayerInstructions('DM', 'ip', 'fm-defensive-midfielder').map((d) => d.key)).toEqual([
      'take_more_risks',
      'take_fewer_risks',
      'pass_it_shorter',
      'more_direct_passes',
      'shoot_more_often',
      'shoot_less_often',
    ])
    expect(availablePlayerInstructions('DM', 'oop', 'fm-screening-defensive-midfielder').map((d) => d.key)).toEqual([
      'mark_tighter',
      'tackle_harder',
      'ease_off_tackles',
    ])
    expect(availablePlayerInstructions('DC', 'ip', 'fm-centre-back').some((d) => d.key === 'cross_from_byline' || d.key === 'stay_wider')).toBe(false)

    // normalizeTacticSlots conserve les consignes compatibles et moveSlot nettoie celles devenues invalides
    const base = defaultTacticSlots(getFormation('4-2-3-1'))
    const withPi = base.map((s) => (s.slotId === 'aml' ? { ...s, instructions: ['cross_from_byline' as const, 'pass_it_shorter' as const] } : s))
    const normalized = normalizeTacticSlots(withPi, '4-2-3-1')
    expect(normalized.find((s) => s.slotId === 'aml')?.instructions).toEqual(['cross_from_byline', 'pass_it_shorter'])
    // Déplacer l'AML vers DC (ligne 4, col 2) supprime cross_from_byline (non disponible en DC) mais garde pass_it_shorter
    const moved = moveSlot(normalized, 'aml', 4, 2, DEFAULT_ROLES)
    expect(moved.find((s) => s.slotId === 'aml')?.instructions).toEqual(['pass_it_shorter'])
  })
})

describe('analyse d’équilibre collectif', () => {
  it('repère les défauts d’équilibre (pas de largeur, pas de couverture, trop de meneurs)', () => {
    const slots = defaultTacticSlots(getFormation('4-2-3-1'))
    // On met des rôles totalement déséquilibrés : deux latéraux intérieurs + deux ailiers intérieurs + 3 meneurs
    const broken = slots.map((s) => {
      if (s.slotId === 'dl' || s.slotId === 'dr') return { ...s, roleId: 'fm-inside-wing-back' }
      if (s.slotId === 'aml' || s.slotId === 'amr') return { ...s, roleId: 'fm-playmaking-winger' }
      if (s.slotId === 'amc') return { ...s, roleId: 'fm-free-role' }
      if (s.slotId === 'dml' || s.slotId === 'dmr') return { ...s, roleId: 'fm-box-to-box-midfielder' }
      return s
    })
    const report = analyzeTacticBalance(broken, [], DEFAULT_ROLES)
    expect(report.score).toBeLessThan(70)
    expect(report.checks.some((c) => c.status === 'issue' && c.id === 'flank_left')).toBe(true)
    expect(report.checks.some((c) => c.status === 'issue' && c.id === 'creativity')).toBe(true)
  })
})

describe('note d’équilibre et corrections', () => {
  /** 4-3-3 : deux Winger et une pointe, un seul joueur attaque la surface. */
  const lonely = (ids: number[] = []) => defaultTacticSlots(getFormation('4-3-3')).map((s, i) => {
    const slot = { ...s, lockedPlayerId: ids[i] ?? null }
    if (s.slotId === 'aml' || s.slotId === 'amr') return { ...slot, roleId: 'fm-winger' }
    if (s.slotId === 'mcl') return { ...slot, roleId: 'fm-midfield-playmaker' }
    if (s.slotId === 'mcr') return { ...slot, roleId: 'fm-central-midfielder' }
    if (s.slotId === 'st') return { ...slot, roleId: 'fm-channel-forward' }
    return slot
  })

  it('un défaut grave n’est jamais compensé par les points forts', () => {
    const report = analyzeTacticBalance(lonely(), [], DEFAULT_ROLES)
    expect(report.checks[0]).toMatchObject({ id: 'box_presence', status: 'issue' })
    expect(report.score).toBeLessThan(80)
  })

  it('les rôles de base sans ballon enregistrés avant la v0.52 prennent leur version sans ballon', () => {
    const old = defaultTacticSlots(getFormation('4-2-3-1')).map((s) => (s.slotId === 'dl' ? { ...s, oop: { ...s.oop, roleId: 'fm-full-back' } } : s))
    const dl = normalizeTacticSlots(old, '4-2-3-1').find((s) => s.slotId === 'dl')!
    expect(dl.oop.roleId).toBe('fm-full-back-oop')
    expect(dl.roleId).toBe(old.find((s) => s.slotId === 'dl')!.roleId)
  })

  it('100 seulement sans aucune remarque', () => {
    for (const f of ['4-3-3', '4-2-3-1', '4-4-2']) {
      const r = analyzeTacticBalance(defaultTacticSlots(getFormation(f)), [], DEFAULT_ROLES)
      expect(r.score === 100, f).toBe(r.checks.every((c) => c.status === 'good'))
    }
  })

  it('improveRoles règle le défaut sans toucher aux joueurs ni aux cases', () => {
    const squad = makeSquad('pressing', false)
    const slots = lonely(squad.map((p) => p.id))
    const before = analyzeTacticBalance(slots, squad, DEFAULT_ROLES)
    const fixed = improveRoles(slots, squad, DEFAULT_ROLES)
    const after = analyzeTacticBalance(fixed.slots, squad, DEFAULT_ROLES)
    expect(after.score).toBe(fixed.score)
    expect(after.score).toBeGreaterThan(before.score)
    expect(after.checks.find((c) => c.id === 'box_presence')?.status).toBe('good')
    expect(fixed.changes.length).toBeGreaterThan(0)
    const cells = (list: TacticSlot[]) => list.map((s) => [s.slotId, s.lockedPlayerId, s.row, s.col, s.oop.row, s.oop.col])
    expect(cells(fixed.slots)).toEqual(cells(slots))
    // rien à corriger : la tactique est rendue telle quelle
    if (after.score === 100) expect(improveRoles(fixed.slots, squad, DEFAULT_ROLES).slots).toBe(fixed.slots)
  })

  it('signale le meilleur buteur laissé hors de la surface, stats comprises', () => {
    const squad = makeSquad('pressing', false).map((p) => ({ ...p, attributes: { ...p.attributes, finishing: 12, offTheBall: 12, composure: 12, anticipation: 12 } }))
    const slots = defaultTacticSlots(getFormation('4-2-3-1')).map((s, i) => ({
      ...s, lockedPlayerId: squad[i].id, ...(s.slotId === 'aml' ? { roleId: 'fm-winger' } : s.slotId === 'amc' ? { roleId: 'fm-second-striker' } : {}),
    }))
    const aml = slots.find((s) => s.slotId === 'aml')!.lockedPlayerId!
    const form = new Map([[aml, { minutes: 2700, levels: {}, threat: 98, creation: null, threat90: { value: 0.61, label: 'npxG' as const } }]])
    const find = (f?: typeof form) => analyzeTacticBalance(slots, squad, DEFAULT_ROLES, f).checks.find((c) => c.id === 'finisher')
    expect(find()?.status).toBe('good')
    expect(find(form)).toMatchObject({ status: 'warn' })
    expect(find(form)?.detail).toContain('0.61 npxG/90')
  })
})

describe('optimizeTactic', () => {
  it('à attributs égaux, titularise le joueur qui a les meilleures stats', () => {
    const squad = makeSquad('pressing', false)
    const st = squad[10]
    const twin = { ...st, id: 9999, name: 'ST en forme' }
    const f = (level: number) => ({ minutes: 2400, levels: { finishing: level }, threat: level, creation: null, threat90: null })
    const xi = (good: number, bad: number) => optimizeTactic([...squad, twin], DEFAULT_ROLES, { form: new Map([[good, f(95)], [bad, f(5)]]) })
      .slots.filter((s) => s.row === 0).map((s) => s.lockedPlayerId)
    expect(xi(twin.id, st.id)).toContain(twin.id)
    expect(xi(st.id, twin.id)).toContain(st.id)
  })

  it('produit une tactique complète avec consignes d’équipe, consignes individuelles et explications', () => {
    const squad = makeSquad('pressing', true)
    const res = optimizeTactic(squad, DEFAULT_ROLES)

    expect(res.slots).toHaveLength(11)
    expect(res.slots.every((s) => s.lockedPlayerId !== null)).toBe(true)
    expect(new Set(res.slots.map((s) => s.lockedPlayerId)).size).toBe(11)
    expect(res.analysis.scores.balance).toBeGreaterThanOrEqual(80)
    expect(res.analysis.reasons.length).toBeGreaterThanOrEqual(5)
    expect(countActiveTeamInstructions(res.instructions.team)).toBeGreaterThan(3)
    // Des consignes individuelles ont été générées sur les titulaires et sont toutes autorisées pour leur poste et leur rôle
    const totalPi = res.slots.reduce((acc, s) => acc + (s.instructions?.length ?? 0), 0)
    expect(totalPi).toBeGreaterThan(3)
    for (const s of res.slots) {
      const ipPos = positionAt(s.row, s.col)!
      const oopPos = positionAt(s.oop.row, s.oop.col)!
      const allowed = new Set([
        ...availablePlayerInstructions(ipPos, 'ip', s.roleId, res.instructions.team),
        ...availablePlayerInstructions(oopPos, 'oop', s.oop.roleId, res.instructions.team),
      ].map((d) => d.key))
      for (const k of s.instructions ?? []) {
        expect(allowed.has(k), `${s.slotId} (${s.roleId} / ${s.oop.roleId}) → ${k}`).toBe(true)
      }
    }
    // Effectif presseur athlétique → pressing haut et contre-pressing
    expect(res.instructions.team.lineOfEngagement).toBe('high_press')
    expect(res.instructions.team.inTransitionLost).toBe('counter_press')
  })

  it('adapte mentalité, bloc et rythme au niveau relatif par rapport au championnat', () => {
    const squad = makeSquad('possession', true)
    const dominant: LeagueContext = {
      leagueName: 'Ligue 1', ownLevel: 76, leagueLevel: 68, delta: 8, tier: classifyLeagueTier(8),
    }
    const underdog: LeagueContext = {
      leagueName: 'Premier League', ownLevel: 64, leagueLevel: 72, delta: -8, tier: classifyLeagueTier(-8),
    }

    const domRes = optimizeTactic(squad, DEFAULT_ROLES, { leagueContext: dominant })
    const undRes = optimizeTactic(squad, DEFAULT_ROLES, { leagueContext: underdog })

    expect(['attacking', 'positive']).toContain(domRes.instructions.team.mentality)
    expect(['cautious', 'balanced']).toContain(undRes.instructions.team.mentality)
    expect(domRes.instructions.team.lineOfEngagement).toBe('high_press')
    expect(undRes.instructions.team.lineOfEngagement).not.toBe('high_press')
    expect(domRes.analysis.leagueContext?.tier).toBe('dominant')
    expect(undRes.analysis.leagueContext?.tier).toBe('underdog')
  })

  it('adapte les consignes au profil de l’effectif (aérien/direct vs jeu de possession)', () => {
    const aerialSquad = makeSquad('direct_aerial', true)
    const possSquad = makeSquad('possession', true)

    const aerialRes = optimizeTactic(aerialSquad, DEFAULT_ROLES)
    const possRes = optimizeTactic(possSquad, DEFAULT_ROLES)

    expect(aerialRes.instructions.team.crossing).toBe('floated_crosses')
    expect(possRes.instructions.team.buildUpStrategy).toBe('play_through_press')
    expect(['shorter', 'standard']).toContain(possRes.instructions.team.passingDirectness)
  })

  it('choisit une défense à 3 avec forme distincte IP/OOP quand l’effectif est bâti pour ça', () => {
    const back3Squad: Player[] = [
      makePlayer('GK', { GK: 20 }, 15),
      makePlayer('DC1', { DC: 20 }, 16),
      makePlayer('DC2', { DC: 20 }, 16),
      makePlayer('DC3', { DC: 20 }, 16),
      makePlayer('WBL', { WBL: 20, DL: 18 }, 16, { crossing: 16, stamina: 17 }, 'left'),
      makePlayer('WBR', { WBR: 20, DR: 18 }, 16, { crossing: 16, stamina: 17 }, 'right'),
      makePlayer('DM1', { DM: 20, MC: 18 }, 15),
      makePlayer('MC1', { MC: 20 }, 16, { passing: 17, vision: 16 }),
      makePlayer('MC2', { MC: 20 }, 16, { workRate: 17, stamina: 17 }),
      makePlayer('ST1', { ST: 20 }, 17, { finishing: 17, pace: 16 }),
      makePlayer('ST2', { ST: 20 }, 17, { finishing: 16, heading: 17, jumpingReach: 17 }),
    ]
    const res = optimizeTactic(back3Squad, DEFAULT_ROLES)
    expect(res.ipShape).toBe('5-1-2-2') // 3 DC + 2 WB + 1 DM + 2 MC + 2 ST
    expect(res.oopShape).toBe('5-3-2')
    // Les pistons montent en WBL/WBR avec ballon et redescendent en DL/DR sans ballon
    const moving = res.slots.filter((s) => s.row !== s.oop.row || s.col !== s.oop.col)
    expect(moving.length).toBeGreaterThanOrEqual(2)
  })

  it('gère un effectif vide ou incomplet sans planter', () => {
    const empty = optimizeTactic([], DEFAULT_ROLES)
    expect(empty.slots).toHaveLength(11)
    expect(empty.slots.every((s) => s.lockedPlayerId === null)).toBe(true)

    const partial = optimizeTactic(makeSquad('pressing', false).slice(0, 5), DEFAULT_ROLES)
    expect(partial.slots.filter((s) => s.lockedPlayerId !== null)).toHaveLength(5)
  })

  it('formate un résumé texte clair prêt à recopier dans FM27', () => {
    const squad = makeSquad('pressing', false)
    const res = optimizeTactic(squad, DEFAULT_ROLES)
    const txt = formatTacticSummary('Optimal Test', res.slots, squad, DEFAULT_ROLES, res.instructions, {
      mentality: {
        very_defensive: 'Very Defensive', defensive: 'Defensive', cautious: 'Cautious',
        balanced: 'Balanced', positive: 'Positive', attacking: 'Attacking', very_attacking: 'Very Attacking',
      },
      style: {
        gegenpress: 'Gegenpress', control_possession: 'Control Possession', vertical_tiki_taka: 'Vertical Tiki-Taka',
        fluid_counter: 'Fluid Counter-Attack', direct_counter: 'Direct Counter-Attack', wing_play: 'Wing Play', mid_block_control: 'Mid-Block Control',
      },
      teamValues: {},
      playerInstructions: Object.fromEntries(
        PLAYER_INSTRUCTION_KEYS.map((k) => [k, k]),
      ) as Record<PlayerInstructionKey, string>,
      positions: { GK: 'GK', DL: 'DL', DC: 'DC', DR: 'DR', WBL: 'WBL', WBR: 'WBR', DM: 'DM', ML: 'ML', MC: 'MC', MR: 'MR', AML: 'AML', AMC: 'AMC', AMR: 'AMR', ST: 'ST' },
      roleName: (r) => r.name,
    })
    expect(txt).toContain('=== Optimal Test ===')
    expect(txt).toContain('In Possession (Team)')
    expect(txt).toContain('Out of Possession (Team)')
    expect(txt).toContain('Roles & Player Instructions')
  })
})
