/** État de tri générique d'une colonne de tableau. */
export interface SortState<K extends string> {
  key: K
  desc: boolean
}

function isMissing(v: number | string | null | undefined): v is null | undefined {
  return v === null || v === undefined || v === '' || (typeof v === 'number' && Number.isNaN(v))
}

/**
 * Compare deux valeurs triables (nombre ou texte).
 * Les valeurs inconnues (`null`, `undefined`, `NaN`, chaîne vide `''`) restent toujours en dernier,
 * quel que soit le sens de tri (`desc`).
 */
export function compareNullable(
  a: number | string | null | undefined,
  b: number | string | null | undefined,
  desc: boolean,
  locale = 'en',
): number {
  const aMissing = isMissing(a)
  const bMissing = isMissing(b)
  if (aMissing && bMissing) return 0
  if (aMissing) return 1
  if (bMissing) return -1
  const cmp = typeof a === 'number' && typeof b === 'number'
    ? a - b
    : String(a).localeCompare(String(b), locale, { sensitivity: 'base' })
  if (cmp === 0) return 0
  return desc ? -cmp : cmp
}

/**
 * Met à jour l'état de tri après un clic sur un en-tête de colonne :
 * inverse le sens si la colonne est déjà active, sinon applique son sens par défaut.
 */
export function toggleSort<K extends string>(
  current: SortState<K>,
  clicked: K,
  defaultDesc: (key: K) => boolean,
): SortState<K> {
  if (current.key === clicked) return { key: clicked, desc: !current.desc }
  return { key: clicked, desc: defaultDesc(clicked) }
}
