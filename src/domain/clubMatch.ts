import { normalizeText } from './photoMatch'

/** Club trouvé dans la recherche Transfermarkt. */
export interface ClubCandidate {
  name: string
  logoUrl: string | null
}

/** Une recherche sur Transfermarkt : texte envoyé et nom que le club trouvé doit contenir. */
export interface ClubQuery {
  query: string
  match: string
}

/** Équipes réserves et de jeunes : écartées sauf si le nom saisi les demande. */
const RESERVE = /\b(b|c|ii|iii|u\d{2}|sub ?\d{2}|youth|reserves?|academy|women|femenino|feminines?|futures)\b/

/**
 * Clubs dont le nom FM est trop éloigné de celui de Transfermarkt pour que la recherche le trouve
 * (clé normalisée → nom cherché sur Transfermarkt).
 */
const CLUB_ALIASES: Record<string, string> = {
  '1 fc saarbrucken': '1.FC Saarbrücken',
  '9 de julio rafaela': '9 de Julio de Rafaela',
  'al mokawloon': 'El Mokawloon SC',
  'alianza valledupar f c': 'Alianza FC',
  'alte brown': 'Almirante Brown',
  'altos pi': 'AA Altos',
  'anagennisi karditsas': 'Anagennisi Karditsa',
  'anderlecht b': 'RSCA Futures',
  'assiut petroleum': 'Petrol Asyut',
  'at san luis': 'Atlético San Luis',
  'atletico de cali f c': 'Atlético FC',
  'boavista rj': 'Boavista SC',
  'c osaka': 'Cerezo Osaka',
  'central cordoba sde': 'Central Córdoba',
  'central pe': 'Central Sport Club',
  'confianca se': 'AD Confiança',
  'costa rica ms': 'Costa Rica EC',
  'cs a tunari': 'CS Tunari',
  'd antofagasta': 'Deportes Antofagasta',
  'd copiapo': 'Deportes Copiapó',
  'defensores vr': 'Villa Ramallo',
  'desp chaves': 'GD Chaves',
  'dinamo moscow': 'Dynamo Moscow',
  'estudiantes lp': 'Estudiantes de La Plata',
  'fac wien': 'Floridsdorfer AC',
  'fc kobenhavn': 'FC Copenhagen',
  'ferroviario ce': 'Ferroviário AC',
  'fortaleza f c': 'Fortaleza CEIF',
  'g osaka': 'Gamba Osaka',
  'gimnasia lp': 'Gimnasia y Esgrima La Plata',
  'hapoel be er sheva': 'Hapoel Beer Sheva',
  'independiente vdc': 'Independiente del Valle',
  'internacional palmira': 'Internacional de Palmira',
  'kawasaki f': 'Kawasaki Frontale',
  'kghm zaglebie': 'Zaglebie Lubin',
  'levadeiakos': 'Levadiakos',
  'lincoln gib': 'Lincoln Red Imps',
  'lusitania lourosa': 'Lusitânia FC Lourosa',
  'maccabi petach tikva': 'Maccabi Petah Tikva',
  'maguary pe': 'AA Maguary',
  'mc torque': 'Montevideo City Torque',
  'mitre sde': 'Mitre',
  'nacional da madeira': 'CD Nacional',
  'ny red bulls': 'Red Bull New York',
  'ohl u23': 'Oud-Heverlee Leuven U23',
  'oleksandriia': 'Oleksandriya',
  'once caldas daf': 'Once Caldas',
  'patriotas boyaca': 'Patriotas',
  'portuguesa rj': 'AA Portuguesa',
  'potiguar de mossoro': 'Potiguar',
  'res acrenoise lessines': 'Acrenoise',
  'san martin sj': 'San Martín de San Juan',
  'san martin tucuman': 'San Martín de Tucumán',
  'sebat genclikspor': 'Sebat Gençlik',
  'sm de arica': 'San Marcos de Arica',
  'sp braga': 'SC Braga',
  'sp braga b': 'SC Braga B',
  'sp farense': 'SC Farense',
  'sporting kc': 'Sporting Kansas City',
  'st pat s athletic': "St. Patrick's Athletic",
  'stade lausanne ouchy': 'Stade-Lausanne-Ouchy',
  'tokyo v': 'Tokyo Verdy',
  'u de concepcion': 'Universidad de Concepción',
  'u espanola': 'Unión Española',
  'union rochefort fc': 'Union Rochefortoise',
  'union sf': 'Unión Santa Fe',
  'van bsb': 'Van Spor FK',
  'vikingur r': 'Víkingur Reykjavík',
  'vps': 'Vaasan Palloseura',
  'yokohama f m': 'Yokohama F. Marinos',
  'ypiranga rs': 'Ypiranga FC',
}

/** Abréviations des noms FM (mot normalisé → mot complet). */
const ABBREVIATIONS: Record<string, string> = {
  utd: 'united',
  univ: 'universidad',
  atl: 'atletico',
  sp: 'sporting',
  vit: 'vitoria',
  desp: 'desportivo',
  dep: 'deportes',
  stgo: 'santiago',
}

/** Formes juridiques et sigles que FM et Transfermarkt n'écrivent pas toujours. */
const LEGAL_WORDS = new Set(['fc', 'fk', 'sc', 'cf', 'sad', 'ac', 'as', 'us', 'cd', 'ca', 'sk', 'if', 'bk', 'afc', 'ssc', 'iy'])

/** États brésiliens : FM les accole au nom (« Botafogo SP »), la recherche Transfermarkt ne les trouve pas. */
const BRAZIL_STATES = new Set([
  'ac', 'al', 'ap', 'am', 'ba', 'ce', 'df', 'es', 'go', 'ma', 'mt', 'ms', 'mg', 'pa', 'pb', 'pr', 'pe', 'pi',
  'rj', 'rn', 'rs', 'ro', 'rr', 'sp', 'se', 'to',
])

/** Clé du cache des logos : nom du club sans accents ni casse. */
export function clubLogoKey(name: string): string {
  return normalizeText(name)
}

/** Mots du nom normalisé, les initiales successives réunies (« F.K. » → « fk », « Yokohama F·M » → « fm »). */
function clubWords(name: string): string[] {
  const words: string[] = []
  let initials = ''
  for (const w of normalizeText(name).split(' ').filter(Boolean)) {
    if (/^[a-z]$/.test(w)) initials += w
    else {
      if (initials) words.push(initials)
      initials = ''
      words.push(w)
    }
  }
  if (initials) words.push(initials)
  return words
}

/** « al shabab » → « al-shabab », l'orthographe de Transfermarkt pour les clubs arabes. */
function hyphenateAl(query: string): string {
  return query.replace(/(^| )al (?=\S)/g, '$1al-')
}

/**
 * Recherches à faire sur Transfermarkt, de la plus fidèle à la plus libre : correspondance connue, nom tel
 * quel, sans apostrophes, sans ponctuation, abréviations développées, sans forme juridique ni année de
 * fondation, « St. » et « Al-… » à la manière du site, enfin sans l'État brésilien (qui doit alors figurer
 * dans le nom du club trouvé).
 */
export function clubQueries(name: string): ClubQuery[] {
  const trimmed = name.trim()
  if (!trimmed) return []
  const queries: ClubQuery[] = []
  const add = (query: string, match = query) => {
    const q = query.trim()
    if (q && !queries.some((x) => x.query.toLowerCase() === q.toLowerCase())) queries.push({ query: q, match })
  }
  const alias = CLUB_ALIASES[clubLogoKey(trimmed)]
  if (alias) add(alias)
  add(trimmed)
  if (/['’`´]/.test(trimmed)) add(normalizeText(trimmed.replace(/['’`´]/g, '')))
  const words = clubWords(trimmed)
  const plain = words.join(' ')
  add(plain)
  const expanded = words.map((w) => ABBREVIATIONS[w] ?? w)
  add(expanded.join(' '))
  const core = expanded.filter((w) => !LEGAL_WORDS.has(w) && !/^(18|19|20)\d\d$/.test(w))
  const base = core.length ? core : expanded
  add(base.join(' '))
  if (base.includes('st')) add(base.map((w) => (w === 'st' ? 'st.' : w)).join(' '))
  if (base.includes('al')) add(hyphenateAl(base.join(' ')))
  const last = words[words.length - 1]
  if (words.length > 1 && BRAZIL_STATES.has(last)) add(words.slice(0, -1).join(' '), plain)
  return queries
}

/**
 * Le nom du candidat contient tous les mots cherchés, ou le nom cherché collé, de début de mot à fin de mot
 * (« Bodø/Glimt » ~ « FK Bodø/Glimt », « Be'er Sheva » ~ « Beer Sheva », mais pas « C. Osaka » ~ « FC Osaka »).
 */
function containsQuery(query: string, candidate: string): boolean {
  const q = clubWords(query)
  const name = clubWords(candidate)
  if (q.every((w) => name.includes(w))) return true
  const compact = q.join('')
  const ends = new Set<number>()
  let pos = 0
  const starts = name.map((w) => {
    const start = pos
    pos += w.length
    ends.add(pos)
    return start
  })
  const joined = name.join('')
  return starts.some((s) => joined.startsWith(compact, s) && ends.has(s + compact.length))
}

/**
 * Club correspondant sûrement au nom cherché parmi les résultats (déjà triés par pertinence) : nom identique,
 * sinon premier club dont le nom contient tous les mots cherchés, en écartant les équipes réserves ou de
 * jeunes qui ne sont pas demandées. Seuls les clubs avec un logo comptent (la recherche renvoie aussi les
 * sélections nationales, avec un drapeau).
 */
export function matchClub(query: string, candidates: ClubCandidate[]): ClubCandidate | null {
  const q = normalizeText(query)
  if (!q) return null
  const withLogo = candidates.filter((c) => c.logoUrl)
  const exact = withLogo.find((c) => normalizeText(c.name) === q)
  if (exact) return exact
  const wantsReserve = RESERVE.test(q)
  return withLogo.find((c) => containsQuery(query, c.name) && (wantsReserve || !RESERVE.test(normalizeText(c.name)))) ?? null
}

/**
 * Comme `matchClub`, avec en dernier recours le premier club avec un logo qui n'est pas une équipe réserve
 * ou de jeunes (la recherche Transfermarkt trouve souvent le bon club sous un nom un peu différent).
 */
export function pickClub(query: string, candidates: ClubCandidate[]): ClubCandidate | null {
  if (!normalizeText(query)) return null
  const withLogo = candidates.filter((c) => c.logoUrl)
  return matchClub(query, withLogo)
    ?? withLogo.find((c) => !RESERVE.test(normalizeText(c.name)))
    ?? withLogo[0]
    ?? null
}
