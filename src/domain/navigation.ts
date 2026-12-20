// Navigation de l'appli : 4 onglets, chacun avec ses sous-onglets.

export const NAV = {
  squad: ['first', 'loaned', 'youth', 'progress', 'planning'],
  tactic: ['lineup', 'roles'],
  recruit: ['scouting', 'moneyball', 'clubs', 'leagues'],
  settings: ['general', 'data', 'rating', 'versions'],
} as const

export type Section = keyof typeof NAV
export type SubPage<S extends Section = Section> = (typeof NAV)[S][number]
export interface PageRef { section: Section; sub: SubPage }

export const SECTIONS = Object.keys(NAV) as Section[]

/** Anciens identifiants de page (navigation à 8 onglets) → nouvel emplacement. */
const LEGACY: Record<string, PageRef> = {
  squad: { section: 'squad', sub: 'first' },
  youth: { section: 'squad', sub: 'youth' },
  tactic: { section: 'tactic', sub: 'lineup' },
  roles: { section: 'tactic', sub: 'roles' },
  scouting: { section: 'recruit', sub: 'scouting' },
  moneyball: { section: 'recruit', sub: 'moneyball' },
  clubs: { section: 'recruit', sub: 'clubs' },
  settings: { section: 'settings', sub: 'general' },
}

export const DEFAULT_PAGE: PageRef = { section: 'squad', sub: 'first' }

export function isSubPage(section: Section, sub: string): sub is SubPage {
  return (NAV[section] as readonly string[]).includes(sub)
}

/** Page enregistrée (« section/sous-onglet », ou ancien identifiant) → page valide. */
export function parsePage(stored: string | null): PageRef {
  if (!stored) return DEFAULT_PAGE
  if (stored in LEGACY) return LEGACY[stored]
  const [section, sub] = stored.split('/')
  if (!(section in NAV)) return DEFAULT_PAGE
  const s = section as Section
  return { section: s, sub: sub && isSubPage(s, sub) ? sub : NAV[s][0] }
}

export const pageKey = (p: PageRef) => `${p.section}/${p.sub}`

/** Emplacement complet restauré par l'historique : page et effectif de club demandé. */
export interface NavigationLocation {
  page: PageRef
  pendingClubSquad: string | null
}

/** Clé sérialisable pour `history.state`, sans perdre les caractères spéciaux des noms de clubs. */
export const navigationLocationKey = (location: NavigationLocation): string =>
  JSON.stringify([pageKey(location.page), location.pendingClubSquad])

/** Relit une entrée d'historique écrite par l'application ; rejette les états étrangers ou invalides. */
export function parseNavigationLocationKey(key: unknown): NavigationLocation | null {
  if (typeof key !== 'string') return null
  try {
    const value: unknown = JSON.parse(key)
    if (!Array.isArray(value) || value.length !== 2) return null
    const page: unknown = value[0]
    const pendingClubSquad: unknown = value[1]
    if (typeof page !== 'string' || (pendingClubSquad !== null && typeof pendingClubSquad !== 'string')) return null
    const parsed = parsePage(page)
    if (pageKey(parsed) !== page) return null
    return { page: parsed, pendingClubSquad }
  } catch {
    return null
  }
}

/** Boutons X1/X2 de la souris : retour et avance, comme dans un navigateur. */
export function mouseNavigationDirection(button: number): -1 | 1 | null {
  return button === 3 ? -1 : button === 4 ? 1 : null
}
