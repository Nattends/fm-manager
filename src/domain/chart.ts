// Outils des petits graphiques des fiches joueur : échelles, graduations, point le plus proche, histogramme.

const DAY_MS = 86_400_000

/** Numéro de jour (depuis 1970) d'une date AAAA-MM-JJ, NaN si elle est illisible. */
export function dayIndex(date: string): number {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(date)
  if (!m) return NaN
  return Math.round(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) / DAY_MS)
}

/** Pas « rond » (1, 2, 2,5 ou 5 × 10^n) pour découper `range` en environ `count` intervalles. */
export function niceStep(range: number, count: number): number {
  if (!(range > 0) || count < 1) return 1
  const raw = range / count
  const pow = 10 ** Math.floor(Math.log10(raw))
  const f = raw / pow
  return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * pow
}

/** Bornes arrondies au pas et graduations régulières couvrant [lo, hi]. */
export function niceTicks(lo: number, hi: number, count = 4): { lo: number; hi: number; ticks: number[] } {
  if (!Number.isFinite(lo) || !Number.isFinite(hi)) return { lo: 0, hi: 1, ticks: [0, 1] }
  if (hi === lo) {
    const pad = lo === 0 ? 1 : Math.abs(lo) * 0.1
    lo -= pad
    hi += pad
  }
  const step = niceStep(hi - lo, count)
  const start = Math.floor(lo / step) * step
  const end = Math.ceil(hi / step) * step
  const ticks: number[] = []
  // arrondi pour éviter 0.30000000000000004
  for (let v = start; v <= end + step / 2; v += step) ticks.push(Math.round(v * 1e6) / 1e6)
  return { lo: start, hi: end, ticks }
}

/** Indice de la valeur de `xs` (triée croissante) la plus proche de `x` ; -1 si `xs` est vide. */
export function nearestIndex(xs: readonly number[], x: number): number {
  if (!xs.length) return -1
  let lo = 0
  let hi = xs.length - 1
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1
    if (xs[mid] <= x) lo = mid
    else hi = mid
  }
  return Math.abs(xs[hi] - x) < Math.abs(xs[lo] - x) ? hi : lo
}

/** Quantile `q` (0..1) d'une liste triée, par interpolation linéaire. */
export function quantile(sorted: ArrayLike<number>, q: number): number {
  const n = sorted.length
  if (!n) return NaN
  const pos = Math.min(1, Math.max(0, q)) * (n - 1)
  const i = Math.floor(pos)
  const frac = pos - i
  return i + 1 < n ? sorted[i] + (sorted[i + 1] - sorted[i]) * frac : sorted[i]
}

export interface Histogram {
  /** Bornes de l'axe (quantiles `trim` et 1 − `trim` : les valeurs extrêmes vont dans les classes du bord). */
  lo: number
  hi: number
  /** Largeur d'une classe. */
  width: number
  counts: number[]
}

/** Répartition d'une liste triée en `bins` classes de même largeur. */
export function histogram(sorted: ArrayLike<number>, bins: number, trim = 0.02): Histogram {
  const counts = new Array<number>(Math.max(1, bins)).fill(0)
  if (!sorted.length) return { lo: 0, hi: 1, width: 1 / counts.length, counts }
  let lo = quantile(sorted, trim)
  let hi = quantile(sorted, 1 - trim)
  if (hi <= lo) {
    lo = sorted[0]
    hi = sorted[sorted.length - 1]
  }
  if (hi <= lo) hi = lo + 1
  const width = (hi - lo) / counts.length
  for (let i = 0; i < sorted.length; i++) counts[binOf(sorted[i], lo, width, counts.length)]++
  return { lo, hi, width, counts }
}

/** Classe d'une valeur dans un histogramme (bornée aux classes du bord). */
export function binOf(v: number, lo: number, width: number, bins: number): number {
  return Math.min(bins - 1, Math.max(0, Math.floor((v - lo) / width)))
}
