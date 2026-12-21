import { FM26_FINGERPRINTS, roleFingerprint } from './fm26Roles'
import { FM_ROLE_PREFIX, FM_ROLES } from './fmRoles'
import type { Position } from './positions'
import type { Phase, RoleDefinition } from './types'

/** Rôles par défaut : les rôles FM26/FM27 (fmRoles.ts). */
export const DEFAULT_ROLES: RoleDefinition[] = FM_ROLES

/** Rôle avec ballon proposé par défaut pour chaque poste. */
export const DEFAULT_ROLE_BY_POSITION: Record<Position, string> = {
  GK: 'fm-goalkeeper',
  DL: 'fm-full-back', DC: 'fm-centre-back', DR: 'fm-full-back',
  WBL: 'fm-wing-back', DM: 'fm-defensive-midfielder', WBR: 'fm-wing-back',
  ML: 'fm-wide-midfielder', MC: 'fm-central-midfielder', MR: 'fm-wide-midfielder',
  AML: 'fm-winger', AMC: 'fm-attacking-midfielder', AMR: 'fm-winger',
  ST: 'fm-centre-forward',
}

/** Rôle sans ballon proposé par défaut pour chaque poste. */
export const DEFAULT_OOP_ROLE_BY_POSITION: Record<Position, string> = {
  GK: 'fm-line-holding-keeper',
  DL: 'fm-holding-full-back', DC: 'fm-covering-centre-back', DR: 'fm-holding-full-back',
  WBL: 'fm-holding-wing-back', DM: 'fm-screening-defensive-midfielder', WBR: 'fm-holding-wing-back',
  ML: 'fm-tracking-wide-midfielder', MC: 'fm-screening-central-midfielder', MR: 'fm-tracking-wide-midfielder',
  AML: 'fm-tracking-winger', AMC: 'fm-tracking-attacking-midfielder', AMR: 'fm-tracking-winger',
  ST: 'fm-tracking-centre-forward',
}

/** Rôle par défaut d'un poste dans une phase de jeu. */
export function defaultRoleFor(position: Position, phase: Phase): string {
  return (phase === 'oop' ? DEFAULT_OOP_ROLE_BY_POSITION : DEFAULT_ROLE_BY_POSITION)[position]
}

/** Identifiants des anciens profils du notebook « position score calculator » (retirés). */
const LEGACY_NOTEBOOK_IDS = new Set(['gk', 'fb', 'cb', 'dm', 'vol', 'box2', 'w', 'amrl', 'amc', 'str'])

/** Rôle disparu : ancien profil du notebook ou ancien rôle FM (FM24). */
function isObsoleteRole(role: RoleDefinition, current: Set<string>): boolean {
  return LEGACY_NOTEBOOK_IDS.has(role.id) || (role.id.startsWith(FM_ROLE_PREFIX) && !current.has(role.id))
}

/**
 * Liste de rôles enregistrée, mise à jour : rôles disparus retirés (profils du notebook, rôles FM24), rôles restés aux
 * valeurs du guide FM26 remplacés par ceux de FM27, versions sans ballon (`-oop`) ajoutées si la liste date d'avant.
 * Renvoie null (rôles par défaut) si elle ne contient plus rien de personnel, la liste inchangée s'il n'y a rien à faire.
 */
export function cleanStoredRoles(list: RoleDefinition[]): RoleDefinition[] | null {
  const current = new Map(FM_ROLES.map((r) => [r.id, r]))
  const next = list
    .filter((r) => !isObsoleteRole(r, new Set(current.keys())))
    .map((r) => {
      const fm27 = current.get(r.id)
      if (!fm27 || FM26_FINGERPRINTS[r.id] !== roleFingerprint(r) || roleFingerprint(fm27) === roleFingerprint(r)) return r
      return { ...fm27, name: r.name }
    })
  const isOop = (r: RoleDefinition) => r.id.startsWith(FM_ROLE_PREFIX) && r.id.endsWith('-oop')
  if (!next.some(isOop)) {
    const ids = new Set(next.map((r) => r.id))
    next.push(...FM_ROLES.filter((r) => isOop(r) && ids.has(r.id.slice(0, -'-oop'.length))))
  }
  const isDefault = (r: RoleDefinition) => {
    const fm27 = current.get(r.id)
    return fm27 !== undefined && fm27.name === r.name && roleFingerprint(fm27) === roleFingerprint(r)
  }
  if (next.length === 0 || (next.length === FM_ROLES.length && next.every(isDefault))) return null
  return next.length === list.length && next.every((r, i) => r === list[i]) ? list : next
}

/** Vrai si la liste de rôles est au format actuel (poids par attribut). */
export function isRoleList(value: unknown): value is RoleDefinition[] {
  return Array.isArray(value) && value.every((r) => r && typeof r === 'object' && 'weights' in r && Array.isArray(r.positions))
}
