/**
 * Base de scouting synthétique et déterministe pour les tests de parité TS / Rust : joueurs, clubs et championnats
 * inventés, encodés au format `FMSA` (voir `scouting_snapshot` dans src-tauri/src/fm_save.rs). Seules des opérations
 * exactes (entiers, `Math.imul`) sont utilisées : les octets sont les mêmes sur toutes les machines.
 */

export const PLAYERS = 2000
export const GAME_DATE = { day: 200, year: 2027 }
/** Index du club de l'effectif. */
export const OWN_CLUB = 0

const NONE = 0xffffffff

/** Générateur mulberry32. */
function random(seed: number) {
  let a = seed >>> 0
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = Math.imul(a ^ (a >>> 15), a | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return (t ^ (t >>> 14)) >>> 0
  }
  /** Entier de `min` à `max` inclus. */
  const int = (min: number, max: number) => min + (next() % (max - min + 1))
  const chance = (percent: number) => next() % 100 < percent
  const pick = <T>(list: readonly T[]): T => list[next() % list.length]
  return { int, chance, pick }
}

class Writer {
  private bytes: number[] = []
  private utf8 = new TextEncoder()
  raw(list: ArrayLike<number>) { for (let i = 0; i < list.length; i++) this.bytes.push(list[i]) }
  u8(v: number) { this.bytes.push(v & 0xff) }
  u16(v: number) { this.u8(v); this.u8(v >>> 8) }
  u32(v: number) { this.u16(v); this.u16(v >>> 16) }
  u64(v: number) { this.u32(v % 0x100000000); this.u32(Math.floor(v / 0x100000000)) }
  text16(s: string) { const b = this.utf8.encode(s); this.u16(b.length); this.raw(b) }
  text8(s: string) { const b = this.utf8.encode(s); this.u8(b.length); this.raw(b) }
  done(): Uint8Array { return Uint8Array.from(this.bytes) }
}

/** Nations (identifiants de la sauvegarde) : Angleterre, France et autres ; 9999 = inconnue. */
const NATIONS = [139, 143, 127, 131, 135, 137, 138, 9999]

/** [nation, règle, nom complet, nom court] ; deux règles identiques sans nom : groupes numérotés. */
const LEAGUES: [number, string, string, string][] = [
  [139, 'eng_prem', 'Ligue Inventée Première', 'Première'],
  [139, 'eng_second', '', ''],
  [143, 'fra_first', 'Championnat Fictif', 'Fictif'],
  [143, 'fra_second', '', ''],
  [127, 'alb_first', 'Élite Imaginaire', 'Élite'],
  [131, 'bel_first', '', ''],
  [135, 'cro_group', '', ''],
  [135, 'cro_group', '', ''],
  [137, 'cze_first', 'Zázrak Liga', 'Zázrak'],
  // championnat à deux clubs seulement : niveau inconnu
  [138, 'den_first', '', ''],
]
/** Championnats sans suivi détaillé (ni passes ni tirs). */
const UNTRACKED = new Set([6, 7])

const CLUB_WORDS = ['Valdor', 'Brémont', 'Saint-Ébène', 'Orlac', 'Kvarn', 'Zelmira', 'Étoile Fictive', 'Port-Ydris', 'Mörten', 'Aubéval', 'Ardesia', 'Nuvola']
const CLUB_PREFIXES = ['FC', 'AS', 'Racing', 'Sporting', 'Union', 'Atlético']

const FIRST = ['Aldo', 'Bérin', 'Cédric', 'Dražen', 'Élio', 'Fabrício', 'Gøran', 'Iñaki', 'José', 'Jose', 'Łukasz', 'Márton', 'Noé', 'Oïan', 'Renzo', 'Ángel', 'Zé']
const LAST = ['Marrec', 'Müller', 'Vasquez', 'Vásquez', 'Łowicz', 'Öztan', 'Ibarrè', 'Delcourt', 'Sandé', 'Novak', 'Novák', "O'Varen", 'de Brémont', 'Kowalik', 'Ferrão']
const SUFFIX = ['', 'i', 'ez', 'sson', 'ić', 'ard', 'elli', 'o']

/** Poste principal (index de `SAVE_POSITIONS`), répété selon sa fréquence. */
const PRIMARY = [0, 0, 0, 0, 0, 3, 3, 3, 3, 3, 3, 3, 3, 2, 2, 2, 4, 4, 4, 13, 14, 14, 13, 5, 5, 5, 5, 5, 5, 6, 7, 7, 7, 7, 7, 8, 9, 9, 10, 10, 10, 11, 11, 12, 12, 12, 12, 12]
const OUTFIELD = [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14]

interface Club {
  nation: number
  league: number
  name: string
  strength: number
}

function clubs(r: ReturnType<typeof random>): Club[] {
  const list: Club[] = []
  // 8 championnats de 12 clubs environ, 2 clubs dans le dernier, puis des clubs sans championnat
  for (let i = 0; i < 120; i++) {
    const league = i < 108 ? i % 9 : i < 110 ? 9 : 0xffff
    const nation = league === 0xffff ? r.pick(NATIONS) : LEAGUES[league][0]
    const base = [72, 58, 68, 54, 46, 50, 40, 38, 44, 42][league] ?? 36
    list.push({ nation, league, name: `${r.pick(CLUB_PREFIXES)} ${r.pick(CLUB_WORDS)}`, strength: base + r.int(-6, 6) })
  }
  list[OWN_CLUB] = { nation: 139, league: 0, name: 'FC Parité', strength: 68 }
  return list
}

const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v))

export function syntheticScouting(seed = 20270719): Uint8Array {
  const r = random(seed)
  const w = new Writer()
  w.raw([...'FMSA'].map((c) => c.charCodeAt(0)))
  w.u64(1_800_000_000_000)
  w.text16('parité synthétique.fm')
  w.u16(GAME_DATE.day)
  w.u16(GAME_DATE.year)
  w.u16(LEAGUES.length)
  for (const [nation, rule, full, short] of LEAGUES) {
    w.u16(nation)
    w.text16(rule)
    w.text16(full)
    w.text16(short)
  }
  const list = clubs(r)
  w.u32(list.length)
  for (const c of list) {
    w.u16(c.nation)
    w.u16(c.league)
    w.text16(c.name)
  }
  w.u32(PLAYERS)
  for (let i = 0; i < PLAYERS; i++) writePlayer(w, r, list, i)
  return w.done()
}

function writePlayer(w: Writer, r: ReturnType<typeof random>, list: Club[], i: number) {
  // les 28 premiers forment l'effectif ; environ un joueur sur dix est sans club
  const club = i < 28 ? OWN_CLUB : r.chance(10) ? NONE : r.int(1, list.length - 1)
  const c = club === NONE ? null : list[club]
  const q = clamp((c?.strength ?? 40) + r.int(-14, 14) + (r.chance(3) ? 18 : 0), 8, 97)

  const primary = r.pick(PRIMARY)
  const positions = new Array<number>(15).fill(1)
  if (!r.chance(1)) {
    positions[primary] = r.int(17, 20)
    if (primary !== 0) for (let n = r.int(0, 3); n > 0; n--) {
      const at = r.pick(OUTFIELD)
      if (at !== primary) positions[at] = r.int(2, 18)
    }
  }
  w.raw(positions)
  const values = Array.from({ length: 54 }, () => clamp(q + r.int(-22, 22), 1, 100))
  // pieds (24 gauche, 25 droit)
  values[24] = r.chance(12) ? r.int(80, 100) : r.int(10, 79)
  values[25] = r.chance(12) ? r.int(10, 79) : r.int(75, 100)
  w.raw(values)

  // naissance : quelques 29 février et fins d'année bissextile
  const leap = r.chance(3)
  w.u16(leap ? r.pick([60, 366]) : r.int(1, 365))
  w.u16(leap ? 2004 : r.int(1989, 2011))
  w.u16(r.pick(NATIONS))
  w.u32(club)
  w.u32(club !== NONE && i >= 28 && r.chance(6) ? r.int(0, list.length - 1) : NONE)

  const end = r.pick([null, null, [100, 2027], [200, 2027], [300, 2027], [181, 2028], [181, 2029], [181, 2030], [181, 2031]] as const)
  w.u16(end ? end[0] : 0)
  w.u16(end ? end[1] : 0)
  w.u32(r.chance(18) ? 0 : Math.floor((q * q * q) / 4000 + 1) * 250)
  const value = r.chance(9) ? NONE : r.chance(9) ? 0 : r.chance(1) ? 300 : Math.floor((q * q * q * q * (60 + r.int(0, 60))) / 20_000_000 + 1) * 25_000
  w.u32(value)

  const minutes = r.chance(20) ? 0 : r.chance(6) ? r.pick([1, 449, 450, 900, 90]) : r.int(1, 3400)
  const rated = minutes ? Math.ceil(minutes / 85) : 0
  const tracked = !!c && !UNTRACKED.has(c.league)
  const keeper = primary === 0
  w.u16(rated ? rated * clamp(60 + Math.floor(q / 6) + r.int(-7, 7), 40, 95) : 0)
  w.u8(rated)

  /** Nombre de la saison : `rate` pour 90 minutes à la qualité 50, avec du bruit. */
  const count = (rate: number) => Math.floor((rate * minutes * (30 + q + r.int(-25, 25))) / (90 * 80))
  const attack = primary >= 9 && primary <= 12 ? 4 : primary >= 5 && primary <= 8 ? 2 : 1
  w.u16(minutes)
  w.u8(Math.floor(minutes / 90))
  w.u8(minutes ? r.int(0, 8) : 0)
  w.u8(keeper ? 0 : clamp(count(attack * 0.12), 0, 255))
  w.u8(keeper ? 0 : clamp(count(0.18), 0, 255))
  w.u8(minutes ? r.int(0, 4) : 0)
  // quelques joueurs pile au seuil des pourcentages (ou juste en dessous)
  const atThreshold = tracked && minutes > 0 && r.chance(10)
  const limit = (n: number, min: number) => (atThreshold ? min - r.int(0, 1) : n)
  const passes = tracked ? limit(count(r.int(25, 60)), 20) : 0
  const tackles = tracked && !keeper ? limit(count(3), 10) : 0
  const shots = tracked && !keeper ? limit(count(attack * 0.7), 10) : 0
  w.u16(passes)
  w.u16(Math.floor((passes * r.int(55, 95)) / 100))
  w.u16(tackles)
  w.u16(Math.floor((tackles * r.int(40, 90)) / 100))
  w.u16(tracked && !keeper ? count(attack) : 0)
  w.u16(shots)
  w.u16(Math.floor((shots * r.int(20, 60)) / 100))
  w.u16(tracked && !keeper ? count(attack * 12) : 0)
  w.u16(tracked ? count(14) : 0)
  // stats étendues : fautes, subies, duels aériens, gagnés, hors-jeu, centres, réussis
  const aerials = tracked ? limit(count(3), 10) : 0
  const crosses = tracked && !keeper ? limit(count(2), 10) : 0
  w.u16(tracked ? count(1.4) : 0)
  w.u16(tracked ? count(1.3) : 0)
  w.u16(aerials)
  w.u16(Math.floor((aerials * r.int(25, 80)) / 100))
  w.u16(tracked && !keeper ? count(0.5) : 0)
  w.u16(crosses)
  w.u16(Math.floor((crosses * r.int(10, 45)) / 100))
  w.u8(keeper && tracked ? clamp(atThreshold ? r.int(6, 7) : count(3), 0, 255) : 0)
  w.u8(keeper && tracked ? clamp(atThreshold ? 3 : Math.floor((minutes * r.int(6, 22)) / 900), 0, 255) : 0)
  // FMSA : passes clés, pressings réussis, xG hors penalties
  w.u16(tracked && !keeper ? count(1) : 0)
  w.u16(tracked && !keeper ? count(5) : 0)
  w.u16(tracked && !keeper ? count(attack * 10) : 0)

  const ca = r.chance(5) ? 0 : clamp(Math.floor(q * 1.8) + r.int(-8, 8), 1, 200)
  w.u8(ca)
  w.u8(r.chance(5) ? 0 : clamp(ca + r.int(0, 40), 1, 200))

  // beaucoup d'homonymes et de noms qui ne diffèrent que par les accents ou la casse
  const name = `${r.pick(FIRST)} ${r.pick(LAST)}${r.chance(55) ? r.pick(SUFFIX) : ''}`
  w.text8(r.chance(1) ? name.toLowerCase() : name)
}
