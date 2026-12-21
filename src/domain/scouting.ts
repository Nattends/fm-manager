import type { AttributeKey } from './attributes'
import {
  ageAt, displayValue, FM_NATIONS, footFrom, roundRating, SAVE_POSITIONS, SAVE_VALUES, saveFields, todayGameDate, valueEuros, wageEuros,
  type GameDate,
} from './fmSave'
import { clubLeague, leagueLabel } from './leagues'
import { normalizeText } from './photoMatch'
import type { Position } from './positions'
import { familiarityFactor, getRatingParams, ratingParamsVersion, ratingWeights, rateWith, scoreFromAverage, type RoleRating } from './rating'
import { isSeasonStat, seasonStat, type SeasonStat } from './seasonStats'
import type { Foot, Player, RoleDefinition } from './types'

/**
 * Base de scouting : tous les joueurs d'une sauvegarde FM27, enregistrés par la commande Rust `fm_scout_refresh`
 * dans un format binaire compact (voir `scouting_snapshot` dans src-tauri/src/fm_save.rs).
 */

export interface ScoutClub {
  name: string
  nation: string
  /** Championnat (index dans `leagues`), -1 = inconnu (championnat non chargé, ou base lue avant la v0.27). */
  league: number
}

/** Championnat d'une sauvegarde : nom du fichier de règles du jeu (« eng_prem », « esp_second_b_group »…). */
export interface ScoutLeague {
  rule: string
  nation: string
  /**
   * Nom complet et nom court affichés par le jeu (« Sky Bet Championship », « EFL Championship »), lus dans les matchs
   * à venir (base FMS9) ; absents ou vides si inconnus (championnat pas encore commencé, base plus ancienne).
   */
  fullName?: string
  shortName?: string
  /** Numéro du groupe (1, 2…) quand plusieurs groupes d'une division ont le même nom, 0 sinon. */
  group: number
}

export interface ScoutPlayer {
  index: number
  name: string
  birth: GameDate
  nationality: string
  /** Familiarité brute (1-20) dans l'ordre de `SAVE_POSITIONS`. */
  positions: Uint8Array
  /** Valeurs brutes (1-100) dans l'ordre de `SAVE_VALUES`. */
  values: Uint8Array
  /** Club actuel (index dans `clubs`), -1 = sans club. */
  club: number
  /** Club propriétaire quand le joueur est prêté, sinon -1. */
  owner: number
  contractEnd: GameDate | null
  /** Salaire hebdomadaire en euros, null si inconnu. */
  wage: number | null
  /** Valeur de transfert en euros, null si inconnue (ou base lue avant la v0.15). */
  value: number | null
  /** Note moyenne en match de la saison, null sans match noté (ou base lue avant la v0.16). */
  avgRating: number | null
  /** Matchs notés de la saison. */
  ratedMatches: number
  /** Stats détaillées de la saison (toutes compétitions), null sans minute jouée ou base lue avant la v0.20. */
  stats: SeasonStats | null
  /** Capacité actuelle / potentielle (1-200), null si inconnue (base lue avant la v0.26). */
  ca: number | null
  pa: number | null
}

/** Stats de la saison en cours, toutes compétitions officielles. */
export interface SeasonStats {
  minutes: number
  starts: number
  subs: number
  goals: number
  assists: number
  /** Titres d'homme du match. */
  pom: number
  passes: number
  passesDone: number
  tackles: number
  tacklesWon: number
  dribbles: number
  shots: number
  shotsOnTarget: number
  /** Buts et passes décisives attendus. */
  xg: number
  xa: number
  /** Stats ci-dessous connues (base FMS6 et plus) ; à 0 sinon. */
  extended: boolean
  fouls: number
  fouled: number
  /** Duels aériens disputés et gagnés. */
  aerials: number
  aerialsWon: number
  offsides: number
  crosses: number
  crossesDone: number
  /** Gardiens : arrêts et buts encaissés (0 pour un joueur de champ). */
  saves: number
  conceded: number
  /** Présents seulement dans les bases FMSA et suivantes. */
  keyPasses?: number
  pressuresCompleted?: number
  /** Buts attendus hors penalties, déjà divisés par 100. */
  npXg?: number
}

export interface ScoutDb {
  refreshedAt: Date
  savePath: string
  gameDate: GameDate | null
  leagues: ScoutLeague[]
  clubs: ScoutClub[]
  players: ScoutPlayer[]
}

/**
 * FMS3 ajoute la valeur de transfert après le salaire, FMS4 la note moyenne de la saison (somme des notes×10 u16, matchs u8)
 * après la valeur, FMS5 les stats de la saison après la note (minutes u16, 5 × u8, 9 × u16 : voir SeasonStats),
 * FMS6 les stats étendues après xA (7 × u16 : fautes, subies, duels aériens, gagnés, hors-jeu, centres, réussis ;
 * 2 × u8 : arrêts, buts encaissés), FMS7 le CA et le PA (2 × u8, 0 = inconnu) avant le nom, FMS8 les championnats
 * (table [u16 n] × (nation u16, règle [u16 + texte]) avant les clubs, puis championnat u16 de chaque club, FFFF = inconnu),
 * FMS9 le nom complet et le nom court de chaque championnat après sa règle ([u16 + texte], vides si inconnus),
 * FMSA les key passes, pressures completed et NP-xG×100 après les arrêts et buts encaissés ;
 * FMS2 (bases plus anciennes) n'a rien de tout ça.
 */
// FMSA = version 10 : le magic reste sur quatre octets.
const MAGICS = ['FMS2', 'FMS3', 'FMS4', 'FMS5', 'FMS6', 'FMS7', 'FMS8', 'FMS9', 'FMSA']
const NONE = 0xffffffff

/** Champs présents selon la version du format. */
interface Format {
  withValue: boolean
  withRating: boolean
  withStats: boolean
  extended: boolean
  withAbility: boolean
  withLeagues: boolean
  withLeagueNames: boolean
  withAdvancedStats: boolean
}

function formatOf(magic: string): Format {
  const version = magic === 'FMSA' ? 10 : Number(magic.slice(3))
  return {
    withValue: version >= 3,
    withRating: version >= 4,
    withStats: version >= 5,
    extended: version >= 6,
    withAbility: version >= 7,
    withLeagues: version >= 8,
    withLeagueNames: version >= 9,
    withAdvancedStats: version >= 10,
  }
}

const utf8 = new TextDecoder()

/** Lecture séquentielle (petit-boutiste). */
class Reader {
  p = 0
  readonly bytes: Uint8Array
  private view: DataView
  constructor(bytes: Uint8Array) {
    this.bytes = bytes
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  }
  u8(): number { return this.bytes[this.p++] }
  u16(): number { const v = this.view.getUint16(this.p, true); this.p += 2; return v }
  u32(): number { const v = this.view.getUint32(this.p, true); this.p += 4; return v }
  u64(): bigint { const v = this.view.getBigUint64(this.p, true); this.p += 8; return v }
  take(len: number): Uint8Array { const b = this.bytes.subarray(this.p, this.p + len); this.p += len; return b }
  text(len: number): string { return utf8.decode(this.take(len)) }
  date(): GameDate | null { const day = this.u16(); const year = this.u16(); return year ? { day, year } : null }
}

/** Fiche d'un joueur ; `club` / `owner` restent les index bruts de la base (NONE = aucun). */
function readPlayer(r: Reader, f: Format, index: number): ScoutPlayer {
  const positions = r.take(15)
  const values = r.take(54)
  const birth = r.date() ?? { day: 1, year: 2000 }
  const nationality = FM_NATIONS[r.u16()] ?? ''
  const club = r.u32()
  const owner = r.u32()
  const contractEnd = r.date()
  const wage = wageEuros(r.u32())
  const rawValue = f.withValue ? r.u32() : NONE
  const ratingSum = f.withRating ? r.u16() : 0
  const ratedMatches = f.withRating ? r.u8() : 0
  let stats: SeasonStats | null = null
  if (f.withStats) {
    // taille fixe : 2 + 5 + 9 × 2 (+ 7 × 2 + 2 étendues + 3 FMSA) octets ; sans minute, rien à lire
    const minutes = r.u16()
    const size = 5 + 18 + (f.extended ? 16 : 0) + (f.withAdvancedStats ? 6 : 0)
    if (!minutes) r.p += size
    else {
      const b = r.p
      const u8 = (k: number) => r.bytes[b + k]
      const u16At = (at: number) => r.bytes[at] | (r.bytes[at + 1] << 8)
      const u16 = (k: number) => u16At(b + 5 + 2 * k)
      stats = {
        minutes, starts: u8(0), subs: u8(1), goals: u8(2), assists: u8(3), pom: u8(4),
        passes: u16(0), passesDone: u16(1), tackles: u16(2), tacklesWon: u16(3), dribbles: u16(4), shots: u16(5), shotsOnTarget: u16(6),
        xg: u16(7) / 100, xa: u16(8) / 100, extended: f.extended,
        fouls: f.extended ? u16(9) : 0, fouled: f.extended ? u16(10) : 0, aerials: f.extended ? u16(11) : 0,
        aerialsWon: f.extended ? u16(12) : 0, offsides: f.extended ? u16(13) : 0, crosses: f.extended ? u16(14) : 0,
        crossesDone: f.extended ? u16(15) : 0, saves: f.extended ? u8(37) : 0, conceded: f.extended ? u8(38) : 0,
        ...(f.withAdvancedStats ? { keyPasses: u16At(b + 39), pressuresCompleted: u16At(b + 41), npXg: u16At(b + 43) / 100 } : {}),
      }
      r.p += size
    }
  }
  const ca = f.withAbility ? r.u8() : 0
  const pa = f.withAbility ? r.u8() : 0
  const name = r.text(r.u8())
  return {
    index, name, birth, nationality, positions, values,
    club: club === NONE ? -1 : club, owner: owner === NONE ? -1 : owner, contractEnd, wage,
    value: valueEuros(rawValue === NONE ? null : rawValue),
    avgRating: ratedMatches ? roundRating(ratingSum / ratedMatches / 10) : null,
    ratedMatches, stats, ca: ca || null, pa: pa || null,
  }
}

/** Décode la base enregistrée ; null si elle est vide ou d'un autre format. */
export function decodeScouting(bytes: Uint8Array): ScoutDb | null {
  const magic = bytes.length >= 8 ? String.fromCharCode(...bytes.subarray(0, 4)) : ''
  if (!MAGICS.includes(magic)) return null
  const f = formatOf(magic)
  const r = new Reader(bytes)
  r.p = 4
  const refreshedAt = new Date(Number(r.u64()))
  const savePath = r.text(r.u16())
  const gameDate = r.date()
  const leagues: ScoutLeague[] = []
  if (f.withLeagues) {
    for (let n = r.u16(), i = 0; i < n; i++) {
      const nation = FM_NATIONS[r.u16()] ?? ''
      const rule = r.text(r.u16())
      const league: ScoutLeague = { rule, nation, group: 0 }
      if (f.withLeagueNames) {
        league.fullName = r.text(r.u16())
        league.shortName = r.text(r.u16())
      }
      leagues.push(league)
    }
    // groupes d'une même division sans nom distinct (« Serie C Girone A » en a un) : numérotés dans l'ordre de la sauvegarde
    const key = (l: ScoutLeague) => `${l.rule}\n${l.fullName ?? ''}`
    const count = new Map<string, number>()
    for (const l of leagues) count.set(key(l), (count.get(key(l)) ?? 0) + 1)
    const seen = new Map<string, number>()
    for (const l of leagues) {
      if (count.get(key(l))! < 2) continue
      l.group = (seen.get(key(l)) ?? 0) + 1
      seen.set(key(l), l.group)
    }
  }
  const clubs: ScoutClub[] = []
  for (let n = r.u32(), i = 0; i < n; i++) {
    const nation = FM_NATIONS[r.u16()] ?? ''
    const league = f.withLeagues ? r.u16() : 0xffff
    clubs.push({ name: r.text(r.u16()), nation, league: league < leagues.length ? league : -1 })
  }
  const players: ScoutPlayer[] = []
  for (let n = r.u32(), i = 0; i < n; i++) players.push(readPlayer(r, f, i))
  return { refreshedAt, savePath, gameDate, leagues, clubs, players }
}

/**
 * Fiche d'un joueur telle que la renvoie l'archive des anciennes bases (`scout_archive.rs`), de FMS8 à FMSA.
 * Les index de club n'ont de sens que dans la base d'origine : les noms sont fournis à part.
 */
export function decodeScoutRecord(record: Uint8Array, format: 'FMS8' | 'FMS9' | 'FMSA' = 'FMS8'): ScoutPlayer | null {
  try {
    const r = new Reader(record)
    const p = readPlayer(r, formatOf(format), 0)
    return r.p === record.length ? p : null
  } catch {
    return null
  }
}
const VALUE_INDEX = Object.fromEntries(SAVE_VALUES.map((k, i) => [k, i]).filter(([k]) => k)) as Record<AttributeKey, number>
const POSITION_INDEX = Object.fromEntries(SAVE_POSITIONS.map((k, i) => [k, i]).filter(([k]) => k)) as Record<Position, number>

/** Familiarité (1-20) à un poste, undefined si le joueur n'y a jamais joué. */
export function scoutFamiliarity(p: ScoutPlayer, position: Position): number | undefined {
  const v = p.positions[POSITION_INDEX[position]]
  return v > 1 ? v : undefined
}

/** Pied fort d'un joueur de la base. */
export function scoutFoot(p: ScoutPlayer): Foot {
  return footFrom(p.values[SAVE_VALUES.indexOf('leftFoot')], p.values[SAVE_VALUES.indexOf('rightFoot')])
}

/** Note d'un joueur de la base pour un rôle (même calcul que pour l'effectif). */
export function rateScout(p: ScoutPlayer, role: RoleDefinition, position?: Position): RoleRating {
  let familiarity: number | undefined
  for (const pos of position ? [position] : role.positions) {
    const f = scoutFamiliarity(p, pos)
    if (f !== undefined && (familiarity === undefined || f > familiarity)) familiarity = f
  }
  return rateWith((attr) => displayValue(p.values[VALUE_INDEX[attr]]), familiarity, role)
}

/** Joueur de la base sous la forme d'un joueur de l'application (pour la fiche et les notes par rôle). */
export function scoutAsPlayer(p: ScoutPlayer, db: ScoutDb, today: GameDate): Player {
  return scoutPlayerAt(p, clubName(db, p.club), today)
}

/** Comme `scoutAsPlayer`, avec le nom du club déjà connu (joueur d'une base archivée). */
export function scoutPlayerAt(p: ScoutPlayer, club: string, today: GameDate): Player {
  const f = saveFields({
    name: p.name, firstName: '', lastName: '', birth: p.birth, nation: -1, positions: p.positions, values: p.values,
    contractEnd: p.contractEnd, wage: 0, value: null, avgRating: p.avgRating, ratedMatches: p.ratedMatches, ca: p.ca, pa: p.pa,
    onLoan: false, hostClub: '',
  }, today)
  return {
    ...f,
    id: -(p.index + 1),
    nationality: p.nationality,
    clubId: 0,
    club,
    onLoan: p.owner >= 0,
    caStars: 0,
    paStars: 0,
    wage: p.wage,
    value: p.value,
    status: 'rotation',
    notes: '',
    photo: null,
    photoLookup: null,
  }
}

/**
 * Identité d'un joueur d'une base à l'autre (l'index change à chaque actualisation) : nom, date de naissance
 * et nationalité. Sert à retrouver les joueurs de la shortlist.
 */
export function scoutKey(p: Pick<ScoutPlayer, 'name' | 'birth' | 'nationality'>): string {
  return `${p.name}|${p.birth.year}-${p.birth.day}|${p.nationality}`
}

/** Joueur ou club retenu d'une lecture de la base à l'autre : son index, vérifié par son identité. */
export interface ScoutRef {
  index: number
  key: string
}

/** Joueur désigné par une référence ; ses index changent quand la base est relue, son identité non. */
export function findScout(db: Pick<ScoutDb, 'players'>, ref: ScoutRef | null): ScoutPlayer | null {
  if (!ref) return null
  const same = db.players[ref.index]
  if (same && scoutKey(same) === ref.key) return same
  return db.players.find((p) => scoutKey(p) === ref.key) ?? null
}

const clubKey = (c: ScoutDb['clubs'][number]) => `${c.name}|${c.nation}`

export function scoutClubRef(db: Pick<ScoutDb, 'clubs'>, club: number): ScoutRef {
  return { index: club, key: clubKey(db.clubs[club]) }
}

/** Index d'un club désigné par une référence, null s'il n'est plus dans la base. */
export function findScoutClub(db: Pick<ScoutDb, 'clubs'>, ref: ScoutRef | null): number | null {
  if (!ref) return null
  const same = db.clubs[ref.index]
  if (same && clubKey(same) === ref.key) return ref.index
  const found = db.clubs.findIndex((c) => clubKey(c) === ref.key)
  return found >= 0 ? found : null
}

/** Inverse de `scoutKey` (null si la clé est mal formée). */
export function parseScoutKey(key: string): Pick<ScoutPlayer, 'name' | 'birth' | 'nationality'> | null {
  const m = /^(.*)\|(\d+)-(\d+)\|([^|]*)$/.exec(key)
  return m ? { name: m[1], birth: { year: Number(m[2]), day: Number(m[3]) }, nationality: m[4] } : null
}

export function clubName(db: ScoutDb, index: number): string {
  return index >= 0 ? db.clubs[index]?.name ?? '' : ''
}

/** Date du jeu de la base, ou la date réelle si elle est inconnue. */
export function scoutToday(db: ScoutDb): GameDate {
  return db.gameDate ?? todayGameDate()
}

export type ScoutSort = 'rating' | 'avgRating' | 'ca' | 'pa' | 'age' | 'name' | 'club' | 'league' | 'foot' | 'contract' | 'wage' | 'value' | SeasonStat

/** Sens d'un premier clic sur une colonne : meilleures valeurs d'abord ; alphabétique, plus jeunes et contrats les plus courts d'abord. */
export function defaultDescending(sort: ScoutSort): boolean {
  return !(sort === 'age' || sort === 'name' || sort === 'club' || sort === 'league' || sort === 'foot' || sort === 'contract')
}

export interface ScoutFilters {
  search: string
  /** Postes joués (Compétent ou mieux, l'un d'eux suffit), vide = tous. */
  positions: Position[]
  /** Rôle noté (et classement par cette note), null = meilleure note parmi `roles`. */
  role: RoleDefinition | null
  /** Rôles pris en compte pour la meilleure note. */
  roles: RoleDefinition[]
  minAge: number | null
  maxAge: number | null
  /** Salaire hebdomadaire en euros (bornes incluses), null = pas de borne. Un salaire inconnu ne passe pas une borne. */
  minWage: number | null
  maxWage: number | null
  /** Valeur de transfert en euros (bornes incluses), null = pas de borne. Une valeur inconnue ne passe pas une borne. */
  minValue: number | null
  maxValue: number | null
  /** Code de nationalité, null = toutes. */
  nationality: string | null
  /** Texte recherché dans le nom du club (« libre » pour les joueurs sans club). */
  club: string
  /** Pays du club actuel (code de drapeau), null = tous. */
  clubNation: string | null
  /** Masque les joueurs prêtés par leur club. */
  hideLoaned: boolean
  /** Minutes jouées cette saison au minimum ; absent ou null = pas de minimum. */
  minMinutes?: number | null
  /** Capacité actuelle / potentielle (1-200, bornes incluses) ; absent ou null = pas de borne. Inconnue = ne passe pas une borne. */
  minCa?: number | null
  maxCa?: number | null
  minPa?: number | null
  maxPa?: number | null
  /** Clés (`scoutKey`) des seuls joueurs gardés, par exemple la shortlist ; absent ou null = tous. */
  only?: ReadonlySet<string> | null
  sort: ScoutSort
  /** Sens du tri ; absent ou null = sens par défaut de la colonne (voir `defaultDescending`). */
  desc?: boolean | null
  limit: number
}

export interface ScoutRow {
  player: ScoutPlayer
  age: number
  /** Note du rôle choisi, ou meilleure note du joueur. */
  rating: RoleRating | null
  /** Rôle de cette note. */
  ratedRole: RoleDefinition | null
}

/** Familiarité minimale pour qu'un joueur « joue » à un poste (Compétent). */
export const SCOUT_PLAYS_AT = 14

/** Postes joués (Compétent et plus), du meilleur au moins bon, `limit` au plus. */
export function playedPositions(p: Pick<ScoutPlayer, 'positions'>, limit = 3): { pos: Position; v: number }[] {
  return SAVE_POSITIONS
    .map((pos, i) => ({ pos, v: p.positions[i] }))
    .filter((x): x is { pos: Position; v: number } => x.pos !== null && x.v >= SCOUT_PLAYS_AT)
    .sort((a, b) => b.v - a.v)
    .slice(0, limit)
}

const searchNames = new WeakMap<ScoutDb, string[]>()

/** Noms de tous les joueurs passés par `normalizeText`, par `index` (calculés une fois par base). */
export function normalizedNames(db: ScoutDb): string[] {
  let names = searchNames.get(db)
  if (!names) {
    names = db.players.map((p) => normalizeText(p.name))
    searchNames.set(db, names)
  }
  return names
}

const agesCache = new WeakMap<ScoutDb, { key: string; ages: Int16Array }>()

/** Âges de tous les joueurs à une date, par `index` (calculés une fois par base et par date). */
export function scoutAges(db: ScoutDb, today: GameDate): Int16Array {
  const key = `${today.year}-${today.day}`
  let entry = agesCache.get(db)
  if (entry?.key !== key) {
    entry = { key, ages: Int16Array.from(db.players, (p) => ageAt(p.birth, today)) }
    agesCache.set(db, entry)
  }
  return entry.ages
}

/**
 * Suggestions de la recherche par nom : joueurs dont le nom contient chaque mot de la recherche
 * (sans accents ni casse, comme `matchesSearch`), ceux dont le nom commence par la recherche d'abord,
 * puis par ordre alphabétique, `limit` au plus.
 */
export function scoutSuggestions(db: ScoutDb, query: string, limit = 8): ScoutPlayer[] {
  const q = normalizeText(query)
  if (!q) return []
  const words = q.split(' ')
  const names = normalizedNames(db)
  const starts: ScoutPlayer[] = []
  const contains: ScoutPlayer[] = []
  for (const p of db.players) {
    const name = names[p.index]
    if (!words.every((w) => name.includes(w))) continue
    (name.startsWith(q) ? starts : contains).push(p)
  }
  const byName = (a: ScoutPlayer, b: ScoutPlayer) => a.name.localeCompare(b.name)
  starts.sort(byName)
  contains.sort(byName)
  return [...starts, ...contains].slice(0, limit)
}

/**
 * Retrouve un joueur de l'effectif dans la base : identité d'historique d'abord, puis nom normalisé,
 * nationalité et âge. En cas de plusieurs candidats identiques, null plutôt que d'afficher les stats d'un autre.
 */
export function findScoutPlayer(
  db: ScoutDb, player: Pick<Player, 'name' | 'nationality' | 'age'>, subjects: ReadonlySet<string>, today: GameDate,
): ScoutPlayer | null {
  for (const p of db.players) if (subjects.has(scoutKey(p))) return p
  const names = normalizedNames(db)
  const ages = scoutAges(db, today)
  const name = normalizeText(player.name)
  let found: ScoutPlayer | null = null
  for (const p of db.players) {
    if (names[p.index] !== name || p.nationality !== player.nationality || ages[p.index] !== player.age) continue
    if (found) return null
    found = p
  }
  return found
}

/*
 * Notes rapides : la base compte plus de 100 000 joueurs, notés sur des dizaines de rôles. Tout est calculé sur des
 * tableaux typés (attributs affichés de toute la base à la suite, facteurs de familiarité tabulés), avec les mêmes
 * opérations dans le même ordre que `rateWith` : les notes sont identiques à celles de `rateScout`.
 */

const VALUE_COUNT = SAVE_VALUES.length
/** Attribut affiché (1-20) de chaque valeur brute (0-255). */
const DISPLAYED = Uint8Array.from({ length: 256 }, (_, v) => displayValue(v))
const displayedCache = new WeakMap<ScoutDb, Uint8Array>()

/** Attributs affichés de tous les joueurs, `VALUE_COUNT` par joueur dans l'ordre des index (calculés une fois par base). */
function displayedValues(db: ScoutDb): Uint8Array {
  let all = displayedCache.get(db)
  if (!all) {
    all = new Uint8Array(db.players.length * VALUE_COUNT)
    for (const p of db.players) {
      const base = p.index * VALUE_COUNT
      for (let k = 0; k < VALUE_COUNT; k++) all[base + k] = DISPLAYED[p.values[k]]
    }
    displayedCache.set(db, all)
  }
  return all
}

let familiarityTable: { version: number; table: Float64Array } | null = null

/** Facteur de familiarité de chaque familiarité brute (0-255 ; 0 et 1 = jamais joué), selon les paramètres en vigueur. */
function familiarityFactors(): Float64Array {
  if (familiarityTable?.version !== ratingParamsVersion()) {
    familiarityTable = {
      version: ratingParamsVersion(),
      table: Float64Array.from({ length: 256 }, (_, f) => familiarityFactor(f > 1 ? f : undefined)),
    }
  }
  return familiarityTable.table
}

/** Rôle préparé pour noter des dizaines de milliers de joueurs : index des valeurs brutes et des postes. */
interface CompiledRole {
  role: RoleDefinition
  values: Int32Array
  weights: Float64Array
  total: number
  positions: number[]
}

function compileRole(role: RoleDefinition): CompiledRole {
  const list = ratingWeights(role)
  return {
    role,
    values: Int32Array.from(list, ([a]) => VALUE_INDEX[a]),
    weights: Float64Array.from(list, ([, w]) => w),
    total: list.reduce((s, [, w]) => s + w, 0),
    positions: role.positions.map((p) => POSITION_INDEX[p]),
  }
}

/** Moyenne pondérée des attributs affichés d'un joueur (`base` = son index × `VALUE_COUNT`) pour un rôle. */
function roleAverage(shown: Uint8Array, base: number, c: CompiledRole): number {
  const { values, weights } = c
  let sum = 0
  for (let k = 0; k < values.length; k++) sum += shown[base + values[k]] * weights[k]
  return sum / c.total
}

/** Meilleure familiarité brute du joueur parmi des postes (0 si aucun). */
function bestFamiliarity(p: ScoutPlayer, positions: readonly number[]): number {
  let fam = 0
  for (let k = 0; k < positions.length; k++) if (p.positions[positions[k]] > fam) fam = p.positions[positions[k]]
  return fam
}

const scoreOf = (average: number, factor: number) => Math.round(scoreFromAverage(average) * factor * 10) / 10

/** Même note que `rateScout` (sans le détail), calculée directement sur les valeurs brutes. */
function fastScore(p: ScoutPlayer, c: CompiledRole, shown: Uint8Array, fams: Float64Array): number {
  if (!c.total) return 0
  return scoreOf(roleAverage(shown, p.index * VALUE_COUNT, c), fams[bestFamiliarity(p, c.positions)])
}

/** Meilleure note parmi des rôles, en ne gardant que ceux dont le joueur connaît au moins un poste. */
function bestOf(p: ScoutPlayer, roles: CompiledRole[], shown: Uint8Array, fams: Float64Array): { score: number; role: number } {
  let score = 0
  let role = -1
  for (let r = 0; r < roles.length; r++) {
    const fam = bestFamiliarity(p, roles[r].positions)
    if (fam <= 1 || !roles[r].total) continue
    const s = scoreOf(roleAverage(shown, p.index * VALUE_COUNT, roles[r]), fams[fam])
    if (s > score) {
      score = s
      role = r
    }
  }
  return { score, role }
}

export interface BestScores {
  /** Meilleure note de chaque joueur (par `index`). */
  scores: Float32Array
  /** Index (dans la liste de rôles) du rôle de cette note, -1 = aucun. */
  best: Int16Array
}

/** Une entrée par base : les meilleures notes pour la dernière liste de rôles demandée. */
const bestCache = new WeakMap<ScoutDb, BestScores & { key: string }>()

/**
 * Clé d'une liste de rôles pour les meilleures notes : leur contenu (pas l'objet, recréé par chaque page) et la version
 * des paramètres de note.
 */
export function bestScoresKey(roles: readonly RoleDefinition[]): string {
  return `${ratingParamsVersion()}|${JSON.stringify(roles.map((r) => [r.id, r.positions, r.weights]))}`
}

/** Meilleures notes déjà calculées pour ces rôles, sinon null. */
export function cachedBestScores(db: ScoutDb, roles: readonly RoleDefinition[]): BestScores | null {
  const entry = bestCache.get(db)
  return entry?.key === bestScoresKey(roles) ? entry : null
}

/** Enregistre des meilleures notes calculées ailleurs (en Rust, voir `lib/fastRating.ts`), identiques à `bestScores`. */
export function setBestScores(db: ScoutDb, roles: readonly RoleDefinition[], value: BestScores): void {
  bestCache.set(db, { ...value, key: bestScoresKey(roles) })
}

/** Meilleure note de tous les joueurs sur tous les rôles (calculée une fois par base et par liste de rôles). */
function bestAll(db: ScoutDb, roles: readonly RoleDefinition[], compiled: CompiledRole[]): BestScores {
  const hit = cachedBestScores(db, roles)
  if (hit) return hit
  const scores = new Float32Array(db.players.length)
  const best = new Int16Array(db.players.length)
  const shown = displayedValues(db)
  const fams = familiarityFactors()
  for (const p of db.players) {
    const b = bestOf(p, compiled, shown, fams)
    scores[p.index] = b.score
    best[p.index] = b.role
  }
  const value = { scores, best }
  setBestScores(db, roles, value)
  return value
}

/** Meilleure note de chaque joueur de la base (par `index`) et rôle de cette note (-1 = aucun), gardées en mémoire par liste de rôles. */
export function bestScores(db: ScoutDb, roles: readonly RoleDefinition[]): BestScores {
  return cachedBestScores(db, roles) ?? bestAll(db, roles, roles.map(compileRole))
}

/** Couple rôle / poste à noter (familiarité au poste donné, sinon au meilleur poste du rôle). */
export interface RolePart {
  role: RoleDefinition
  position?: Position
}

/** Rôles préparés (un par rôle distinct) et, pour chaque couple, son rôle et ses postes (index bruts). */
function compileParts(parts: readonly RolePart[]): { roles: CompiledRole[]; roleOf: number[]; positions: number[][] } {
  const roles: CompiledRole[] = []
  const indexOfRole = new Map<string, number>()
  const roleOf = parts.map(({ role }) => {
    if (!indexOfRole.has(role.id)) indexOfRole.set(role.id, roles.push(compileRole(role)) - 1)
    return indexOfRole.get(role.id)!
  })
  const positions = parts.map(({ role, position }) => (position ? [POSITION_INDEX[position]] : role.positions.map((x) => POSITION_INDEX[x])))
  return { roles, roleOf, positions }
}

/** Rôle préparé tel que l'attend le calcul en Rust (`scout_rating.rs`). */
export interface RatingPayloadRole {
  values: number[]
  weights: number[]
  total: number
  positions: number[]
}

/** Paramètres de note pour le calcul en Rust : rôles préparés, courbe de notation, facteurs de familiarité tabulés. */
export interface RatingPayload {
  refreshedAt: number
  count: number
  roles: RatingPayloadRole[]
  curve: [number, number][]
  familiarity: number[]
}

const payloadRole = (c: CompiledRole): RatingPayloadRole => ({
  values: Array.from(c.values), weights: Array.from(c.weights), total: c.total, positions: c.positions,
})

function payload(db: ScoutDb, roles: CompiledRole[]): RatingPayload {
  return {
    refreshedAt: db.refreshedAt.getTime(), count: db.players.length, roles: roles.map(payloadRole),
    curve: getRatingParams().ratingCurve, familiarity: Array.from(familiarityFactors()),
  }
}

/** Demande de meilleures notes pour le calcul en Rust (même résultat que `bestScores`). */
export function bestScoresPayload(db: ScoutDb, roles: readonly RoleDefinition[]): RatingPayload {
  return payload(db, roles.map(compileRole))
}

/** Demande de notes par couple rôle / poste pour le calcul en Rust (même résultat que `scoutRater`). */
export function partsPayload(db: ScoutDb, parts: readonly RolePart[]): { request: RatingPayload; parts: { role: number; positions: number[] }[] } {
  const { roles, roleOf, positions } = compileParts(parts)
  return { request: payload(db, roles), parts: roleOf.map((role, j) => ({ role, positions: positions[j] })) }
}

/**
 * Notes rapides de plusieurs couples rôle / poste pour des joueurs de la base : `rate(p, out)` écrit dans `out[j]`
 * la note du couple j. La moyenne d'attributs d'un rôle présent dans plusieurs couples n'est calculée qu'une fois.
 * `tenths` : notes déjà calculées en Rust (en dixièmes, `parts.length` par joueur dans l'ordre des index), lues telles quelles.
 */
export function scoutRater(db: ScoutDb, parts: readonly RolePart[], tenths?: Uint16Array | null): (p: ScoutPlayer, out: Float64Array) => void {
  const n = parts.length
  if (tenths && tenths.length === db.players.length * n) {
    return (p, out) => {
      for (let j = 0; j < n; j++) out[j] = tenths[p.index * n + j] / 10
    }
  }
  const shown = displayedValues(db)
  const fams = familiarityFactors()
  const { roles, roleOf, positions } = compileParts(parts)
  // note sur 100 avant familiarité, par rôle
  const bases = new Float64Array(roles.length)
  return (p, out) => {
    const at = p.index * VALUE_COUNT
    for (let r = 0; r < roles.length; r++) bases[r] = roles[r].total ? scoreFromAverage(roleAverage(shown, at, roles[r])) : 0
    for (let j = 0; j < parts.length; j++) {
      const r = roleOf[j]
      out[j] = roles[r].total ? Math.round(bases[r] * fams[bestFamiliarity(p, positions[j])] * 10) / 10 : 0
    }
  }
}

/** Comparaison de textes de `localeCompare` (mêmes réglages), bien plus rapide sur des centaines de milliers de paires. */
const collator = new Intl.Collator()
const nameRanksCache = new WeakMap<ScoutDb, Int32Array>()

/** Rang alphabétique du nom de chaque joueur (noms égaux = même rang), calculé une fois par base. */
function nameRanks(db: ScoutDb): Int32Array {
  let ranks = nameRanksCache.get(db)
  if (!ranks) {
    const order = db.players.map((p) => p.index).sort((a, b) => collator.compare(db.players[a].name, db.players[b].name))
    ranks = new Int32Array(db.players.length)
    let rank = 0
    for (let i = 0; i < order.length; i++) {
      if (i > 0 && collator.compare(db.players[order[i - 1]].name, db.players[order[i]].name) !== 0) rank = i
      ranks[order[i]] = rank
    }
    nameRanksCache.set(db, ranks)
  }
  return ranks
}

/** Montant entre deux bornes facultatives ; un montant inconnu ne passe que s'il n'y a aucune borne. */
function inRange(v: number | null, min: number | null, max: number | null): boolean {
  if (min === null && max === null) return true
  return v !== null && (min === null || v >= min) && (max === null || v <= max)
}

/** Joueurs qui passent les filtres, classés, au plus `limit` ; `total` compte tous ceux qui passent. */
export function searchScouts(db: ScoutDb, f: ScoutFilters, today: GameDate, freeLabel = ''): { rows: ScoutRow[]; total: number } {
  const q = normalizeText(f.search)
  const names = q ? normalizedNames(db) : null
  const clubQ = normalizeText(f.club)
  const free = normalizeText(freeLabel)
  const clubMatch = db.clubs.map((c) => !clubQ || normalizeText(c.name).includes(clubQ))
  const ages = scoutAges(db, today)
  const positionIdx = f.positions.map((p) => POSITION_INDEX[p])
  // meilleure note : sur tous les rôles (gardée en mémoire), ou sur ceux des postes choisis
  const allRoles = f.roles.map(compileRole)
  const cache = !f.role && !f.positions.length ? bestAll(db, f.roles, allRoles) : null
  const roleSubset = f.positions.length ? allRoles.filter((c) => c.role.positions.some((p) => f.positions.includes(p))) : allRoles
  const chosen = f.role ? compileRole(f.role) : null
  const shown = displayedValues(db)
  const fams = familiarityFactors()

  const found: Found[] = []
  for (const p of db.players) {
    if (f.hideLoaned && p.owner >= 0) continue
    if (f.minMinutes && (p.stats?.minutes ?? 0) < f.minMinutes) continue
    if (f.only && !f.only.has(scoutKey(p))) continue
    if (clubQ) {
      const ok = p.club >= 0 ? clubMatch[p.club] : free !== '' && free.startsWith(clubQ)
      if (!ok) continue
    }
    if (f.nationality && p.nationality !== f.nationality) continue
    if (f.clubNation && (p.club < 0 || db.clubs[p.club].nation !== f.clubNation)) continue
    if (positionIdx.length && !positionIdx.some((i) => p.positions[i] >= SCOUT_PLAYS_AT)) continue
    const age = ages[p.index]
    if (f.minAge !== null && age < f.minAge) continue
    if (f.maxAge !== null && age > f.maxAge) continue
    if (!inRange(p.wage, f.minWage, f.maxWage) || !inRange(p.value, f.minValue, f.maxValue)) continue
    if (!inRange(p.ca, f.minCa ?? null, f.maxCa ?? null) || !inRange(p.pa, f.minPa ?? null, f.maxPa ?? null)) continue
    if (q && !names?.[p.index].includes(q)) continue
    if (chosen) found.push({ player: p, age, score: fastScore(p, chosen, shown, fams), role: chosen.role })
    else if (cache) {
      const r = cache.best[p.index]
      found.push({ player: p, age, score: cache.scores[p.index], role: r >= 0 ? f.roles[r] : null })
    } else {
      const b = bestOf(p, roleSubset, shown, fams)
      found.push({ player: p, age, score: b.score, role: b.role >= 0 ? roleSubset[b.role].role : null })
    }
  }
  return finishSearch(db, f, found, found.length, false)
}

/** Joueur retenu par une recherche, avant le tri. */
export interface Found {
  player: ScoutPlayer
  age: number
  score: number
  role: RoleDefinition | null
}

/** Libellé de championnat trié par la recherche : libellé puis pays (deux « Premier » de pays différents ne se mélangent pas). */
const searchLeagueLabel = (l: ScoutLeague) => `${leagueLabel(l)} ${l.nation}`

type SortValue = number | string | null

/** Valeur triée d'un joueur retenu et comparaison de ces valeurs, pour la colonne et le sens demandés (exporté pour les tests de parité). */
export function searchSortKey(db: ScoutDb, f: ScoutFilters): { key: (r: Found) => SortValue; compare: (x: SortValue, y: SortValue) => number } {
  const ranks = f.sort === 'name' ? nameRanks(db) : null
  const leagueLabels = f.sort === 'league' ? db.leagues.map(searchLeagueLabel) : []
  // valeur de tri de chaque colonne ; null = inconnue (toujours classée en dernier, quel que soit le sens)
  const sortKey: Record<Exclude<ScoutSort, SeasonStat>, (r: Found) => SortValue> = {
    rating: (r) => r.score,
    avgRating: (r) => r.player.avgRating,
    ca: (r) => r.player.ca,
    pa: (r) => r.player.pa,
    age: (r) => r.age,
    name: (r) => ranks![r.player.index],
    club: (r) => (r.player.club >= 0 ? clubName(db, r.player.club) : null),
    league: (r) => leagueLabels[clubLeague(db, r.player.club)] || null,
    foot: (r) => scoutFoot(r.player),
    contract: (r) => (r.player.contractEnd ? r.player.contractEnd.year * 400 + r.player.contractEnd.day : null),
    wage: (r) => r.player.wage,
    value: (r) => r.player.value,
  }
  const stat = f.sort
  const key = isSeasonStat(stat) ? (r: Found) => seasonStat(r.player, stat) : sortKey[stat]
  const dir = (f.desc ?? defaultDescending(f.sort)) ? -1 : 1
  const compare = (x: SortValue, y: SortValue) => {
    if (x === null || y === null) return x === y ? 0 : x === null ? 1 : -1
    if (x === y) return 0
    return (typeof x === 'string' ? collator.compare(x, String(y)) : x - Number(y)) * dir
  }
  return { key, compare }
}

/**
 * Fin de `searchScouts` : tri par clé (sauf si `byKeyAlready`, lignes déjà triées par clé, la dernière ligne affichée
 * suivie de toutes celles à égalité avec elle), départage des lignes affichées, `limit` lignes avec leur note détaillée.
 */
function finishSearch(db: ScoutDb, f: ScoutFilters, found: Found[], total: number, byKeyAlready: boolean): { rows: ScoutRow[]; total: number } {
  const byName = (a: Found, b: Found) => collator.compare(a.player.name, b.player.name)
  const { key, compare } = searchSortKey(db, f)
  // clés calculées une fois (le tri compare des centaines de milliers de paires)
  const keyed = found.map((r) => ({ r, k: key(r) }))
  const byKey = (a: (typeof keyed)[number], b: (typeof keyed)[number]) => compare(a.k, b.k)
  // à égalité : le plus de matchs notés d'abord (note moyenne), puis le nom
  const full = (a: (typeof keyed)[number], b: (typeof keyed)[number]) => byKey(a, b)
    || (f.sort === 'avgRating' && a.r.player.ratedMatches !== b.r.player.ratedMatches ? b.r.player.ratedMatches - a.r.player.ratedMatches : 0)
    || byName(a.r, b.r)
  // tri par clé seule (rapide), puis départage complet des seules lignes affichées et de celles à égalité avec la dernière
  let end = keyed.length
  if (!byKeyAlready) {
    keyed.sort(byKey)
    end = Math.min(f.limit, keyed.length)
    while (end > 0 && end < keyed.length && byKey(keyed[end - 1], keyed[end]) === 0) end++
  }
  const head = keyed.slice(0, end).sort(full)
  // note détaillée (badge) seulement pour les lignes affichées
  const rows = head.slice(0, f.limit).map(({ r: { player, age, role } }): ScoutRow => ({
    player, age, ratedRole: role, rating: role ? rateScout(player, role) : null,
  }))
  return { rows, total }
}

// --- recherche en Rust (src-tauri/src/scout_search.rs) ---------------------------------------------------

/** Classe de chaque texte dans l'ordre de `compare` (textes jugés égaux : même classe). */
export function textClasses(texts: readonly string[], compare: (a: string, b: string) => number): number[] {
  const order = texts.map((_, i) => i).sort((a, b) => compare(texts[a], texts[b]))
  const classes = new Array<number>(texts.length)
  let rank = 0
  order.forEach((t, i) => {
    if (i > 0 && compare(texts[order[i - 1]], texts[t]) !== 0) rank = i
    classes[t] = rank
  })
  return classes
}

/**
 * Joueurs qui passent les filtres de texte de la recherche (nom, club, nationalité, pays du club, shortlist), null si
 * aucun n'est actif : le calcul en Rust ne connaît pas les textes.
 */
export function searchAllowed(db: ScoutDb, f: ScoutFilters, freeLabel = ''): number[] | null {
  const q = normalizeText(f.search)
  const clubQ = normalizeText(f.club)
  if (!q && !clubQ && !f.nationality && !f.clubNation && !f.only) return null
  const names = q ? normalizedNames(db) : null
  const free = normalizeText(freeLabel)
  const clubMatch = clubQ ? db.clubs.map((c) => normalizeText(c.name).includes(clubQ)) : null
  const list: number[] = []
  for (const p of db.players) {
    if (f.only && !f.only.has(scoutKey(p))) continue
    if (clubMatch && !(p.club >= 0 ? clubMatch[p.club] : free !== '' && free.startsWith(clubQ))) continue
    if (f.nationality && p.nationality !== f.nationality) continue
    if (f.clubNation && (p.club < 0 || db.clubs[p.club].nation !== f.clubNation)) continue
    if (names && !names[p.index].includes(q)) continue
    list.push(p.index)
  }
  return list
}

/** Rôles notés par la recherche : le rôle choisi, sinon ceux des postes filtrés, sinon tous (meilleure note). */
export function searchRoles(f: ScoutFilters): { roles: RoleDefinition[]; best: boolean } {
  if (f.role) return { roles: [f.role], best: false }
  return { roles: f.positions.length ? f.roles.filter((r) => r.positions.some((p) => f.positions.includes(p))) : f.roles, best: true }
}

/** Demande de recherche pour le calcul en Rust (`fm_scout_search`), mêmes filtres et même tri que `searchScouts`. */
export function searchRequest(db: ScoutDb, f: ScoutFilters, today: GameDate, freeLabel = '') {
  const { roles, best } = searchRoles(f)
  const textRank = f.sort === 'name' ? Array.from(nameRanks(db))
    : f.sort === 'club' ? textClasses(db.clubs.map((c) => c.name), collator.compare)
      : f.sort === 'league' ? textClasses(db.leagues.map(searchLeagueLabel), collator.compare) : null
  return {
    rating: bestScoresPayload(db, roles), best, today, allowed: searchAllowed(db, f, freeLabel), hideLoaned: f.hideLoaned,
    minMinutes: f.minMinutes ?? null, positions: f.positions.map((p) => POSITION_INDEX[p]), minAge: f.minAge, maxAge: f.maxAge,
    minWage: f.minWage, maxWage: f.maxWage, minValue: f.minValue, maxValue: f.maxValue, minCa: f.minCa ?? null, maxCa: f.maxCa ?? null,
    minPa: f.minPa ?? null, maxPa: f.maxPa ?? null, sort: f.sort, desc: f.desc ?? null, limit: f.limit, textRank,
  }
}

/** Résultat de la recherche d'après la réponse du calcul en Rust (nombre total, puis index, note en dixièmes, rôle). */
export function searchFromRust(db: ScoutDb, f: ScoutFilters, today: GameDate, buf: ArrayBuffer): { rows: ScoutRow[]; total: number } {
  const view = new DataView(buf)
  const total = view.getUint32(0, true)
  const { roles } = searchRoles(f)
  const ages = scoutAges(db, today)
  const head: Found[] = []
  for (let at = 4; at + 8 <= buf.byteLength; at += 8) {
    const player = db.players[view.getUint32(at, true)]
    const role = view.getInt16(at + 6, true)
    head.push({ player, age: ages[player.index], score: view.getUint16(at + 4, true) / 10, role: role >= 0 ? roles[role] ?? null : null })
  }
  return finishSearch(db, f, head, total, true)
}

/**
 * Interprète un filtre de salaire hebdomadaire : accepte les milliers (`50`, `50k`, `2.5`) comme les montants bruts en euros (`50000`, `50 000`).
 */
export function parseWageFilter(raw: string): number | null {
  const s = raw.trim().replace(/[\s€]/g, '').replace(',', '.').toLowerCase()
  if (!s) return null
  if (s.endsWith('m')) {
    const n = Number(s.slice(0, -1))
    return Number.isFinite(n) ? n * 1e6 : null
  }
  if (s.endsWith('k')) {
    const n = Number(s.slice(0, -1))
    return Number.isFinite(n) ? n * 1e3 : null
  }
  const n = Number(s)
  if (!Number.isFinite(n)) return null
  return n >= 2000 ? n : n * 1e3
}

/**
 * Interprète un filtre de valeur / indemnité : accepte les millions (`20`, `20m`, `1.5`), les milliers (`500k`) et les montants bruts en euros (`20000000`).
 */
export function parseValueFilter(raw: string): number | null {
  const s = raw.trim().replace(/[\s€]/g, '').replace(',', '.').toLowerCase()
  if (!s) return null
  if (s.endsWith('m')) {
    const n = Number(s.slice(0, -1))
    return Number.isFinite(n) ? n * 1e6 : null
  }
  if (s.endsWith('k')) {
    const n = Number(s.slice(0, -1))
    return Number.isFinite(n) ? n * 1e3 : null
  }
  const n = Number(s)
  if (!Number.isFinite(n)) return null
  return n >= 10_000 ? n : n * 1e6
}