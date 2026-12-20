import { attrTier, type AttrTier } from '@/domain/attrThresholds'
import { lineOf } from '@/domain/lineup'
import { getAttrThresholds } from '@/lib/attrThresholds'
import type { Position } from '@/domain/positions'
import type { PlayerStatus } from '@/domain/types'

/** Couleurs partagées de l'appli (palette Atlassian Dark) : notes, attributs, familiarité, statuts, poids des rôles. */

/** Couleur d'une note sur 100 : élite (88+), très bon (75+), correct (60+), moyen (45+), faible. */
export function scoreColor(score: number): string {
  if (score >= 88) return 'bg-[#164555] text-[#9DD9EE] ring-[#6CC3E0]/40'
  if (score >= 75) return 'bg-[#164B35] text-[#7EE2B8] ring-[#4BCE97]/40'
  if (score >= 60) return 'bg-[#223B24] text-[#B3E88F] ring-[#7AC74F]/35'
  if (score >= 45) return 'bg-[#533F04] text-[#F8E6A0] ring-[#F5CD47]/40'
  return 'bg-[#5D1F1A] text-[#FD9891] ring-[#F87168]/40'
}

/** Couleur d'une note moyenne en match (échelle FM, 1-10) : excellente (7,5+), bonne (7+), correcte (6,7+), moyenne (6,4+), faible. */
export function matchRatingColor(v: number): string {
  if (v >= 7.5) return 'bg-[#164555] text-[#9DD9EE] ring-[#6CC3E0]/40'
  if (v >= 7) return 'bg-[#164B35] text-[#7EE2B8] ring-[#4BCE97]/40'
  if (v >= 6.7) return 'bg-[#223B24] text-[#B3E88F] ring-[#7AC74F]/35'
  if (v >= 6.4) return 'bg-[#533F04] text-[#F8E6A0] ring-[#F5CD47]/40'
  return 'bg-[#5D1F1A] text-[#FD9891] ring-[#F87168]/40'
}

/** Couleur d'une capacité FM (CA / PA, 1-200) : classe mondiale (170+), très bon (150+), bon (130+), correct (110+), faible. */
export function abilityColor(v: number): string {
  if (v >= 170) return 'bg-[#164555] text-[#9DD9EE] ring-[#6CC3E0]/40'
  if (v >= 150) return 'bg-[#164B35] text-[#7EE2B8] ring-[#4BCE97]/40'
  if (v >= 130) return 'bg-[#223B24] text-[#B3E88F] ring-[#7AC74F]/35'
  if (v >= 110) return 'bg-[#533F04] text-[#F8E6A0] ring-[#F5CD47]/40'
  return 'bg-[#5D1F1A] text-[#FD9891] ring-[#F87168]/40'
}

/** Seule la couleur du texte d'une note (pour les chiffres sans fond). */
export function scoreText(score: number): string {
  return scoreColor(score).split(' ').find((c) => c.startsWith('text-')) ?? ''
}

function percentileTone(p: number): { bg: string; fill: string } {
  if (p >= 80) return { bg: 'bg-[#6CC3E0]', fill: '#6CC3E0' }
  if (p >= 60) return { bg: 'bg-[#4BCE97]', fill: '#4BCE97' }
  if (p >= 40) return { bg: 'bg-[#94C748]', fill: '#94C748' }
  if (p >= 20) return { bg: 'bg-[#F5CD47]', fill: '#F5CD47' }
  return { bg: 'bg-[#F87168]', fill: '#F87168' }
}

/** Barre de percentile d'une stat (0-100) : comparé aux joueurs du même poste. */
export function percentileColor(p: number): string {
  return percentileTone(p).bg
}

/** Remplissage SVG d'un percentile, avec les mêmes seuils que `percentileColor`. */
export function percentileFill(p: number): string {
  return percentileTone(p).fill
}

/** Note sur fond plein (cartes du terrain) : plus lisible sur une photo ou un fond coloré. */
export function scoreSolid(score: number): string {
  if (score >= 88) return 'bg-[#6CC3E0] text-[#1D2125] ring-[#9DD9EE]/60'
  if (score >= 75) return 'bg-[#4BCE97] text-[#1D2125] ring-[#7EE2B8]/60'
  if (score >= 60) return 'bg-[#94C748] text-[#1D2125] ring-[#B3DF72]/60'
  if (score >= 45) return 'bg-[#F5CD47] text-[#1D2125] ring-[#F8E6A0]/60'
  return 'bg-[#F87168] text-[#1D2125] ring-[#FD9891]/60'
}

/** Couleurs d'une ligne du terrain (comme dans FM) : gardien, défense, milieu, attaque. */
export type LineColorKey = 'goalkeeper' | 'defence' | 'midfield' | 'attack'

export const LINE_COLORS: Record<LineColorKey, { bar: string; chip: string; soft: string; accent: string }> = {
  goalkeeper: { bar: 'bg-[#F5CD47] text-[#1D2125]', chip: 'bg-[#F5CD47] text-[#1D2125]', soft: 'bg-[#533F04] text-[#F8E6A0]', accent: 'border-t-[#F5CD47]' },
  defence: { bar: 'bg-[#579DFF] text-[#1D2125]', chip: 'bg-[#579DFF] text-[#1D2125]', soft: 'bg-[#1C2B41] text-[#85B8FF]', accent: 'border-t-[#579DFF]' },
  midfield: { bar: 'bg-[#4BCE97] text-[#1D2125]', chip: 'bg-[#4BCE97] text-[#1D2125]', soft: 'bg-[#164B35] text-[#7EE2B8]', accent: 'border-t-[#4BCE97]' },
  attack: { bar: 'bg-[#F87168] text-[#1D2125]', chip: 'bg-[#F87168] text-[#1D2125]', soft: 'bg-[#5D1F1A] text-[#FD9891]', accent: 'border-t-[#F87168]' },
}

/** Couleur de ligne d'un poste (le gardien a la sienne). */
export function lineColorOf(position: Position): LineColorKey {
  return position === 'GK' ? 'goalkeeper' : lineOf(position)
}

/** Bordure gauche d'une carte selon la note du titulaire. */
export function scoreBorder(score: number): string {
  if (score >= 88) return 'border-l-[#6CC3E0]'
  if (score >= 75) return 'border-l-[#4BCE97]'
  if (score >= 60) return 'border-l-[#94C748]'
  if (score >= 45) return 'border-l-[#F5CD47]'
  return 'border-l-[#F87168]'
}

/** Couleur de remplissage d'une barre de note sur 100 (style Data / Analytics). */
export function scoreBarColor(score: number): string {
  if (score >= 88) return 'bg-[#6CC3E0]'
  if (score >= 75) return 'bg-[#4BCE97]'
  if (score >= 60) return 'bg-[#94C748]'
  if (score >= 45) return 'bg-[#F5CD47]'
  return 'bg-[#F87168]'
}

/** Classe de couleur d'un niveau d'attribut (les seuils se règlent dans Settings). */
export const ATTR_TIER_COLORS: Record<AttrTier, string> = {
  excellent: 'text-[#4BCE97]',
  good: 'text-[#94C748]',
  average: 'text-[#F5CD47]',
  poor: 'text-[#F87168]',
}

/** Couleur de barre d'un niveau d'attribut (1-20). */
const ATTR_BAR_COLORS: Record<AttrTier, string> = {
  excellent: 'bg-[#4BCE97]',
  good: 'bg-[#94C748]',
  average: 'bg-[#F5CD47]',
  poor: 'bg-[#F87168]/85',
}

export function attrColor(v: number | undefined): string {
  if (v === undefined) return 'text-[#738496]'
  return ATTR_TIER_COLORS[attrTier(v, getAttrThresholds())]
}

export function attrBarColor(v: number | undefined): string {
  if (v === undefined) return 'bg-[#38414A]'
  return ATTR_BAR_COLORS[attrTier(v, getAttrThresholds())]
}

/** Couleur d'un niveau de familiarité au poste (1-20, absent = jamais joué). */
export function familiarityColor(v: number | undefined): string {
  if (!v) return 'text-[#F87168]'
  if (v >= 20) return 'text-[#4BCE97]'
  if (v >= 17) return 'text-[#94C748]'
  if (v >= 14) return 'text-[#F5CD47]'
  return 'text-[#FEA362]'
}

/** Pastille pleine d'un poste sur le mini-terrain de la fiche joueur (absent = poste non joué). */
export function familiaritySolid(v: number | undefined): string {
  if (!v) return 'bg-[#161A1D]/70 text-[#738496] ring-1 ring-[#38414A]/60'
  if (v >= 20) return 'bg-[#4BCE97] text-[#1D2125] ring-2 ring-[#7EE2B8]/60 shadow-md shadow-black/30'
  if (v >= 17) return 'bg-[#94C748] text-[#1D2125] shadow-md shadow-black/30'
  if (v >= 14) return 'bg-[#F5CD47] text-[#1D2125] shadow-md shadow-black/30'
  return 'bg-[#FEA362] text-[#1D2125] shadow-md shadow-black/30'
}

/** Fond d'un poste dans le sélecteur de postes, selon la familiarité. */
export function familiarityFill(v: number | undefined): string {
  if (!v) return 'border-[#38414A] bg-[#161A1D] text-[#738496] hover:border-[#596773]'
  if (v >= 20) return 'border-[#4BCE97]/70 bg-[#164B35] text-[#7EE2B8]'
  if (v >= 17) return 'border-[#94C748]/70 bg-[#223B24] text-[#B3E88F]'
  if (v >= 14) return 'border-[#F5CD47]/70 bg-[#533F04] text-[#F8E6A0]'
  return 'border-[#FEA362]/70 bg-[#492912] text-[#FEC195]'
}

export const STATUS_STYLES: Record<PlayerStatus, string> = {
  key: 'bg-[#164B35] text-[#7EE2B8] ring-[#4BCE97]/35',
  rotation: 'bg-[#1C2B41] text-[#85B8FF] ring-[#579DFF]/35',
  prospect: 'bg-[#352C63] text-[#B8ACF6] ring-[#9F8FEF]/35',
  for_sale: 'bg-[#533F04] text-[#F8E6A0] ring-[#F5CD47]/35',
  unavailable: 'bg-[#5D1F1A] text-[#FD9891] ring-[#F87168]/35',
}

/** Joueur prêté (hors effectif). */
export const LOAN_STYLE = 'bg-[#164555] text-[#9DD9EE] ring-[#6CC3E0]/35'

/** Couverture d'un poste dans la planification de l'effectif. */
export const RISK_STYLES: Record<'ok' | 'thin' | 'gap', string> = {
  ok: 'bg-[#164B35] text-[#7EE2B8] ring-[#4BCE97]/35',
  thin: 'bg-[#533F04] text-[#F8E6A0] ring-[#F5CD47]/35',
  gap: 'bg-[#5D1F1A] text-[#FD9891] ring-[#F87168]/40',
}

/** Bouton de poids d'attribut dans l'écran Rôles (×5 / ×3 / ×1 / ×0). */
export function weightStyle(weight: number): string {
  // teintes franches pour repérer d'un coup d'œil : essentiel (ambre) > clé (vert) > préféré (bleu) > non compté (effacé)
  if (!weight) return 'border-transparent text-[#738496] hover:border-[#38414A] hover:text-[#9FADBC]'
  if (weight >= 5) return 'border-[#F5CD47]/80 bg-[#533F04] font-semibold text-[#F8E6A0] shadow-[inset_3px_0_0_#F5CD47]'
  if (weight >= 3) return 'border-[#4BCE97]/70 bg-[#164B35] font-medium text-[#7EE2B8] shadow-[inset_3px_0_0_#4BCE97]'
  return 'border-[#579DFF]/40 bg-[#1C2B41] text-[#85B8FF]'
}
