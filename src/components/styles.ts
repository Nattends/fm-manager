import { attrTier, type AttrTier } from '@/domain/attrThresholds'
import { lineOf } from '@/domain/lineup'
import { getAttrThresholds } from '@/lib/attrThresholds'
import type { Position } from '@/domain/positions'
import type { PlayerStatus } from '@/domain/types'

/** Couleurs partagées de l'appli (palette Atlassian Dark) : notes, attributs, familiarité, statuts, poids des rôles. */

/** Couleur d'une note sur 100 : élite (88+), très bon (75+), correct (60+), moyen (45+), faible. */
export function scoreColor(score: number): string {
  if (score >= 88) return 'bg-teal-soft text-teal-text ring-teal/40'
  if (score >= 75) return 'bg-success-soft text-success-text ring-success/40'
  if (score >= 60) return 'bg-lime-soft text-lime-text ring-lime-line/35'
  if (score >= 45) return 'bg-warning-soft text-warning-text ring-warning/40'
  return 'bg-danger-soft text-danger-text ring-destructive/40'
}

/** Couleur d'une note moyenne en match (échelle FM, 1-10) : excellente (7,5+), bonne (7+), correcte (6,7+), moyenne (6,4+), faible. */
export function matchRatingColor(v: number): string {
  if (v >= 7.5) return 'bg-teal-soft text-teal-text ring-teal/40'
  if (v >= 7) return 'bg-success-soft text-success-text ring-success/40'
  if (v >= 6.7) return 'bg-lime-soft text-lime-text ring-lime-line/35'
  if (v >= 6.4) return 'bg-warning-soft text-warning-text ring-warning/40'
  return 'bg-danger-soft text-danger-text ring-destructive/40'
}

/** Couleur d'une capacité FM (CA / PA, 1-200) : classe mondiale (170+), très bon (150+), bon (130+), correct (110+), faible. */
export function abilityColor(v: number): string {
  if (v >= 170) return 'bg-teal-soft text-teal-text ring-teal/40'
  if (v >= 150) return 'bg-success-soft text-success-text ring-success/40'
  if (v >= 130) return 'bg-lime-soft text-lime-text ring-lime-line/35'
  if (v >= 110) return 'bg-warning-soft text-warning-text ring-warning/40'
  return 'bg-danger-soft text-danger-text ring-destructive/40'
}

/** Seule la couleur du texte d'une note (pour les chiffres sans fond). */
export function scoreText(score: number): string {
  return scoreColor(score).split(' ').find((c) => c.startsWith('text-')) ?? ''
}

function percentileTone(p: number): { bg: string; fill: string } {
  if (p >= 80) return { bg: 'bg-teal', fill: '#6CC3E0' }
  if (p >= 60) return { bg: 'bg-success', fill: '#4BCE97' }
  if (p >= 40) return { bg: 'bg-lime', fill: '#94C748' }
  if (p >= 20) return { bg: 'bg-warning', fill: '#F5CD47' }
  return { bg: 'bg-destructive', fill: '#F87168' }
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
  if (score >= 88) return 'bg-teal text-background ring-teal-text/60'
  if (score >= 75) return 'bg-success text-background ring-success-text/60'
  if (score >= 60) return 'bg-lime text-background ring-lime-bright/60'
  if (score >= 45) return 'bg-warning text-background ring-warning-text/60'
  return 'bg-destructive text-background ring-danger-text/60'
}

/** Couleurs d'une ligne du terrain (comme dans FM) : gardien, défense, milieu, attaque. */
export type LineColorKey = 'goalkeeper' | 'defence' | 'midfield' | 'attack'

export const LINE_COLORS: Record<LineColorKey, { bar: string; chip: string; soft: string; accent: string }> = {
  goalkeeper: { bar: 'bg-warning text-background', chip: 'bg-warning text-background', soft: 'bg-warning-soft text-warning-text', accent: 'border-t-warning' },
  defence: { bar: 'bg-primary text-background', chip: 'bg-primary text-background', soft: 'bg-info-soft text-info-text', accent: 'border-t-primary' },
  midfield: { bar: 'bg-success text-background', chip: 'bg-success text-background', soft: 'bg-success-soft text-success-text', accent: 'border-t-success' },
  attack: { bar: 'bg-destructive text-background', chip: 'bg-destructive text-background', soft: 'bg-danger-soft text-danger-text', accent: 'border-t-destructive' },
}

/** Couleur de ligne d'un poste (le gardien a la sienne). */
export function lineColorOf(position: Position): LineColorKey {
  return position === 'GK' ? 'goalkeeper' : lineOf(position)
}

/** Couleur de remplissage d'une barre de note sur 100 (style Data / Analytics). */
export function scoreBarColor(score: number): string {
  if (score >= 88) return 'bg-teal'
  if (score >= 75) return 'bg-success'
  if (score >= 60) return 'bg-lime'
  if (score >= 45) return 'bg-warning'
  return 'bg-destructive'
}

/** Classe de couleur d'un niveau d'attribut (les seuils se règlent dans Settings). */
export const ATTR_TIER_COLORS: Record<AttrTier, string> = {
  excellent: 'text-success',
  good: 'text-lime',
  average: 'text-warning',
  poor: 'text-destructive',
}

/** Couleur de barre d'un niveau d'attribut (1-20). */
const ATTR_BAR_COLORS: Record<AttrTier, string> = {
  excellent: 'bg-success',
  good: 'bg-lime',
  average: 'bg-warning',
  poor: 'bg-destructive/85',
}

export function attrColor(v: number | undefined): string {
  if (v === undefined) return 'text-subtlest'
  return ATTR_TIER_COLORS[attrTier(v, getAttrThresholds())]
}

export function attrBarColor(v: number | undefined): string {
  if (v === undefined) return 'bg-border-strong'
  return ATTR_BAR_COLORS[attrTier(v, getAttrThresholds())]
}

/** Couleur d'un niveau de familiarité au poste (1-20, absent = jamais joué). */
export function familiarityColor(v: number | undefined): string {
  if (!v) return 'text-destructive'
  if (v >= 20) return 'text-success'
  if (v >= 17) return 'text-lime'
  if (v >= 14) return 'text-warning'
  return 'text-orange'
}

/** Pastille pleine d'un poste sur le mini-terrain de la fiche joueur (absent = poste non joué). */
export function familiaritySolid(v: number | undefined): string {
  if (!v) return 'bg-surface-sunken/70 text-subtlest ring-1 ring-border-strong/60'
  if (v >= 20) return 'bg-success text-background ring-2 ring-success-text/60 shadow-md shadow-black/30'
  if (v >= 17) return 'bg-lime text-background shadow-md shadow-black/30'
  if (v >= 14) return 'bg-warning text-background shadow-md shadow-black/30'
  return 'bg-orange text-background shadow-md shadow-black/30'
}

/** Fond d'un poste dans le sélecteur de postes, selon la familiarité. */
export function familiarityFill(v: number | undefined): string {
  if (!v) return 'border-border-strong bg-surface-sunken text-subtlest hover:border-border-hover'
  if (v >= 20) return 'border-success/70 bg-success-soft text-success-text'
  if (v >= 17) return 'border-lime/70 bg-lime-soft text-lime-text'
  if (v >= 14) return 'border-warning/70 bg-warning-soft text-warning-text'
  return 'border-orange/70 bg-orange-soft text-orange-text'
}

export const STATUS_STYLES: Record<PlayerStatus, string> = {
  key: 'bg-success-soft text-success-text ring-success/35',
  rotation: 'bg-info-soft text-info-text ring-primary/35',
  prospect: 'bg-purple-soft text-purple-text ring-purple/35',
  for_sale: 'bg-warning-soft text-warning-text ring-warning/35',
  unavailable: 'bg-danger-soft text-danger-text ring-destructive/35',
}

/** Joueur prêté (hors effectif). */
export const LOAN_STYLE = 'bg-teal-soft text-teal-text ring-teal/35'

/** Couverture d'un poste dans la planification de l'effectif. */
export const RISK_STYLES: Record<'ok' | 'thin' | 'gap', string> = {
  ok: 'bg-success-soft text-success-text ring-success/35',
  thin: 'bg-warning-soft text-warning-text ring-warning/35',
  gap: 'bg-danger-soft text-danger-text ring-destructive/40',
}

/** Bouton de poids d'attribut dans l'écran Rôles (×5 / ×3 / ×1 / ×0). */
export function weightStyle(weight: number): string {
  // teintes franches pour repérer d'un coup d'œil : essentiel (ambre) > clé (vert) > préféré (bleu) > non compté (effacé)
  if (!weight) return 'border-transparent text-subtlest hover:border-border-strong hover:text-muted-foreground'
  if (weight >= 5) return 'border-warning/80 bg-warning-soft font-semibold text-warning-text shadow-[inset_3px_0_0_var(--color-warning)]'
  if (weight >= 3) return 'border-success/70 bg-success-soft font-medium text-success-text shadow-[inset_3px_0_0_var(--color-success)]'
  return 'border-primary/40 bg-info-soft text-info-text'
}
