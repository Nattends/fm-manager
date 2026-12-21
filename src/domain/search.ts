import { normalizeText } from './photoMatch'

/** Mots normalisés d'une requête (minuscules, sans accents ni ponctuation). */
export function searchWords(query: string): string[] {
  return normalizeText(query).split(' ').filter(Boolean)
}

/** Vrai si chaque mot apparaît dans le texte, déjà passé par `normalizeText` (textes mis en cache). */
export function matchesNormalized(words: readonly string[], text: string): boolean {
  return words.every((w) => text.includes(w))
}

/**
 * Vrai si chaque mot de la recherche apparaît dans l'un des textes, sans tenir compte
 * des accents, de la casse ni de la ponctuation (« mbappe » trouve « Kylian Mbappé »).
 */
export function matchesSearch(query: string, ...texts: readonly string[]): boolean {
  const words = searchWords(query)
  if (words.length === 0) return true
  return matchesNormalized(words, normalizeText(texts.join(' ')))
}

/** Filtre des listes cmdk (`<Command filter={commandFilter}>`) insensible aux accents. */
export function commandFilter(value: string, search: string, keywords?: string[]): number {
  return matchesSearch(search, value, ...(keywords ?? [])) ? 1 : 0
}
