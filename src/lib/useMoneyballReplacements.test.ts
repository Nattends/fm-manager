import { describe, expect, it } from 'vitest'
import { rateRole } from '@/domain/rating'
import type { Player, RoleDefinition } from '@/domain/types'
import { freeRoleTeam } from './useMoneyballReplacements'

const role: RoleDefinition = {
  id: 'finisher', name: 'Finisher', positions: ['ST', 'AMC'], weights: { finishing: 5 },
}

function player(id: number, name: string, finishing: number, onLoan = false): Player {
  return {
    id, name, age: 25, nationality: 'fr', clubId: 1, club: '', onLoan, foot: 'right',
    positions: { ST: 20, AMC: 20 }, caStars: 3, paStars: 3, contractEnd: null, wage: null, value: null,
    status: 'rotation', notes: '', attributes: { finishing }, photo: null, photoLookup: null,
  }
}

describe('freeRoleTeam', () => {
  it('utilise le joueur comme titulaire et le meilleur coéquipier non prêté comme doublure sur chaque poste', () => {
    const me = player(1, 'Me', 20)
    const bestOther = player(2, 'Best other', 16)
    const squad = [me, player(3, 'Weaker', 8), player(4, 'Loaned', 20, true), bestOther]

    const slots = freeRoleTeam(me, squad, role)

    expect(slots.map((s) => s.slotId)).toEqual(['free:ST', 'free:AMC'])
    for (const slot of slots) {
      const position = slot.ip.position
      expect(slot.oop).toEqual({ role, position })
      expect(slot.starter).toBe(rateRole(me, role, position).score)
      expect(slot.starterName).toBe('Me')
      expect(slot.backup).toBe(rateRole(bestOther, role, position).score)
    }
  })
})
