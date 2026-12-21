import { describe, expect, it } from 'vitest'
import { isAttributeKey } from './attributes'
import { cleanStoredRoles, DEFAULT_ROLES, DEFAULT_OOP_ROLE_BY_POSITION, DEFAULT_ROLE_BY_POSITION } from './defaultRoles'
import { FM_ROLES } from './fmRoles'
import { POSITIONS } from './positions'

describe('fmRoles', () => {
  it('79 rôles FM (40 avec ballon, 39 sans), identifiants uniques, poids 1/3/5 sur des attributs connus', () => {
    expect(FM_ROLES).toHaveLength(79)
    expect(FM_ROLES.filter((r) => r.phase === 'ip')).toHaveLength(40)
    expect(FM_ROLES.filter((r) => r.phase === 'oop')).toHaveLength(39)
    expect(new Set(DEFAULT_ROLES.map((r) => r.id)).size).toBe(DEFAULT_ROLES.length)
    for (const r of FM_ROLES) {
      const entries = Object.entries(r.weights)
      expect(entries.filter(([, w]) => w === 3).length).toBeGreaterThan(0)
      for (const [a, w] of entries) {
        expect(isAttributeKey(a)).toBe(true)
        expect([1, 3, 5]).toContain(w)
      }
    }
  })

  it('attributs de FM27 : captures du jeu (avec ballon) et version sans ballon distincte', () => {
    const keys = (id: string) => Object.entries(FM_ROLES.find((r) => r.id === id)!.weights).filter(([, w]) => w === 3).map(([a]) => a)
    expect(keys('fm-wide-central-midfielder')).toEqual(['decisions', 'firstTouch', 'passing', 'tackling', 'teamwork'])
    expect(keys('fm-wide-midfielder')).toEqual(['crossing', 'decisions', 'passing', 'teamwork', 'technique'])
    expect(keys('fm-centre-forward')).toEqual(['composure', 'firstTouch', 'heading', 'offTheBall', 'strength', 'technique'])
    expect(keys('fm-centre-forward-oop')).toEqual(['anticipation', 'decisions', 'workRate'])
  })

  it('chaque poste a des rôles FM avec ballon et sans ballon', () => {
    for (const p of POSITIONS) {
      expect(FM_ROLES.some((r) => r.phase === 'ip' && r.positions.includes(p))).toBe(true)
      expect(FM_ROLES.some((r) => r.phase === 'oop' && r.positions.includes(p))).toBe(true)
    }
  })

  it('les rôles par défaut des postes existent, dans la bonne phase et au bon poste', () => {
    for (const p of POSITIONS) {
      const ip = FM_ROLES.find((r) => r.id === DEFAULT_ROLE_BY_POSITION[p])
      const oop = FM_ROLES.find((r) => r.id === DEFAULT_OOP_ROLE_BY_POSITION[p])
      expect(ip?.phase, p).toBe('ip')
      expect(ip?.positions, p).toContain(p)
      expect(oop?.phase, p).toBe('oop')
      expect(oop?.positions, p).toContain(p)
    }
  })

  it('retire des listes enregistrées les profils du notebook et les anciens rôles FM', () => {
    const fm24 = { id: 'fm-afa', name: 'Advanced Forward (Attack)', positions: ['ST' as const], weights: { finishing: 5 } }
    const notebook = { id: 'str', name: 'Striker', positions: ['ST' as const], weights: { finishing: 11 } }
    const mine = { id: 'mon-role', name: 'Perso', positions: ['ST' as const], weights: { pace: 5 } }
    expect(cleanStoredRoles([fm24, notebook])).toBeNull()
    const dc = FM_ROLES.find((r) => r.id === 'fm-poacher')!
    expect(cleanStoredRoles([fm24, notebook, mine, dc])).toEqual([mine, dc])
    const current = [mine, dc]
    expect(cleanStoredRoles(current)).toBe(current)
  })

  it('met à jour les rôles restés aux valeurs FM26, garde ceux que l’utilisateur a modifiés', () => {
    const fm26 = {
      id: 'fm-tracking-winger', name: 'Tracking Winger', phase: 'oop' as const, positions: ['AML' as const, 'AMR' as const],
      weights: { acceleration: 5, pace: 5, stamina: 5, workRate: 5, marking: 3 },
    }
    const edited = { ...fm26, weights: { ...fm26.weights, marking: 5 } }
    const fm27 = FM_ROLES.find((r) => r.id === fm26.id)!
    const winger = FM_ROLES.find((r) => r.id === 'fm-winger')!
    // la version sans ballon du Winger arrive avec la mise à jour
    const updated = cleanStoredRoles([fm26, winger])!
    expect(updated.map((r) => r.id)).toEqual(['fm-tracking-winger', 'fm-winger', 'fm-winger-oop'])
    expect(updated[0]).toEqual(fm27)
    expect(cleanStoredRoles(updated)).toBe(updated)
    expect(cleanStoredRoles([edited])).toEqual([edited])
    // liste identique aux rôles par défaut : plus rien de personnel
    expect(cleanStoredRoles(FM_ROLES.map((r) => ({ ...r })))).toBeNull()
    expect(cleanStoredRoles(FM_ROLES.filter((r) => !r.id.endsWith('-oop')))).toBeNull()
  })
})
