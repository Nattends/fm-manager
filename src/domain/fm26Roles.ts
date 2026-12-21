import type { RoleDefinition } from './types'

/** Empreinte des postes et des poids d'un rôle (sans ordre). */
export function roleFingerprint(role: Pick<RoleDefinition, 'positions' | 'weights'>): string {
  const weights = Object.entries(role.weights).filter(([, w]) => w).map(([a, w]) => `${a}:${w}`).sort()
  const text = `${[...role.positions].sort().join(' ')}|${weights.join(' ')}`
  let hash = 0x811c9dc5
  for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 0x01000193) >>> 0
  return hash.toString(36)
}

/**
 * Empreintes des rôles par défaut jusqu'à la v0.51 (guide FM26). Un rôle enregistré qui a encore cette empreinte n'a
 * pas été modifié par l'utilisateur : `cleanStoredRoles` le remplace par celui de FM27.
 */
export const FM26_FINGERPRINTS: Record<string, string> = {
  'fm-goalkeeper': 'rr9rae',
  'fm-ball-playing-goalkeeper': 'i7aef1',
  'fm-no-nonsense-goalkeeper': 'gmebeg',
  'fm-line-holding-keeper': '16ds8ok',
  'fm-sweeper-keeper': '1n419g9',
  'fm-centre-back': '1jwgiiz',
  'fm-ball-playing-centre-back': 'sm1uu9',
  'fm-no-nonsense-centre-back': '11z6vqp',
  'fm-wide-centre-back': 'q0n34l',
  'fm-advanced-centre-back': '15feo8i',
  'fm-overlapping-centre-back': '1rds6n',
  'fm-covering-centre-back': 'ty11zx',
  'fm-stopping-centre-back': 'qbotko',
  'fm-covering-wide-centre-back': 'ty11zx',
  'fm-stopping-wide-centre-back': 'qbotko',
  'fm-full-back': '1uhb4ox',
  'fm-inside-full-back': 'p1twmc',
  'fm-holding-full-back': '1mqfvdq',
  'fm-pressing-full-back': '11j1ddl',
  'fm-inside-wing-back': '1ijo2lc',
  'fm-playmaking-wing-back': '1eyyzqw',
  'fm-wing-back': '1v5qg6o',
  'fm-advanced-wing-back': '1c995z7',
  'fm-holding-wing-back': '1lshh56',
  'fm-pressing-wing-back': '57o8q5',
  'fm-defensive-midfielder': 'ijentf',
  'fm-box-to-box-midfielder': '1icwdiv',
  'fm-box-to-box-playmaker': '13918ph',
  'fm-deep-lying-playmaker': 'rcajnj',
  'fm-half-back': '9ah48g',
  'fm-dropping-defensive-midfielder': 'hctwsx',
  'fm-pressing-defensive-midfielder': 'd2l5d8',
  'fm-screening-defensive-midfielder': 'e6nvyj',
  'fm-wide-covering-defensive-midfielder': '1t18l8b',
  'fm-central-midfielder': 'qc77ll',
  'fm-advanced-playmaker': '1u08e25',
  'fm-midfield-playmaker': '2lx5c2',
  'fm-wide-central-midfielder': 'a4apkk',
  'fm-pressing-central-midfielder': 'j5xqft',
  'fm-screening-central-midfielder': '11krebi',
  'fm-wide-covering-central-midfielder': '1k4u1l0',
  'fm-wide-midfielder': '1qykw2c',
  'fm-tracking-wide-midfielder': 'o3z8c8',
  'fm-wide-outlet-wide-midfielder': 'ptt828',
  'fm-inside-winger': '1f4oe9y',
  'fm-playmaking-winger': '1r21r6d',
  'fm-winger': '1agnxez',
  'fm-attacking-midfielder': '1jj0k8p',
  'fm-channel-midfielder': 'k1ewpv',
  'fm-free-role': '13dgaft',
  'fm-second-striker': '3nvmkm',
  'fm-central-outlet-attacking-midfielder': '3ux5jp',
  'fm-splitting-outlet-attacking-midfielder': '1otqwcx',
  'fm-tracking-attacking-midfielder': '45lfyx',
  'fm-wide-forward': '1eg0nno',
  'fm-inside-forward': 'i77r83',
  'fm-inside-outlet-winger': '18ppnq6',
  'fm-tracking-winger': 'yg68ve',
  'fm-wide-outlet-winger': 'smrlpu',
  'fm-centre-forward': '1egd3ua',
  'fm-channel-forward': 'yljz83',
  'fm-deep-lying-forward': '1vnrgn7',
  'fm-false-nine': '1bvcbny',
  'fm-poacher': '43mg7q',
  'fm-target-forward': '1hig48d',
  'fm-central-outlet-centre-forward': '187w55n',
  'fm-splitting-outlet-centre-forward': '187zujf',
  'fm-tracking-centre-forward': 'g1p1gb',
}
