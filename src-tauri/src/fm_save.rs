//! Lecture d'une sauvegarde FM27 (.fm) : frames zstd concaténées, puis fiches joueurs et clubs.
//! Format déduit par rétro-ingénierie (les octets bruts sont interprétés côté TypeScript, src/domain/fmSave.ts).

use serde::Serialize;
use std::collections::{HashMap, HashSet};
use std::hash::{Hash, Hasher};
use std::sync::{Arc, Mutex};

const ZSTD_MAGIC: [u8; 4] = [0x28, 0xb5, 0x2f, 0xfd];
/// Date vide de FM : jour 1 de 1900 (`01 00 6C 07`).
const EMPTY_DATE: [u8; 4] = [1, 0, 0x6c, 0x07];
const NONE: u32 = 0xffff_ffff;
/// Valeur de 300 M£ : plafond donné à des milliers de joueurs sans valeur calculée (vétérans de petits championnats…).
const VALUE_PLACEHOLDER: u32 = 300_000_000;

#[derive(Serialize, Clone, Copy, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct GameDate {
  /// Jour de l'année (1 = 1er janvier).
  pub day: u16,
  pub year: u16,
}

impl GameDate {
  /// Clé de tri chronologique.
  fn key(self) -> (u16, u16) {
    (self.year, self.day)
  }
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct SaveClub {
  pub id: u32,
  pub name: String,
  pub short_name: String,
  pub nation: u32,
  /// Joueurs de l'équipe première.
  pub players: u32,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct SaveSummary {
  pub manager: String,
  /// Club géré par le joueur humain (null si introuvable).
  pub managed_club_id: Option<u32>,
  pub game_date: Option<GameDate>,
  pub clubs: Vec<SaveClub>,
  pub total_players: u32,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct SavePlayer {
  pub name: String,
  pub first_name: String,
  pub last_name: String,
  pub birth: GameDate,
  pub nation: u32,
  /// Familiarité aux 15 postes (1-20) : GK, SW, DL, DC, DR, DM, ML, MC, MR, AML, AMC, AMR, ST, WBL, WBR.
  pub positions: Vec<u8>,
  /// 54 valeurs 1-100 : 47 attributs, les deux pieds et 5 valeurs cachées.
  pub values: Vec<u8>,
  pub contract_end: Option<GameDate>,
  /// Salaire hebdomadaire en livres sterling (unité interne de FM), 0 si inconnu.
  pub wage: u32,
  /// Valeur de transfert en livres sterling, None si inconnue.
  pub value: Option<u32>,
  /// Note moyenne en match de la saison (toutes compétitions officielles), None sans match noté.
  pub avg_rating: Option<f32>,
  /// Matchs notés de la saison.
  pub rated_matches: u32,
  /// Minutes jouées de la saison (toutes compétitions officielles), 0 si inconnu.
  pub minutes: u32,
  /// Capacité actuelle / potentielle (1-200), None si illisible.
  pub ca: Option<u8>,
  pub pa: Option<u8>,
  /// Prêté par ce club à un autre (club d'accueil dans `host_club`).
  pub on_loan: bool,
  pub host_club: String,
  /// Club détenteur du contrat s'il est extérieur au club lu (prêt entrant), vide sinon.
  pub contract_owner: String,
}

/// Fiche joueur repérée dans la sauvegarde décompressée.
struct RawPlayer {
  /// Identifiant interne de la personne (u32 à bloc−43, suivi de l'UID FM deux fois).
  id: u32,
  block: usize,
  marker: usize,
  name: String,
  first_name: String,
  last_name: String,
  birth: GameDate,
  nation: u32,
  positions: Vec<u8>,
  values: Vec<u8>,
  /// Valeur de transfert en livres (u32 juste après les 54 valeurs), None si inconnue.
  value: Option<u32>,
  /// Capacité actuelle (CA) et potentielle (PA), 1-200, 0 si illisible.
  ca: u8,
  pa: u8,
  team: u32,
  /// Équipes des contrats, dans l'ordre (le premier est avec le club propriétaire).
  contracts: Vec<Contract>,
}

impl RawPlayer {
  /// Contrat avec le club propriétaire : celui qui finit le plus tard (un prêt finit au plus tard avec le contrat
  /// d'origine), à égalité le plus ancien, puis le premier (les équipes B et C ont un contrat « miroir » identique).
  fn owner_contract(&self) -> Option<&Contract> {
    let rank = |c: &Contract| (c.end.map(GameDate::key), std::cmp::Reverse(c.start.key()));
    // `max_by_key` garde le dernier des ex æquo : on parcourt à l'envers pour garder le premier
    self.contracts.iter().rev().max_by_key(|c| rank(c))
  }

  /// En prêt : joue hors de l'équipe de son contrat principal, et le contrat avec l'équipe qui l'accueille (s'il est lu)
  /// a été signé après (un joueur d'une équipe affiliée a un contrat miroir, signé le même jour).
  fn loan_owner(&self) -> Option<&Contract> {
    let owner = self.owner_contract().filter(|c| self.team != NONE && c.team != self.team)?;
    self.contracts.iter().filter(|c| c.team == self.team).all(|c| c.start.key() > owner.start.key()).then_some(owner)
  }

  /// Propriétaire extérieur à l'équipe dont on lit l'effectif : prêt entrant, pas prêt sortant.
  fn loan_owner_outside(&self, team: u32) -> Option<&Contract> {
    self.loan_owner().filter(|c| c.team != team)
  }

  /// Prêté par le club dont `first` est l'équipe A, à une équipe d'un autre club.
  fn loaned_by(&self, first: u32, club_teams: &[u32]) -> bool {
    !club_teams.contains(&self.team) && self.loan_owner().is_some_and(|c| c.team == first)
  }

  /// Contrat en cours avec l'équipe `team` : le premier à finir parmi ceux qui ne sont pas échus (un contrat déjà
  /// signé pour la saison suivante finit plus tard).
  fn contract_with(&self, team: u32, today: Option<GameDate>) -> Option<&Contract> {
    let live = |c: &&Contract| match (c.end, today) {
      (Some(e), Some(t)) => e.key() >= t.key(),
      _ => true,
    };
    let with = || self.contracts.iter().filter(|c| c.team == team);
    with().filter(live).min_by_key(|c| c.end.map_or((u16::MAX, 0), GameDate::key)).or_else(|| with().next())
  }
}

/// Contrat signé d'un joueur avec une équipe.
struct Contract {
  team: u32,
  start: GameDate,
  end: Option<GameDate>,
  /// Salaire hebdomadaire en livres sterling.
  wage: u32,
}

struct RawClub {
  id: u32,
  name: String,
  short_name: String,
  nation: u32,
  /// Équipes du club : la première est l'équipe A, les suivantes les équipes de jeunes.
  teams: Vec<u32>,
  /// Section féminine (fiche à part, même nom que le club masculin) : liste d'équipes `00 FF 01 n`.
  women: bool,
}

/// Joueur d'une équipe de jeunes ou affiliée du club.
#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct YouthPlayer {
  /// 0 = équipe de jeunes du club (U19…), 1 = équipe affiliée (B, C…).
  pub kind: u8,
  /// Rang de l'équipe dans sa nature (0 = la première).
  pub rank: u8,
  /// Club de l'équipe affiliée (nom court) ; vide pour une équipe de jeunes du club. Le type des équipes de jeunes
  /// (U19, U21…) n'est pas dans la sauvegarde : il se déduit des années de naissance (`youthTeamLabels`).
  pub team_club: String,
  #[serde(flatten)]
  pub player: SavePlayer,
}

pub struct ParsedSave {
  players: Vec<RawPlayer>,
  /// Stats de la saison par identifiant interne (voir `season_stats`).
  stats: HashMap<u32, SeasonStats>,
  clubs: Vec<RawClub>,
  /// Championnats (voir `parse_leagues`) et championnat de chaque club (même ordre que `clubs`).
  leagues: Vec<League>,
  club_league: Vec<Option<usize>>,
  manager: String,
  managed_club_id: Option<u32>,
  game_date: Option<GameDate>,
}

/// Dernière sauvegarde lue (chemin, résultat) : la lecture prend plusieurs secondes.
static CACHE: Mutex<Option<(String, Arc<ParsedSave>)>> = Mutex::new(None);

fn u16_at(d: &[u8], p: usize) -> u16 {
  u16::from_le_bytes([d[p], d[p + 1]])
}

fn u32_at(d: &[u8], p: usize) -> u32 {
  u32::from_le_bytes([d[p], d[p + 1], d[p + 2], d[p + 3]])
}

/// Les 9 bits de poids faible portent le jour ; certains champs y ajoutent des drapeaux.
fn date_at(d: &[u8], p: usize) -> GameDate {
  GameDate { day: u16_at(d, p) & 0x1ff, year: u16_at(d, p + 2) }
}

/// Répertoire du cache disque des frames décompressées (défini au démarrage par l'app).
/// Chaque frame zstd est cachée séparément, indexée par le hash de ses octets compressés :
/// entre deux sauvegardes FM, seule une minorité de frames change, donc la décompression
/// suivante ne retraite que les frames modifiées.
static DECOMPRESS_CACHE_DIR: Mutex<Option<std::path::PathBuf>> = Mutex::new(None);

/// Seuil de taille du cache (2 Go) : au-delà, les frames les plus anciennes (mtime) sont évincées.
const CACHE_MAX_BYTES: u64 = 2 * 1024 * 1024 * 1024;

/// File d'écriture asynchrone : les threads de décompression envoient les frames à cacher
/// sans bloquer sur le disque. Un thread dédié écrit en arrière-plan.
static WRITE_QUEUE: Mutex<Option<std::sync::mpsc::Sender<(std::path::PathBuf, Vec<u8>)>>> = Mutex::new(None);

/// Définit le répertoire du cache disque de décompression (à appeler une fois au démarrage).
/// Démarre le thread d'écriture asynchrone et nettoie le cache si il dépasse le seuil.
pub fn set_decompress_cache_dir(dir: std::path::PathBuf) {
  // Supprime les anciennes versions du cache (format incompatible)
  for old_version in 1..CACHE_VERSION {
    let old_dir = dir.join(format!("v{old_version}"));
    if old_dir.exists() {
      let _ = std::fs::remove_dir_all(&old_dir);
    }
  }
  // Nettoyage initial si le cache dépasse le seuil
  cleanup_cache_if_needed(&dir);
  // Démarre le thread d'écriture asynchrone (compresse en zstd niveau 1 avant d'écrire)
  let (tx, rx) = std::sync::mpsc::channel::<(std::path::PathBuf, Vec<u8>)>();
  std::thread::spawn(move || {
    while let Ok((path, data)) = rx.recv() {
      if let Some(parent) = path.parent() {
        let _ = std::fs::create_dir_all(parent);
      }
      // Compresse la frame en zstd niveau 1 (rapide, ratio ~60-70%) avant d'écrire
      let mut compressed = Vec::with_capacity(data.len() / 2);
      if zstd::stream::copy_encode(&data[..], &mut compressed, CACHE_COMPRESSION_LEVEL).is_ok() {
        let _ = std::fs::write(&path, &compressed);
      } else {
        // Repli : écrit non compressé si la compression échoue
        let _ = std::fs::write(&path, &data);
      }
      // Nettoyage périodique : après chaque écriture, vérifie le seuil
      if let Some(dir) = path.parent().and_then(|p| p.parent()) {
        cleanup_cache_if_needed(dir);
      }
    }
  });
  if let Ok(mut d) = DECOMPRESS_CACHE_DIR.lock() {
    *d = Some(dir);
  }
  if let Ok(mut q) = WRITE_QUEUE.lock() {
    *q = Some(tx);
  }
}

fn cache_dir() -> Option<std::path::PathBuf> {
  DECOMPRESS_CACHE_DIR.lock().ok()?.clone()
}

/// Hash rapide des octets compressés d'une frame (SipHash via DefaultHasher).
fn frame_hash(bytes: &[u8]) -> u64 {
  let mut h = std::collections::hash_map::DefaultHasher::new();
  bytes.hash(&mut h);
  h.finish()
}

/// Version du format de cache : à incrémenter si l'algo de décompression change.
/// v2 : frames stockées compressées (zstd niveau 1) pour réduire l'empreinte disque de ~60-70%.
const CACHE_VERSION: u32 = 2;

/// Niveau de compression zstd pour le cache disque : niveau 1 = très rapide, ratio ~60-70%.
const CACHE_COMPRESSION_LEVEL: i32 = 1;

/// Chemin du cache pour une frame : `<cache_dir>/v<version>/<hash>.zst`.
fn frame_cache_path(dir: &std::path::Path, hash: u64) -> std::path::PathBuf {
  dir.join(format!("v{CACHE_VERSION}")).join(format!("{hash:016x}.zst"))
}

/// Lit une frame depuis le cache disque, si présente. Décompresse si nécessaire.
/// Met à jour le mtime pour le LRU (la frame devient « récemment utilisée »).
fn read_cached_frame(dir: &std::path::Path, hash: u64) -> Option<Vec<u8>> {
  let path = frame_cache_path(dir, hash);
  let compressed = std::fs::read(&path).ok()?;
  // Les frames du cache sont compressées en zstd niveau 1 : décompression très rapide
  let mut data = Vec::with_capacity(compressed.len() * 3);
  zstd::stream::copy_decode(&compressed[..], &mut data).ok()?;
  // Touche le mtime pour le LRU : cette frame vient d'être utilisée
  let _ = filetime::set_file_mtime(&path, filetime::FileTime::now());
  Some(data)
}

/// Envoie une frame décompressée vers le thread d'écriture asynchrone (non bloquant).
/// La compression zstd niveau 1 est faite par le thread writer, pas par les threads de décompression.
fn write_cached_frame(dir: &std::path::Path, hash: u64, data: &[u8]) {
  let path = frame_cache_path(dir, hash);
  if let Ok(q) = WRITE_QUEUE.lock() {
    if let Some(tx) = q.as_ref() {
      let _ = tx.send((path, data.to_vec()));
    }
  }
}

/// Taille totale du cache et nombre de frames.
pub fn cache_info(dir: &std::path::Path) -> (u64, usize) {
  let version_dir = dir.join(format!("v{CACHE_VERSION}"));
  let mut total: u64 = 0;
  let mut count: usize = 0;
  if let Ok(entries) = std::fs::read_dir(&version_dir) {
    for entry in entries.flatten() {
      if let Ok(meta) = entry.metadata() {
        total += meta.len();
        count += 1;
      }
    }
  }
  (total, count)
}

/// Évince les frames les plus anciennes (mtime) jusqu'à repasser sous le seuil.
fn cleanup_cache_if_needed(dir: &std::path::Path) {
  let (total, _) = cache_info(dir);
  if total <= CACHE_MAX_BYTES {
    return;
  }
  let version_dir = dir.join(format!("v{CACHE_VERSION}"));
  // Collecte les frames avec leur mtime, triées de la plus ancienne à la plus récente
  let mut frames: Vec<(std::time::SystemTime, std::path::PathBuf, u64)> = Vec::new();
  if let Ok(entries) = std::fs::read_dir(&version_dir) {
    for entry in entries.flatten() {
      if let Ok(meta) = entry.metadata() {
        let mtime = meta.modified().unwrap_or(std::time::SystemTime::UNIX_EPOCH);
        frames.push((mtime, entry.path(), meta.len()));
      }
    }
  }
  frames.sort_by_key(|(mtime, _, _)| *mtime);
  // Évince les plus anciennes jusqu'à repasser sous 80% du seuil (marge pour éviter des nettoyages trop fréquents)
  let target = CACHE_MAX_BYTES * 80 / 100;
  let mut current = total;
  for (_, path, size) in frames {
    if current <= target {
      break;
    }
    if std::fs::remove_file(&path).is_ok() {
      current = current.saturating_sub(size);
    }
  }
}

/// Vide entièrement le cache disque.
pub fn clear_cache(dir: &std::path::Path) -> Result<(), String> {
  let version_dir = dir.join(format!("v{CACHE_VERSION}"));
  if version_dir.exists() {
    std::fs::remove_dir_all(&version_dir).map_err(|e| e.to_string())?;
  }
  Ok(())
}

/// Décompresse toutes les frames zstd du fichier et les concatène.
///
/// Une sauvegarde compte ~1 300 frames (dont une de 40 % du fichier) : elles sont décodées sur tous les cœurs, les
/// plus grosses d'abord, puis mises bout à bout. Si une frame ne se décode pas, la lecture d'un seul tenant
/// (`decompress_sequential`) reprend tout, avec sa reprise au repère zstd suivant.
pub fn decompress(file: &[u8]) -> Result<Vec<u8>, String> {
  let mut pos = find(file, &ZSTD_MAGIC, 0).ok_or("aucune donnée compressée : ce n'est pas une sauvegarde FM")?;
  // frames que la lecture d'un seul tenant décoderait si toutes se décodent
  let mut frames: Vec<(usize, usize)> = Vec::new();
  while pos < file.len() {
    if file[pos..].starts_with(&ZSTD_MAGIC) {
      if let Ok(size) = zstd::zstd_safe::find_frame_compressed_size(&file[pos..]) {
        frames.push((pos, size));
        pos += size;
        continue;
      }
    }
    match find(file, &ZSTD_MAGIC, pos + 1) {
      Some(next) => pos = next,
      None => break,
    }
  }
  let mut order: Vec<usize> = (0..frames.len()).collect();
  order.sort_by_key(|&i| std::cmp::Reverse(frames[i].1));
  let next = std::sync::atomic::AtomicUsize::new(0);
  let cache = cache_dir();
  let decoded: Vec<(usize, Option<Vec<u8>>)> = std::thread::scope(|s| {
    let handles: Vec<_> = (0..threads().min(frames.len()))
      .map(|_| {
        let cache = cache.clone();
        let order = &order;
        let next = &next;
        let frames = &frames;
        let file = file;
        s.spawn(move || {
          let mut done = Vec::new();
          while let Some(&i) = order.get(next.fetch_add(1, std::sync::atomic::Ordering::Relaxed)) {
            let (at, size) = frames[i];
            let compressed = &file[at..at + size];
            let hash = frame_hash(compressed);
            // Cache disque : si la frame a déjà été décompressée (mêmes octets compressés), on la recharge.
            if let Some(dir) = &cache {
              if let Some(buf) = read_cached_frame(dir, hash) {
                done.push((i, Some(buf)));
                continue;
              }
            }
            // une frame se décompresse en 3 à 4 fois sa taille
            let mut buf = Vec::with_capacity(size * 4);
            let ok = zstd::stream::copy_decode(compressed, &mut buf).is_ok();
            if ok {
              if let Some(dir) = &cache {
                write_cached_frame(dir, hash, &buf);
              }
            }
            done.push((i, ok.then_some(buf)));
          }
          done
        })
      })
      .collect();
    handles.into_iter().flat_map(|h| h.join().expect("décompression parallèle")).collect()
  });
  let mut parts: Vec<Option<Vec<u8>>> = (0..frames.len()).map(|_| None).collect();
  for (i, buf) in decoded {
    match buf {
      Some(buf) => parts[i] = Some(buf),
      None => return decompress_sequential(file),
    }
  }
  let mut out = Vec::with_capacity(parts.iter().flatten().map(Vec::len).sum());
  // chaque morceau est libéré dès sa copie
  for part in parts.into_iter().flatten() {
    out.extend_from_slice(&part);
  }
  if out.is_empty() {
    return Err("sauvegarde illisible (décompression)".into());
  }
  Ok(out)
}

/// Décompression d'un seul tenant : une frame illisible est sautée, la lecture reprend au repère zstd suivant.
fn decompress_sequential(file: &[u8]) -> Result<Vec<u8>, String> {
  // une sauvegarde se décompresse en environ 4 fois sa taille
  let mut out = Vec::with_capacity(file.len() * 9 / 2);
  let mut pos = find(file, &ZSTD_MAGIC, 0).ok_or("aucune donnée compressée : ce n'est pas une sauvegarde FM")?;
  while pos < file.len() {
    if file[pos..].starts_with(&ZSTD_MAGIC) {
      if let Ok(size) = zstd::zstd_safe::find_frame_compressed_size(&file[pos..]) {
        // directement à la suite de `out` : ni tampon par frame, ni recopie (1,3 Go pour une partie avancée)
        let before = out.len();
        if zstd::stream::copy_decode(&file[pos..pos + size], &mut out).is_ok() {
          pos += size;
          continue;
        }
        out.truncate(before);
      }
    }
    match find(file, &ZSTD_MAGIC, pos + 1) {
      Some(next) => pos = next,
      None => break,
    }
  }
  if out.is_empty() {
    return Err("sauvegarde illisible (décompression)".into());
  }
  Ok(out)
}

fn find(hay: &[u8], needle: &[u8], from: usize) -> Option<usize> {
  if from >= hay.len() {
    return None;
  }
  hay[from..].windows(needle.len()).position(|w| w == needle).map(|i| i + from)
}

/*
 * Lecture sur tous les cœurs. Les recherches de repères (blocs joueurs, fiches club, fiches de stats, compétitions)
 * parcourent toute la sauvegarde décompressée (plus de 1 Go) : on cherche en parallèle les positions où le motif est
 * reconnu (un test qui ne dépend que de la position), puis on les reprend dans l'ordre avec les mêmes sauts qu'un
 * parcours simple. Le résultat est identique à celui d'une lecture d'un seul tenant.
 */

fn threads() -> usize {
  std::thread::available_parallelism().map_or(4, |n| n.get()).max(1)
}

/// Positions de `range` où `pred` est vrai, dans l'ordre croissant, cherchées sur tous les cœurs.
fn par_find(range: std::ops::Range<usize>, pred: impl Fn(usize) -> bool + Sync) -> Vec<usize> {
  if range.is_empty() {
    return Vec::new();
  }
  let chunk = range.len().div_ceil(threads() * 4).max(1);
  std::thread::scope(|s| {
    let pred = &pred;
    let handles: Vec<_> = (range.start..range.end)
      .step_by(chunk)
      .map(|a| {
        let b = (a + chunk).min(range.end);
        s.spawn(move || (a..b).filter(|&p| pred(p)).collect::<Vec<_>>())
      })
      .collect();
    handles.into_iter().flat_map(|h| h.join().expect("recherche parallèle")).collect()
  })
}

/// Positions de départ (dans `range`) des occurrences de `key` où `pred` est vrai, croissantes, cherchées sur tous
/// les cœurs (memchr, SIMD). Le motif ne doit pas pouvoir chevaucher une autre occurrence de lui-même : la recherche
/// saute chaque occurrence trouvée.
fn par_find_key(
  d: &[u8], key: &[u8], range: std::ops::Range<usize>, pred: impl Fn(usize) -> bool + Sync,
) -> Vec<usize> {
  debug_assert!((1..key.len()).all(|s| key[s..] != key[..key.len() - s]), "motif chevauchant");
  let end = range.end.min((d.len() + 1).saturating_sub(key.len()));
  if range.start >= end {
    return Vec::new();
  }
  let chunk = (end - range.start).div_ceil(threads() * 4).max(1);
  let finder = memchr::memmem::Finder::new(key);
  std::thread::scope(|s| {
    let (finder, pred) = (&finder, &pred);
    let handles: Vec<_> = (range.start..end)
      .step_by(chunk)
      .map(|a| {
        let b = (a + chunk).min(end);
        // occurrences qui commencent dans [a, b)
        s.spawn(move || finder.find_iter(&d[a..b + key.len() - 1]).map(|i| a + i).filter(|&p| pred(p)).collect::<Vec<_>>())
      })
      .collect();
    handles.into_iter().flat_map(|h| h.join().expect("recherche parallèle")).collect()
  })
}

/// Positions (dans `range`) des octets valant `byte` où `pred` est vrai, croissantes, cherchées sur tous les cœurs
/// (memchr).
fn par_find_byte(d: &[u8], byte: u8, range: std::ops::Range<usize>, pred: impl Fn(usize) -> bool + Sync) -> Vec<usize> {
  let end = range.end.min(d.len());
  if range.start >= end {
    return Vec::new();
  }
  let chunk = (end - range.start).div_ceil(threads() * 4).max(1);
  std::thread::scope(|s| {
    let pred = &pred;
    let handles: Vec<_> = (range.start..end)
      .step_by(chunk)
      .map(|a| {
        let b = (a + chunk).min(end);
        s.spawn(move || memchr::memchr_iter(byte, &d[a..b]).map(|i| a + i).filter(|&p| pred(p)).collect::<Vec<_>>())
      })
      .collect();
    handles.into_iter().flat_map(|h| h.join().expect("recherche parallèle")).collect()
  })
}

/// `f` appliquée à chaque élément sur tous les cœurs, résultats dans l'ordre.
fn par_map<T: Sync, R: Send>(items: &[T], f: impl Fn(&T) -> R + Sync) -> Vec<R> {
  if items.is_empty() {
    return Vec::new();
  }
  let chunk = items.len().div_ceil(threads() * 4).max(1);
  std::thread::scope(|s| {
    let f = &f;
    let handles: Vec<_> = items.chunks(chunk).map(|c| s.spawn(move || c.iter().map(f).collect::<Vec<_>>())).collect();
    handles.into_iter().flat_map(|h| h.join().expect("calcul parallèle")).collect()
  })
}

/// Positions retenues par un parcours qui, après chaque position retenue `p`, reprend à `p + skip(p)` :
/// `found` = positions candidates croissantes, `skip` = None pour une candidate finalement écartée (reprise à `p + 1`).
fn take_skipping(found: &[usize], mut skip: impl FnMut(usize, usize) -> Option<usize>) -> Vec<usize> {
  let mut kept = Vec::new();
  let mut next = 0;
  for (k, &p) in found.iter().enumerate() {
    if p < next {
      continue;
    }
    if let Some(step) = skip(k, p) {
      kept.push(k);
      next = p + step;
    }
  }
  kept
}

/// Tables de noms : suites `[id u32][longueur u32][texte]` à id consécutifs depuis 0.
/// Dans l'ordre du fichier : prénoms, noms, noms d'usage.
fn name_tables(d: &[u8]) -> Vec<Vec<String>> {
  // Une entrée vide est admise en cours de table : la partie en place une après le nom du manager, avant les noms
  // créés en cours de partie (joueurs générés) ; s'arrêter là les laisserait sans nom.
  let entry = |p: usize, empty_ok: bool| -> Option<(u32, usize, usize)> {
    if p + 8 > d.len() {
      return None;
    }
    let len = u32_at(d, p + 4) as usize;
    if (len == 0 && !empty_ok) || len > 120 || p + 8 + len > d.len() {
      return None;
    }
    Some((u32_at(d, p), p + 8, len))
  };
  // suite qui commence à `p` (id 0, nom non vide) : nombre d'entrées et fin
  let chain = |p: usize| -> Option<(usize, usize)> {
    if u32_at(d, p) != 0 {
      return None;
    }
    let (_, start, len) = entry(p, false)?;
    let mut count = 1;
    let mut q = start + len;
    while let Some((id, s, l)) = entry(q, true) {
      if id as usize != count {
        break;
      }
      count += 1;
      q = s + l;
    }
    Some((count, q))
  };
  // Une table compte au moins 1 000 noms ; après une table, la recherche reprend à sa fin. Les débuts de suites sont
  // cherchés sur tous les cœurs par fenêtres successives (les tables sont vers 150 Mo sur 1,4 Go) jusqu'à la 3ᵉ table.
  const WINDOW: usize = 32 << 20;
  let stop = d.len().saturating_sub(16);
  let mut tables = Vec::new();
  let mut next = 0;
  let mut a = 0;
  while a < stop && tables.len() < 3 {
    let b = (a + WINDOW).min(stop);
    for p in par_find(a..b, |p| chain(p).is_some_and(|(count, _)| count >= 1000)) {
      if p < next || tables.len() >= 3 {
        continue;
      }
      let (count, q) = chain(p).expect("suite déjà lue");
      let mut names = Vec::with_capacity(count);
      let mut e = p;
      for _ in 0..count {
        let (_, s, l) = entry(e, true).expect("entrée déjà lue");
        names.push(String::from_utf8_lossy(&d[s..s + l]).into_owned());
        e = s + l;
      }
      tables.push(names);
      next = q;
    }
    a = b;
  }
  tables
}

/// Bloc joueur : 15 octets de postes (1-20), 54 valeurs (1-100), puis la valeur de transfert (u32, £) + 1 octet,
/// une date et une date vide.
fn is_block(d: &[u8], p: usize) -> bool {
  if p + 82 > d.len() || d[p + 81] != 0x07 || d[p + 78..p + 82] != EMPTY_DATE {
    return false;
  }
  d[p..p + 15].iter().all(|&v| (1..=20).contains(&v)) && d[p + 15..p + 69].iter().all(|&v| (1..=100).contains(&v))
}

/// Distance entre la fin d'un bloc et le repère de sa fiche : en général 1 à 3 Ko (`MARKER_NEAR`), mais plus
/// de 4 Ko pour certains joueurs (Yangel Herrera : 4,2 Ko), cherchés alors jusqu'à `MARKER_FAR`.
const MARKER_NEAR: usize = 4_000;
const MARKER_FAR: usize = 16_000;

/// Le 2ᵉ octet est un drapeau de 0 à 6 (Ada Arık : 2 ; ~8 % des fiches d'une partie avancée), le 4ᵉ varie
/// (Karsten Dewilde : 5, Camille Bodart : 4, Jean-Pascal Labrousse : 2, la plupart : 3), le 5ᵉ vaut 1 dans les
/// premières sauvegardes FM27, puis 2 ou 3 sur les joueurs générés ou les parties créées après mise à jour.
fn is_marker(d: &[u8], q: usize) -> bool {
  if q < 9 || !(d[q] <= 1 && d[q + 1] <= 6 && d[q + 2] == 0 && (1..=16).contains(&d[q + 3]) && (1..=16).contains(&d[q + 4]) && d[q + 6..q + 13].iter().all(|&v| v == 0)) {
    return false;
  }
  let birth = date_at(d, q - 9);
  (1..=366).contains(&birth.day) && (1900..=2200).contains(&birth.year)
}

/// Repère qui suit le nom et la date de naissance : `00 <drapeau> 00 <1..16> 01 <nation> 00×7`, avec sa fiche d'identité
/// (position du nom légal, voir `legal_name`).
/// Le même motif apparaît parfois ailleurs (Kubo : faux repère à 1,2 Ko, vrai à 6,1 Ko) : un repère sans nom légal
/// devant est ignoré. Au-delà de `MARKER_NEAR`, ou après un faux repère, la recherche s'arrête au bloc joueur
/// suivant : ce repère serait le sien.
/// Si deux blocs sont imbriqués, on privilégie le repère qui porte `id + 1` (`has_id_guard`).
fn next_marker(d: &[u8], from: usize, id: u32) -> Option<(usize, usize)> {
  let limit = d.len().saturating_sub(16);
  let near = (from + MARKER_NEAR).min(limit);
  let mut rejected = false;
  let mut fallback = None;
  for q in from..(from + MARKER_FAR).min(limit) {
    if (q >= near || rejected) && is_block(d, q) {
      return fallback;
    }
    if is_marker(d, q) {
      match legal_name(d, q) {
        Some(lp) => {
          if id == NONE || has_id_guard(d, id, q) {
            return Some((q, lp));
          }
          if fallback.is_none() {
            fallback = Some((q, lp));
          }
        }
        None => rejected = true,
      }
    }
  }
  fallback
}

/// Position du nom légal avant le repère `m` :
/// `[prénom u32][0][nom u32][0][nom d'usage u32][0][longueur u32][nom légal][jour u16][année u16][5 octets] repère`.
fn legal_name(d: &[u8], m: usize) -> Option<usize> {
  (0..=120usize).map(|k| (k, m.wrapping_sub(13 + k))).find_map(|(k, lp)| {
    (lp >= 16 && lp < d.len() && u32_at(d, lp) as usize == k && d[lp - 1] == 0 && d[lp - 6] == 0 && d[lp - 11] == 0)
      .then_some(lp)
  })
}

/// Entrée de 29 octets glissée entre l'en-tête d'un contrat et sa fin : `07 [u32][u32][u32][date][date][u32][u32]`
/// (apparaît en cours de partie, des dizaines par joueur en 2029).
fn is_contract_entry(d: &[u8], e: usize) -> bool {
  e + 29 <= d.len() && d[e] == 7 && d[e + 16] == 7 && d[e + 20] == 7
}

/// Début de l'en-tête du contrat qui finit par l'ancre `q` : `FF×8 [fin][début][? ? ? drapeaux] 00×7`, puis les
/// entrées de 29 octets (`is_contract_entry`), puis `00 [date][u32] 00 ??×10` et l'ancre. Sans entrée, la fin est à q − 38.
fn contract_header(d: &[u8], q: usize) -> usize {
  let mut e = q - 49;
  while e >= 29 && is_contract_entry(d, e) {
    e -= 29;
  }
  e + 29 - 18
}

/// Contrats : `[date, en général vide 01 00 6C 07] ?? [joueur + 1 u32][équipe u32] 00×4 [salaire u32] 01 ?? 00`.
/// L'avant-dernier octet vaut `0B` pour les contrats de la base de départ, `00` pour ceux signés en cours de partie
/// (et les prêts) : l'identifiant du joueur (+ 1, comme les fiches de stats) sert alors de garde-fou.
/// Fin et début de contrat dans l'en-tête (`contract_header`) ; sans date de début, c'est une offre non signée
/// (Ada Arık : Trabzonspor), ignorée.
fn contracts_between(d: &[u8], from: usize, to: usize, player: u32) -> Vec<Contract> {
  let mut out = Vec::new();
  let to = to.min(d.len().saturating_sub(24));
  for q in from.max(64)..to {
    // la date en tête est vide, sauf après une prolongation (Héctor Fort : 2029) : l'identifiant du joueur suffit alors
    let dated = match player {
      NONE => d[q..q + 4] == EMPTY_DATE,
      id => d[q + 3] == 7 && u32_at(d, q + 5) == id.wrapping_add(1),
    };
    if dated
      && d[q + 13..q + 17] == [0, 0, 0, 0]
      && d[q + 21] == 1
      && matches!(d[q + 22], 0 | 11)
      && d[q + 23] == 0
    {
      let h = contract_header(d, q);
      if d[h + 4..h + 8] == EMPTY_DATE {
        continue;
      }
      let end = date_at(d, h);
      let end = (end.year > 1900 && end.day >= 1 && end.day <= 366).then_some(end);
      out.push(Contract { team: u32_at(d, q + 9), start: date_at(d, h + 4), end, wage: u32_at(d, q + 17) });
    }
  }
  out
}

/// CA et PA : u16 (1-200) à bloc−24 et bloc−22. Repérés sur toute la base : le CA suit la moyenne des attributs
/// (corrélation 0,92), CA ≤ PA pour tous les joueurs (Mbappé 194/197, Yamal 195/195, Bellingham 188/188).
const CA_OFFSET: usize = 24;
const PA_OFFSET: usize = 22;

/// Capacité (CA ou PA) lue `back` octets avant le bloc, 0 si hors de 1-200.
fn ability_at(d: &[u8], block: usize, back: usize) -> u8 {
  if block < back {
    return 0;
  }
  let v = u16::from_le_bytes([d[block - back], d[block - back + 1]]);
  if (1..=200).contains(&v) { v as u8 } else { 0 }
}

fn parse_players(d: &[u8], names: &[Vec<String>]) -> Vec<RawPlayer> {
  let name_of = |t: usize, id: u32| names.get(t).and_then(|n| n.get(id as usize)).cloned();
  // blocs et repère de leur fiche cherchés en parallèle, puis repris dans l'ordre : un bloc avec fiche fait sauter
  // ses 69 octets, un bloc sans fiche est ignoré.
  // Un bloc finit par une date vide (`is_block`) : on saute de date vide en date vide.
  let blocks: Vec<usize> = par_find_key(d, &EMPTY_DATE, 8 + 78..d.len().saturating_sub(100) + 78, |h| is_block(d, h - 78))
    .into_iter()
    .map(|h| h - 78)
    .collect();
  let id_of = |p: usize| if p >= 43 { u32_at(d, p - 43) } else { NONE };
  let markers = par_map(&blocks, |&p| next_marker(d, p + 69, id_of(p)));
  let kept = take_skipping(&blocks, |k, _| markers[k].map(|_| 69));
  let mut found = par_map(&kept, |&k| {
    let p = blocks[k];
    let (m, lp) = markers[k].unwrap();
    let first = name_of(0, u32_at(d, lp - 15)).unwrap_or_default();
    let last = name_of(1, u32_at(d, lp - 10)).unwrap_or_default();
    let common = u32_at(d, lp - 5);
    let name = match (common != NONE).then(|| name_of(2, common)).flatten() {
      Some(n) => n,
      None => format!("{first} {last}").trim().to_string(),
    };
    RawPlayer {
      id: id_of(p),
      block: p,
      marker: m,
      name,
      first_name: first,
      last_name: last,
      birth: date_at(d, m - 9),
      nation: u32::from(d[m + 5]),
      positions: d[p..p + 15].to_vec(),
      values: d[p + 15..p + 69].to_vec(),
      value: Some(u32_at(d, p + 69)).filter(|&v| v != NONE && v != VALUE_PLACEHOLDER),
      ca: ability_at(d, p, CA_OFFSET),
      pa: ability_at(d, p, PA_OFFSET),
      team: u32_at(d, p - 8),
      contracts: Vec::new(),
    }
  });
  // contrats : entre le bloc et la fiche suivante
  let spans: Vec<(usize, usize, u32)> = (0..found.len())
    .map(|i| (found[i].block + 69, found.get(i + 1).map_or(found[i].marker + 4000, |n| n.block), found[i].id))
    .collect();
  for (p, contracts) in found.iter_mut().zip(par_map(&spans, |&(from, to, id)| contracts_between(d, from, to, id))) {
    p.contracts = contracts;
  }
  unique_identities(d, found)
}

/// La fiche d'identité porte l'identifiant du joueur + 1, en général 75 à 400 octets avant le repère.
const ID_GUARD: usize = 500;

fn has_id_guard(d: &[u8], id: u32, marker: usize) -> bool {
  let key = id.wrapping_add(1).to_le_bytes();
  (marker.saturating_sub(ID_GUARD)..marker).any(|q| d[q..q + 4] == key)
}

/// Une fiche d'identité n'appartient qu'à un bloc. Certains blocs n'ont pas de fiche à la suite :
/// leur recherche s'arrête sur la fiche d'un bloc suivant. On garde le bloc dont l'identifiant est dans la fiche,
/// à défaut le dernier (le plus proche) ; les autres sont écartés, faute de nom.
fn unique_identities(d: &[u8], found: Vec<RawPlayer>) -> Vec<RawPlayer> {
  let mut owner: HashMap<usize, usize> = HashMap::new();
  for (i, p) in found.iter().enumerate() {
    owner
      .entry(p.marker)
      .and_modify(|o| {
        if !has_id_guard(d, found[*o].id, p.marker) || has_id_guard(d, p.id, p.marker) {
          *o = i;
        }
      })
      .or_insert(i);
  }
  found.into_iter().enumerate().filter(|(i, p)| owner[&p.marker] == *i).map(|(_, p)| p).collect()
}

/// Bloc des 16 dernières notes d'une fiche de stats : `10`, 16 emplacements de 3 octets (vides `00 00 00` en tête,
/// puis `[note×10][compétition][saison]`, saison 06 en 2026, 07 en 2027…), `01`, puis l'identifiant de la fiche suivante.
fn is_rating_block(d: &[u8], t: usize) -> bool {
  if t + 54 > d.len() || d[t] != 0x10 || d[t + 49] != 1 {
    return false;
  }
  let mut started = false;
  for s in 0..16 {
    let a = t + 1 + s * 3;
    if d[a] == 0 && d[a + 1] == 0 && d[a + 2] == 0 {
      if started {
        return false;
      }
      continue;
    }
    if !(4..=12).contains(&d[a + 2]) || !(10..=100).contains(&d[a]) {
      return false;
    }
    started = true;
  }
  true
}

/// Résumé de la saison juste avant un bloc de notes : entrées de 8 octets
/// `02 [somme des notes×10 u16] [?] [matchs] [?] [?] [matchs]`, une par compétition. Renvoie (somme, matchs).
fn season_summary(d: &[u8], t: usize) -> (u32, u32) {
  let (mut sum, mut apps) = (0u32, 0u32);
  let mut q = t;
  while q >= 8 && d[q - 8] == 2 {
    let s = u32::from(u16_at(d, q - 7));
    let n = u32::from(d[q - 4]);
    if n == 0 || n > 80 || s < n * 10 || s > n * 100 {
      break;
    }
    sum += s;
    apps += n;
    q -= 8;
  }
  (sum, apps)
}

/// Stats de la saison en cours, toutes compétitions (emplacement « total » d'une fiche de stats).
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct SeasonStats {
  /// Somme des notes×10 et matchs notés.
  pub rating_sum: u32,
  pub rated: u32,
  pub minutes: u16,
  pub starts: u8,
  pub subs: u8,
  pub goals: u8,
  pub assists: u8,
  /// Titres d'homme du match.
  pub pom: u8,
  pub passes: u16,
  pub passes_done: u16,
  pub tackles: u16,
  pub tackles_won: u16,
  pub dribbles: u16,
  pub shots: u16,
  pub shots_on_target: u16,
  /// Buts et passes décisives attendus ×100.
  pub xg: u16,
  pub xa: u16,
  pub fouls: u16,
  pub fouled: u16,
  /// Duels aériens disputés et gagnés.
  pub aerials: u16,
  pub aerials_won: u16,
  pub offsides: u16,
  pub crosses: u16,
  pub crosses_done: u16,
  /// Gardiens : arrêts et buts encaissés.
  pub saves: u8,
  pub conceded: u8,
  pub key_passes: u16,
  pub pressures_completed: u16,
  /// Buts attendus hors penalties ×100.
  pub np_xg: u16,
}

/// Emplacement de stats `01 07` puis, après ces deux octets : somme des notes×10 u16, minutes u16, titularisations,
/// entrées, matchs notés, buts, passes D (u8), homme du match (+12), puis des u16 : passes tentées (+25) et réussies (+27),
/// tacles tentés (+29) et gagnés (+31), dribbles (+37), tirs (+43) et cadrés (+45), xG×100 (+89), xA×100 (+91),
/// key passes (+71), pressures completed (+121) et NP-xG×100 (+125) (ces trois derniers recoupés avec fmsave).
/// Établi sur 21 joueurs d'une capture du jeu ; Σ xG = Σ buts à 0,3 % près sur toute la base.
///
/// Sans capture de référence, par profil par poste et équilibres sur toute la base : fautes commises (+39) et subies (+41)
/// (sommes égales à 0,1 % près), duels aériens disputés (+33) et gagnés (+35) (défenseurs centraux 65 %, attaquants 32 %),
/// hors-jeu (+47, attaquants), centres tentés (+129) et réussis (+131) (ailiers, latéraux), et pour les gardiens (u8)
/// buts encaissés (+9) et arrêts (+61) (Σ arrêts ≈ Σ tirs cadrés − Σ buts).
const SLOT_LEN: usize = 155;

fn read_slot(d: &[u8], s: usize) -> SeasonStats {
  let b = s + 2;
  SeasonStats {
    rating_sum: u32::from(u16_at(d, b)),
    rated: u32::from(d[b + 6]),
    minutes: u16_at(d, b + 2),
    starts: d[b + 4],
    subs: d[b + 5],
    goals: d[b + 7],
    assists: d[b + 8],
    pom: d[b + 12],
    passes: u16_at(d, b + 25),
    passes_done: u16_at(d, b + 27),
    tackles: u16_at(d, b + 29),
    tackles_won: u16_at(d, b + 31),
    dribbles: u16_at(d, b + 37),
    shots: u16_at(d, b + 43),
    shots_on_target: u16_at(d, b + 45),
    xg: u16_at(d, b + 89),
    xa: u16_at(d, b + 91),
    fouls: u16_at(d, b + 39),
    fouled: u16_at(d, b + 41),
    aerials: u16_at(d, b + 33),
    aerials_won: u16_at(d, b + 35),
    offsides: u16_at(d, b + 47),
    crosses: u16_at(d, b + 129),
    crosses_done: u16_at(d, b + 131),
    saves: d[b + 61],
    conceded: d[b + 9],
    key_passes: u16_at(d, b + 71),
    pressures_completed: u16_at(d, b + 121),
    np_xg: u16_at(d, b + 125),
  }
}

/// Emplacement « total de la saison » d'une fiche (entre `from` et `to`).
///
/// Une fiche aligne des emplacements `01 07` de ~155 octets : un par compétition, puis le total, parfois suivis d'autres
/// (sélection, saison passée…), et parfois glissés entre les compétitions. Le total est le premier emplacement égal
/// (somme des notes, minutes, titularisations, entrées) à la somme de certains des emplacements qui le précèdent ;
/// une fiche à un seul emplacement est son propre total.
fn season_total(d: &[u8], from: usize, to: usize) -> Option<SeasonStats> {
  let mut slots: Vec<usize> = Vec::new();
  let mut j = from;
  while j + 2 + SLOT_LEN <= to.min(d.len()) {
    // les autres `01 07` sont des données : un emplacement fait au moins 150 octets
    if d[j] == 1 && d[j + 1] == 7 && slots.last().map_or(true, |&l| j - l >= 150) {
      slots.push(j);
    }
    j += 1;
  }
  let key = |s: usize| [u32::from(u16_at(d, s + 2)), u32::from(u16_at(d, s + 4)), u32::from(d[s + 6]), u32::from(d[s + 7])];
  // au plus 10 emplacements avant le total (2^10 sommes à essayer)
  for t in 1..slots.len().min(11) {
    let kt = key(slots[t]);
    if kt[1] == 0 {
      continue;
    }
    let keys: Vec<[u32; 4]> = slots[..t].iter().map(|&s| key(s)).collect();
    for mask in 1u32..(1 << t) {
      let mut acc = [0u32; 4];
      for (i, k) in keys.iter().enumerate() {
        if mask & (1 << i) != 0 {
          for (a, v) in acc.iter_mut().zip(k) {
            *a += v;
          }
        }
      }
      if acc == kt {
        return Some(read_slot(d, slots[t]));
      }
    }
  }
  match slots.as_slice() {
    [only] if u16_at(d, only + 4) > 0 => Some(read_slot(d, *only)),
    _ => None,
  }
}

/// Stats de la saison par identifiant interne.
/// Les fiches de stats se suivent par identifiant ; chaque bloc de notes est suivi de `01` et de l'identifiant de la fiche
/// d'après. La fiche du joueur X suit le repère « bloc, 01, X+1 » jusqu'au bloc de notes suivant (établi sur 21 joueurs
/// d'une partie). Sans emplacement total reconnu, seule la note vient du résumé placé avant le bloc suivant.
fn season_stats(d: &[u8]) -> HashMap<u32, SeasonStats> {
  // blocs de notes cherchés sur tous les cœurs, repris dans l'ordre (un bloc retenu fait sauter 50 octets)
  let found = par_find_byte(d, 0x10, 0..d.len().saturating_sub(53), |t| d[t + 49] == 1 && is_rating_block(d, t));
  let blocks: Vec<(usize, u32)> =
    take_skipping(&found, |_, _| Some(50)).into_iter().map(|k| (found[k], u32_at(d, found[k] + 50))).collect();
  let pairs: Vec<((usize, u32), (usize, u32))> = blocks.windows(2).map(|w| (w[0], w[1])).collect();
  let all = par_map(&pairs, |&((ta, na), (tb, _))| {
    // deux fiches voisines (les identifiants ne sont pas toujours croissants : seule la distance compte)
    if tb - ta > 40_000 || na == 0 {
      return None;
    }
    Some(season_total(d, ta + 54, tb).unwrap_or_else(|| {
      let (rating_sum, rated) = season_summary(d, tb);
      SeasonStats { rating_sum, rated, ..Default::default() }
    }))
  });
  let mut out: HashMap<u32, SeasonStats> = HashMap::new();
  for (((_, na), _), stats) in pairs.into_iter().zip(all) {
    let Some(stats) = stats else { continue };
    let entry = out.entry(na - 1).or_default();
    if entry.rated == 0 && entry.minutes == 0 {
      *entry = stats;
    }
  }
  out
}

/// Distance maximale entre une fiche club et sa liste d'équipes.
const TEAM_LIST_MAX: usize = 60_000;

/// Borne des identifiants de nation (249 au plus dans `FM_NATIONS`, src/domain/fmSave.ts).
const MAX_NATION: u32 = 400;

/// Fiches club : `[id u32][uid u32][uid u32][0][nation u32][FFFFFFFF][nation][nation][u32][? ? ? 10 ? ?][nom][nom court]`,
/// puis plus loin `00 FF 00 n` suivi des n équipes du club.
fn parse_clubs(d: &[u8]) -> Vec<RawClub> {
  // fiche reconnue à la position `i` : longueur de son nom
  let club_at = |i: usize| -> Option<usize> {
    // les octets autour du 0x10 sont des drapeaux (variables). Le 0x10 lui-même porte des bits de drapeau :
    // 0x11 (Blackburn), 0x12 (Manchester United, Milan, Naples), 0x14 (Marseille, Francfort)… ~320 clubs ;
    // il vaut 0 pour les équipes B inscrites comme clubs (Atlético B, Benfica B, Stuttgart II).
    // Les autres valeurs ne donnent que des noms illisibles (écartés plus bas).
    let nation = |o: usize| u32_at(d, i + o);
    if !(d[i + 36] == 0 || (0x10..0x20).contains(&d[i + 36]))
      || u32_at(d, i + 4) != u32_at(d, i + 8)
      || d[i + 12] != 0
      || u32_at(d, i + 17) != NONE
      // nation du championnat (@13) et du club (@21, @25) : elles diffèrent pour un club gallois en Angleterre
      // (Swansea), canadien en MLS (Montréal) ; @13 est vide pour un club hors championnat (Augnablik)
      || (nation(13) >= MAX_NATION && nation(13) != NONE)
      || nation(21) >= MAX_NATION
      || nation(25) >= MAX_NATION
      || (nation(13) != nation(25) && nation(21) != nation(25) && nation(13) != NONE)
    {
      return None;
    }
    let len = u32_at(d, i + 39) as usize;
    if len == 0 || len > 120 || i + 47 + len > d.len() {
      return None;
    }
    // nom lisible : UTF-8 valide, sans caractère de contrôle
    if std::str::from_utf8(&d[i + 43..i + 43 + len]).map_or(true, |s| s.chars().any(char::is_control)) {
      return None;
    }
    Some(len)
  };
  // fiches cherchées sur tous les cœurs, puis reprises dans l'ordre : une fiche retenue fait sauter son nom
  // une fiche porte FFFFFFFF à +17 : on saute d'octet FF en octet FF
  let found: Vec<usize> = par_find_byte(d, 0xff, 17..d.len().saturating_sub(64) + 17, |q| club_at(q - 17).is_some())
    .into_iter()
    .map(|q| q - 17)
    .collect();
  let mut clubs: Vec<(usize, RawClub)> = Vec::new();
  for k in take_skipping(&found, |_, i| club_at(i).map(|len| 43 + len)) {
    let i = found[k];
    let len = club_at(i).unwrap();
    let len2 = u32_at(d, i + 43 + len) as usize;
    let short = if len2 <= 120 && i + 47 + len + len2 <= d.len() {
      String::from_utf8_lossy(&d[i + 47 + len..i + 47 + len + len2]).into_owned()
    } else {
      String::new()
    };
    let club = RawClub {
      id: u32_at(d, i),
      name: String::from_utf8_lossy(&d[i + 43..i + 43 + len]).into_owned(),
      short_name: short,
      nation: if u32_at(d, i + 13) == NONE { u32_at(d, i + 25) } else { u32_at(d, i + 13) },
      teams: Vec::new(),
      women: false,
    };
    clubs.push((i, club));
  }
  let lists = par_map(&(0..clubs.len()).collect::<Vec<_>>(), |&k| {
    let start = clubs[k].0 + 43;
    // la liste suit la fiche de 1 à 36 Ko (Manchester United) ; la fiche club suivante borne la recherche
    let end = clubs.get(k + 1).map_or(start + TEAM_LIST_MAX, |c| c.0).min(start + TEAM_LIST_MAX).min(d.len() - 8);
    // `00 FF 00 n` pour un club masculin, `00 FF 01 n` pour une section féminine (~2 700 fiches, joueuses
    // uniquement). La première liste trouvée est la bonne : une soixantaine de sections féminines (Angel City,
    // Borussia Dortmund…) sont suivies d'une liste `00` d'équipes masculines sans rapport.
    (start..end).find_map(|q| {
      if d[q] != 0 || d[q + 1] != 255 || d[q + 2] > 1 {
        return None;
      }
      let n = d[q + 3] as usize;
      if !(1..=12).contains(&n) || q + 4 + n * 4 > d.len() {
        return None;
      }
      let teams: Vec<u32> = (0..n).map(|t| u32_at(d, q + 4 + t * 4)).collect();
      // une fausse liste `00 FF 01 01 [0]` précède parfois la vraie (U.S. Lecce)
      teams.iter().all(|&t| t > 0 && t < 1_000_000).then_some((teams, d[q + 2] == 1))
    })
  });
  clubs
    .into_iter()
    .zip(lists)
    .map(|((_, mut club), list)| {
      if let Some((teams, women)) = list {
        club.teams = teams;
        club.women = women;
      }
      club
    })
    .collect()
}

/// Championnat : nom du fichier de règles (« eng_prem », « esp_second_b_group »…), nation de ses clubs, nom complet
/// et nom court tels que le jeu les affiche (« Premier League », « Sky Bet Championship » / « EFL Championship » ;
/// vides si aucun match du championnat n'est dans la sauvegarde, voir `match_competitions`).
/// Une même règle sert à chaque groupe d'une division à poules (un objet par groupe).
pub struct League {
  name: String,
  nation: u32,
  full_name: String,
  short_name: String,
}

/// Fiche de match, après le nom court de la compétition : `02 FF×22 00×8 02`.
const MATCH_KEY: [u8; 31] = {
  let mut k = [0u8; 31];
  let mut i = 0;
  while i < 22 {
    k[i] = 0xff;
    i += 1;
  }
  k[30] = 2;
  k
};

/// Texte `[u32 longueur][texte]` qui finit à `end` (longueur de 1 à `max`), lisible.
fn text_ending_at(d: &[u8], end: usize, max: usize) -> Option<(usize, String)> {
  (1..=max.min(end.saturating_sub(4))).find_map(|len| {
    let start = end - len;
    if u32_at(d, start - 4) as usize != len {
      return None;
    }
    let s = std::str::from_utf8(&d[start..end]).ok()?;
    (!s.chars().any(char::is_control)).then(|| (start - 4, s.to_string()))
  })
}

/// Match du calendrier : noms de la compétition, équipe à l'extérieur.
struct Fixture {
  name: String,
  short: String,
  away: u32,
}

/// Matchs à venir de la sauvegarde, par équipe à domicile : `[nom][nom court] 02 FF×22 00×8 02 [u32][u32][stade]
/// 03 02 [équipe à domicile u32] 02 [u32] 00 00 01 [u32][u32] 00 03 02 [équipe à l'extérieur u32]`.
fn match_competitions(d: &[u8]) -> HashMap<u32, Vec<Fixture>> {
  // la clé ne peut pas chevaucher une autre occurrence d'elle-même : toutes ses positions sont des fiches à examiner
  let found = par_find_key(d, &MATCH_KEY, 0..d.len(), |_| true);
  let fixtures = par_map(&found, |&m| {
    if m < 16 || d[m - 1] != 2 || m + 60 > d.len() {
      return None;
    }
    let (s, short) = text_ending_at(d, m - 1, 60)?;
    let (_, name) = text_ending_at(d, s, 100)?;
    let stadium = m + 39;
    let len = u32_at(d, stadium) as usize;
    let t = stadium + 4 + len;
    if len > 120 || t + 29 > d.len() || d[t..t + 2] != [3, 2] || d[t + 23..t + 25] != [3, 2] {
      return None;
    }
    Some((u32_at(d, t + 2), Fixture { name, short, away: u32_at(d, t + 25) }))
  });
  let mut out: HashMap<u32, Vec<Fixture>> = HashMap::new();
  for (home, fixture) in fixtures.into_iter().flatten() {
    out.entry(home).or_default().push(fixture);
  }
  out
}

/// Mots des noms de coupes et de matchs amicaux (avant le début d'un championnat, ses équipes ne jouent qu'eux).
const CUP_WORDS: [&str; 10] = ["friendly", "cup", "copa", "coupe", "coppa", "pokal", "bikar", "beker", "taça", "kupa"];

/// Nom complet et nom court d'un championnat : la compétition des matchs entre deux équipes de la liste qui en réunit
/// le plus à domicile, s'il y en a au moins la moitié et que ce n'est pas une coupe (`CUP_WORDS`).
fn league_title(teams: &[u32], matches: &HashMap<u32, Vec<Fixture>>) -> Option<(String, String)> {
  let set: HashSet<u32> = teams.iter().copied().collect();
  let mut by_name: HashMap<(&str, &str), HashSet<u32>> = HashMap::new();
  for t in teams {
    for m in matches.get(t).into_iter().flatten() {
      let lower = m.name.to_lowercase();
      if set.contains(&m.away) && !CUP_WORDS.iter().any(|w| lower.contains(w)) {
        by_name.entry((&m.name, &m.short)).or_default().insert(*t);
      }
    }
  }
  let ((name, short), hosts) = by_name.into_iter().max_by(|a, b| a.1.len().cmp(&b.1.len()).then_with(|| b.0.cmp(&a.0)))?;
  (hosts.len() * 2 >= teams.len()).then(|| (name.to_string(), short.to_string()))
}

/// Clé du fichier de règles d'une compétition : « file » à l'envers, chaîne `01 1A [u32 longueur][texte]`.
const RULES_KEY: [u8; 6] = *b"elif\x01\x1a";
/// Format détaillé (Premier League, Liga…) : `tDdE 01 20` + 8 octets, puis `01 AD 00 00 00 [u32 n]`.
const DETAILED_KEY: [u8; 6] = *b"tDdE\x01\x20";
/// Distance maximale entre le nom de règle et `tDdE` (format détaillé) ou la liste (format simple).
const RULES_DETAILED_MAX: usize = 200;
const RULES_SIMPLE_MAX: usize = 600;
/// Les entrées du format détaillé (~460 octets chacune) tiennent dans cette distance pour un championnat.
const DETAILED_SPAN: usize = 200_000;
const COMPETITION_MAX_TEAMS: usize = 400;

/// Équipes d'une compétition dont le nom de règle finit à `s`. Deux formats :
/// - détaillé : `tDdE 01 20` + 8 octets, `01 AD 00 00 00 [u32 n]`, puis n entrées de taille variable commençant par
///   `00 [équipe u32] 00 [u32] FF FF`, le u32 valant FFFFFFFF avant le premier match puis une équipe ; une coupe dépasse souvent `DETAILED_SPAN` (liste incomplète : écartée) ;
/// - simple : `01 [u32 n]` puis n × `00 [équipe u32]`, ~142 octets après le nom (107 pour une coupe, 153 à 362 sinon),
///   la moitié des équipes au moins étant connues (`known`).
fn competition_teams(d: &[u8], s: usize, known: &HashMap<u32, usize>) -> Option<Vec<u32>> {
  let window = &d[s..(s + RULES_DETAILED_MAX + DETAILED_KEY.len()).min(d.len())];
  if let Some(t) = window.windows(DETAILED_KEY.len()).position(|w| w == DETAILED_KEY) {
    let h = s + t + DETAILED_KEY.len() + 8;
    if h + 9 <= d.len() && d[h..h + 5] == [1, 0xad, 0, 0, 0] {
      let n = u32_at(d, h + 5) as usize;
      if n == 0 || n > COMPETITION_MAX_TEAMS {
        return None;
      }
      let mut teams = Vec::with_capacity(n);
      let mut q = h + 9;
      let limit = (q + DETAILED_SPAN).min(d.len().saturating_sub(12));
      while teams.len() < n && q < limit {
        // `00 [équipe] 00 [u32] FF FF` : le u32 vaut FFFFFFFF avant le premier match, puis une équipe
        // (un adversaire) une fois la saison commencée
        let other = u32_at(d, q + 6);
        if d[q] == 0 && d[q + 5] == 0 && d[q + 10..q + 12] == [0xff; 2] && (other == NONE || known.contains_key(&other)) {
          let team = u32_at(d, q + 1);
          if team < 1_000_000 {
            teams.push(team);
            q += 12;
            continue;
          }
        }
        q += 1;
      }
      return (teams.len() == n).then_some(teams);
    }
  }
  let end = (s + RULES_SIMPLE_MAX).min(d.len().saturating_sub(5));
  (s..end).find_map(|q| {
    if d[q] != 1 {
      return None;
    }
    let n = u32_at(d, q + 1) as usize;
    if !(2..=COMPETITION_MAX_TEAMS).contains(&n) || q + 5 + n * 5 > d.len() {
      return None;
    }
    let mut teams = Vec::with_capacity(n);
    for i in 0..n {
      let e = q + 5 + i * 5;
      let team = u32_at(d, e + 1);
      if d[e] != 0 || team >= 1_000_000 {
        return None;
      }
      teams.push(team);
    }
    (teams.iter().filter(|t| known.contains_key(t)).count() * 2 >= n).then_some(teams)
  })
}

/// Préfixes qui ne sont pas une nation : compétitions continentales et mondiales (Ligue des champions,
/// Libertadores…), compétitions féminines (« wmn_eng_wsl »).
const NOT_NATION: [&str; 8] = ["eur", "afr", "asi", "sam", "nam", "oce", "int", "wmn"];
/// Mots d'une règle qui n'est pas un championnat d'équipes premières : coupes, supercoupes, barrages, matchs de gala,
/// équipes réserves, de jeunes ou féminines.
const NOT_LEAGUE: [&str; 18] = [
  "cup", "copa", "charity", "trophy", "shield", "playoff", "champs", "stars", "interport", "toto", "youth", "res",
  "reserve", "reserves", "future", "intermediate", "wmn", "comp",
];

/// Règle d'un championnat national : `[nation sur 3 lettres]_…`, sans mot de coupe ni catégorie de jeunes (u19…).
/// Les nombres seuls sont permis (« fra_national_2_region », « aut_first_16_teams ») : les championnats de jeunes
/// nommés ainsi (« ukr_19 ») n'ont pas d'équipes A et sont écartés par `parse_leagues`.
fn is_league_rule(name: &str) -> bool {
  let mut words = name.split('_');
  let Some(nation) = words.next() else { return false };
  // coupe régionale du Nordeste (« bra_north_east_regional_champ ») : les clubs de Série D y prendraient le pas sur
  // leur championnat d'État
  if nation.len() != 3 || !nation.bytes().all(|b| b.is_ascii_lowercase()) || NOT_NATION.contains(&nation) || name.contains("regional_champ") {
    return false;
  }
  words.all(|w| {
    let youth = w.strip_prefix('u').is_some_and(|age| !age.is_empty() && age.bytes().all(|b| b.is_ascii_digit()));
    !youth && !NOT_LEAGUE.contains(&w)
  })
}

/// Championnat secondaire d'un club qui en joue deux (championnats d'État brésiliens).
fn is_side_league(name: &str) -> bool {
  name.split('_').any(|w| w == "state")
}

/// Championnat de chaque club (par index dans `clubs`) : celui qui contient son équipe A.
///
/// Les compétitions sont repérées par leur fichier de règles (`RULES_KEY`, ~720 noms : championnats, coupes, jeunes,
/// féminines, continentales). Le nom apparaît aussi dans un catalogue et un en-tête sans liste d'équipes ; seuls les
/// objets de compétition donnent une liste (`competition_teams`). Un championnat garde au moins `MIN_TEAMS` équipes,
/// en majorité des équipes A de clubs masculins (les championnats réserves sont écartés). Un club présent dans
/// plusieurs championnats prend le principal (`is_side_league`), puis le plus grand.
fn parse_leagues(d: &[u8], clubs: &[RawClub]) -> (Vec<League>, Vec<Option<usize>>) {
  const MIN_TEAMS: usize = 6;
  // équipe → (club, rang de l'équipe dans le club)
  let mut owner: HashMap<u32, usize> = HashMap::new();
  let mut first_of: HashMap<u32, usize> = HashMap::new();
  for (i, c) in clubs.iter().enumerate() {
    for &t in &c.teams {
      owner.entry(t).or_insert(i);
    }
    if let (Some(&t), false) = (c.teams.first(), c.women) {
      first_of.entry(t).or_insert(i);
    }
  }
  let mut leagues: Vec<(League, Vec<u32>)> = Vec::new();
  let mut seen: HashSet<(String, Vec<u32>)> = HashSet::new();
  // noms de règles et listes d'équipes lus sur tous les cœurs, retenus ensuite dans l'ordre du fichier
  let found = par_find_key(d, &RULES_KEY, 0..d.len().saturating_sub(9), |_| true);
  let rules = par_map(&found, |&k| {
    let len = u32_at(d, k + 6) as usize;
    if !(3..=80).contains(&len) || k + 10 + len > d.len() {
      return None;
    }
    let name = std::str::from_utf8(&d[k + 10..k + 10 + len]).ok()?;
    if !is_league_rule(name) {
      return None;
    }
    Some((name, competition_teams(d, k + 10 + len, &owner)?))
  });
  for (name, teams) in rules.into_iter().flatten() {
    let firsts: Vec<usize> = teams.iter().filter_map(|t| first_of.get(t).copied()).collect();
    if teams.len() < MIN_TEAMS || firsts.len() * 2 < teams.len() {
      continue;
    }
    let mut sorted = teams.clone();
    sorted.sort_unstable();
    if !seen.insert((name.to_string(), sorted)) {
      continue;
    }
    // nation majoritaire des clubs
    let mut nations: HashMap<u32, usize> = HashMap::new();
    for &c in &firsts {
      *nations.entry(clubs[c].nation).or_default() += 1;
    }
    let nation = nations.into_iter().max_by_key(|&(n, count)| (count, std::cmp::Reverse(n))).map_or(0, |(n, _)| n);
    let league = League { name: name.to_string(), nation, full_name: String::new(), short_name: String::new() };
    leagues.push((league, teams));
  }
  // championnat principal d'abord, puis le plus grand ; à égalité, le premier du fichier
  let rank = |l: usize| (!is_side_league(&leagues[l].0.name), leagues[l].1.len());
  let mut of_club: Vec<Option<usize>> = vec![None; clubs.len()];
  for (l, (league, teams)) in leagues.iter().enumerate() {
    // un championnat national accueille des clubs étrangers (Cardiff en Angleterre, Monaco en France) ;
    // les listes des championnats d'État contiennent quelques équipes étrangères sans rapport
    let side = is_side_league(&league.name);
    for t in teams {
      let Some(&c) = first_of.get(t) else { continue };
      if side && clubs[c].nation != league.nation {
        continue;
      }
      if of_club[c].is_none_or(|o| rank(l) > rank(o)) {
        of_club[c] = Some(l);
      }
    }
  }
  // seuls les championnats d'au moins un club sont gardés, renumérotés dans l'ordre du fichier
  let mut used: Vec<Option<usize>> = vec![None; leagues.len()];
  for &l in of_club.iter().flatten() {
    used[l] = Some(0);
  }
  let matches = match_competitions(d);
  let mut kept = Vec::new();
  for (l, (mut league, teams)) in leagues.into_iter().enumerate() {
    if used[l].is_some() {
      used[l] = Some(kept.len());
      if let Some((full, short)) = league_title(&teams, &matches) {
        league.full_name = full;
        league.short_name = short;
      }
      kept.push(league);
    }
  }
  (kept, of_club.into_iter().map(|l| l.and_then(|l| used[l])).collect())
}

/// En-tête : `[n managers]` puis n × `[longueur][nom du manager][longueur][nom du club][u32]`, suivi de `[date du jeu]`,
/// dans les premiers Ko.
fn parse_header(d: &[u8], clubs: &[RawClub]) -> (String, Option<u32>, Option<GameDate>) {
  // un même nom peut revenir dans d'autres fiches : on garde le premier club qui a des équipes
  let mut names: HashMap<&str, u32> = HashMap::new();
  for c in clubs.iter().filter(|c| !c.teams.is_empty() && !c.women) {
    // l'en-tête donne parfois le nom complet, parfois le nom court
    names.entry(c.name.as_str()).or_insert(c.id);
    names.entry(c.short_name.as_str()).or_insert(c.id);
  }
  let limit = d.len().min(200_000);
  let text = |p: usize, min: usize| -> Option<(String, usize)> {
    if p + 4 > limit {
      return None;
    }
    let len = u32_at(d, p) as usize;
    if !(min..=80).contains(&len) || p + 4 + len > limit {
      return None;
    }
    let s = std::str::from_utf8(&d[p + 4..p + 4 + len]).ok()?;
    s.chars().all(|c| !c.is_control()).then(|| (s.to_string(), p + 4 + len))
  };
  let valid_date = |p: usize| -> Option<GameDate> {
    if p + 4 > limit {
      return None;
    }
    let date = date_at(d, p);
    ((2000..2200).contains(&date.year) && (1..=366).contains(&date.day)).then_some(date)
  };
  for p in 0..limit {
    let Some((manager, after)) = text(p, 2) else { continue };
    let Some((club, end)) = text(after, 2) else { continue };
    let Some(&id) = names.get(club.as_str()) else { continue };
    if end + 8 > limit {
      continue;
    }
    // partie à plusieurs entraîneurs humains : la date du jeu suit le dernier entraîneur
    let mut pos = end + 4;
    let mut date = valid_date(pos);
    for _ in 0..32 {
      if date.is_some() {
        break;
      }
      let Some((_, after_next)) = text(pos, 2) else { break };
      let Some((_, end_next)) = text(after_next, 0) else { break };
      pos = end_next + 4;
      date = valid_date(pos);
    }
    return (manager, Some(id), date);
  }
  (String::new(), None, None)
}

pub fn parse(file: &[u8]) -> Result<ParsedSave, String> {
  let d = decompress(file)?;
  let d = &d;
  // trois lectures indépendantes en même temps (chacune répartit aussi ses recherches sur tous les cœurs) :
  // noms puis joueurs, clubs puis en-tête et championnats, stats de la saison
  let (players, clubs, header, leagues, stats) = std::thread::scope(|s| {
    let stats = s.spawn(move || season_stats(d));
    let clubs = s.spawn(move || {
      let clubs = parse_clubs(d);
      let header = parse_header(d, &clubs);
      let leagues = parse_leagues(d, &clubs);
      (clubs, header, leagues)
    });
    let names = name_tables(d);
    let players = (names.len() >= 3).then(|| parse_players(d, &names));
    let (clubs, header, leagues) = clubs.join().expect("lecture des clubs");
    (players, clubs, header, leagues, stats.join().expect("lecture des stats"))
  });
  let players = players.ok_or("tables de noms introuvables dans la sauvegarde")?;
  // football masculin seulement : on écarte les joueuses (équipe ou contrat dans une section féminine)
  let women: HashSet<u32> = clubs.iter().filter(|c| c.women).flat_map(|c| c.teams.iter().copied()).collect();
  let players = players
    .into_iter()
    .filter(|p| !women.contains(&p.team) && !p.contracts.iter().any(|c| women.contains(&c.team)))
    .collect();
  let (manager, managed_club_id, game_date) = header;
  let (leagues, club_league) = leagues;
  Ok(ParsedSave { players, stats, clubs, leagues, club_league, manager, managed_club_id, game_date })
}

impl ParsedSave {
  /// Note moyenne de la saison (somme÷matchs, notes au dixième) et nombre de matchs notés.
  fn season_rating(&self, p: &RawPlayer) -> (Option<f32>, u32) {
    match self.stats.get(&p.id) {
      Some(s) if s.rated > 0 => (Some(s.rating_sum as f32 / s.rated as f32 / 10.0), s.rated),
      _ => (None, 0),
    }
  }

  fn team_owner(&self) -> HashMap<u32, usize> {
    let mut owner = HashMap::new();
    for (i, c) in self.clubs.iter().enumerate() {
      for &t in &c.teams {
        owner.entry(t).or_insert(i);
      }
    }
    owner
  }

  pub fn summary(&self) -> SaveSummary {
    let mut counts: HashMap<u32, u32> = HashMap::new();
    for p in &self.players {
      *counts.entry(p.team).or_default() += 1;
    }
    let mut clubs: Vec<SaveClub> = self
      .clubs
      .iter()
      .filter_map(|c| {
        let players = *counts.get(c.teams.first()?)?;
        Some(SaveClub { id: c.id, name: c.name.clone(), short_name: c.short_name.clone(), nation: c.nation, players })
      })
      .collect();
    clubs.sort_by(|a, b| a.short_name.to_lowercase().cmp(&b.short_name.to_lowercase()));
    SaveSummary {
      manager: self.manager.clone(),
      managed_club_id: self.managed_club_id,
      game_date: self.game_date,
      clubs,
      total_players: self.players.len() as u32,
    }
  }

  /// Équipe première du club, plus les joueurs qu'il a prêtés.
  pub fn club_players(&self, club_id: u32) -> Result<Vec<SavePlayer>, String> {
    let club = self.clubs.iter().find(|c| c.id == club_id).ok_or("club introuvable")?;
    let first = *club.teams.first().ok_or("ce club n'a pas d'équipe")?;
    let owner = self.team_owner();
    let host_name = |team: u32| owner.get(&team).map(|&i| {
      let c = &self.clubs[i];
      if c.short_name.is_empty() { c.name.clone() } else { c.short_name.clone() }
    }).unwrap_or_default();
    let mut out = Vec::new();
    for p in &self.players {
      let in_squad = p.team == first;
      let loaned_out = !in_squad && p.loaned_by(first, &club.teams);
      if !in_squad && !loaned_out {
        continue;
      }
      let host = if loaned_out { host_name(p.team) } else { String::new() };
      let contract_owner = p.loan_owner_outside(first).map(|c| host_name(c.team)).unwrap_or_default();
      out.push(self.save_player(p, first, loaned_out, host, contract_owner));
    }
    Ok(out)
  }

  fn save_player(&self, p: &RawPlayer, contract_team: u32, on_loan: bool, host_club: String, contract_owner: String) -> SavePlayer {
    // joueur prêté au club : son contrat de prêt (fin du prêt, part du salaire payée)
    let contract = p.contract_with(contract_team, self.game_date).or_else(|| p.owner_contract());
    let (avg_rating, rated_matches) = self.season_rating(p);
    let minutes = self.stats.get(&p.id).map_or(0, |s| u32::from(s.minutes));
    SavePlayer {
      name: p.name.clone(),
      first_name: p.first_name.clone(),
      last_name: p.last_name.clone(),
      birth: p.birth,
      nation: p.nation,
      positions: p.positions.clone(),
      values: p.values.clone(),
      contract_end: contract.and_then(|c| c.end),
      wage: contract.map_or(0, |c| c.wage),
      value: p.value,
      avg_rating,
      rated_matches,
      minutes,
      ca: (p.ca > 0).then_some(p.ca),
      pa: (p.pa > 0).then_some(p.pa),
      on_loan,
      host_club,
      contract_owner,
    }
  }

  /// Équipes de jeunes et équipes affiliées du club (U19, B, C…), avec leurs joueurs.
  ///
  /// - les équipes du club après la première (`teams[1..]`) sont les équipes de jeunes, dans l'ordre du jeu ;
  /// - une équipe d'un autre club est affiliée (B, C…) quand au moins `MIN_AFFILIATE` joueurs y jouent avec
  ///   l'équipe A comme contrat principal et un contrat miroir avec l'équipe (même date de signature) : un joueur
  ///   prêté a signé son contrat avec l'équipe qui l'accueille plus tard (`loaned_by`).
  ///   Elles sont classées par identifiant d'équipe.
  pub fn club_youth(&self, club_id: u32) -> Result<Vec<YouthPlayer>, String> {
    const MIN_AFFILIATE: usize = 5;
    let club = self.clubs.iter().find(|c| c.id == club_id).ok_or("club introuvable")?;
    let first = *club.teams.first().ok_or("ce club n'a pas d'équipe")?;
    let mut counts: HashMap<u32, usize> = HashMap::new();
    for p in &self.players {
      let affiliated = p.team != NONE
        && !club.teams.contains(&p.team)
        && p.owner_contract().is_some_and(|c| c.team == first)
        && p.contracts.iter().any(|c| c.team == p.team)
        && !p.loaned_by(first, &club.teams);
      if affiliated {
        *counts.entry(p.team).or_default() += 1;
      }
    }
    let mut affiliates: Vec<u32> = counts.into_iter().filter(|&(_, n)| n >= MIN_AFFILIATE).map(|(t, _)| t).collect();
    affiliates.sort_unstable();
    // (équipe, nature, rang) : nature 0 = jeunes, 1 = affiliée
    let mut teams: Vec<(u32, u8, u8)> = club.teams.iter().skip(1).enumerate().map(|(i, &t)| (t, 0, i as u8)).collect();
    teams.extend(affiliates.iter().enumerate().map(|(i, &t)| (t, 1, i as u8)));
    let owner = self.team_owner();
    let team_club = |t: u32| owner.get(&t).map(|&c| {
      let c = &self.clubs[c];
      if c.short_name.is_empty() { c.name.clone() } else { c.short_name.clone() }
    }).unwrap_or_default();
    let mut out = Vec::new();
    for p in &self.players {
      if let Some(&(t, kind, rank)) = teams.iter().find(|(t, _, _)| *t == p.team) {
        let contract_owner = p.loan_owner_outside(first).map(|c| team_club(c.team)).unwrap_or_default();
        let team_club = if kind == 1 { team_club(t) } else { String::new() };
        out.push(YouthPlayer { kind, rank, team_club, player: self.save_player(p, first, false, String::new(), contract_owner) });
      }
    }
    Ok(out)
  }

  /// Base de scouting : tous les joueurs, en binaire compact (décodé par src/domain/scouting.ts).
  ///
  /// `FMSA` (version 10, magic sur quatre octets), horodatage u64 (ms), chemin [u16 + texte], date du jeu (jour u16, année u16, 0 si inconnue),
  /// championnats [u16 n] × (nation u16, règle, nom complet, nom court [u16 + texte] ; noms vides si inconnus),
  /// clubs [u32 n] × (nation u16, championnat u16 (FFFF si inconnu), nom [u16 + texte]),
  /// joueurs [u32 n] × (15 postes, 54 valeurs, naissance jour/année u16,
  /// nation u16, club u32, club propriétaire u32 (FFFFFFFF si aucun), fin de contrat jour/année u16, salaire hebdomadaire u32 (£),
  /// valeur u32 (£, FFFFFFFF si inconnue), somme des notes×10 de la saison u16, matchs notés u8,
  /// stats de la saison : minutes u16, titularisations, entrées, buts, passes D, homme du match (u8), passes tentées,
  /// réussies, tacles tentés, gagnés, dribbles, tirs, cadrés, xG×100, xA×100 (u16), fautes commises, subies, duels aériens,
  /// gagnés, hors-jeu, centres, réussis (u16), arrêts, buts encaissés (u8), key passes, pressures completed,
  /// NP-xG×100 (u16), CA, PA (u8, 0 si inconnus), nom [u8 + texte]).
  /// `FMS9` : sans les trois dernières stats ; `FMS8` : championnats sans leurs noms ; `FMS7` : sans championnats
  /// (ni la table, ni le u16 des clubs) ; `FMS6` : sans CA ni PA ; `FMS5` : sans les stats après xA ; `FMS4` : sans
  /// les stats ; `FMS3` : sans les notes non plus ; `FMS2` : sans la valeur non plus.
  pub fn scouting_snapshot(&self, path: &str, refreshed_at: u64) -> Vec<u8> {
    fn text16(out: &mut Vec<u8>, s: &str) {
      let b = &s.as_bytes()[..s.len().min(u16::MAX as usize)];
      out.extend_from_slice(&(b.len() as u16).to_le_bytes());
      out.extend_from_slice(b);
    }
    let owner = self.team_owner();
    let mut out = Vec::with_capacity(self.players.len() * 136 + self.clubs.len() * 24);
    out.extend_from_slice(b"FMSA");
    out.extend_from_slice(&refreshed_at.to_le_bytes());
    text16(&mut out, path);
    let date = self.game_date.unwrap_or(GameDate { day: 0, year: 0 });
    out.extend_from_slice(&date.day.to_le_bytes());
    out.extend_from_slice(&date.year.to_le_bytes());
    // FMS8 : championnats ; FMS9 et suivant : avec leurs noms complet et court
    let leagues = &self.leagues[..self.leagues.len().min(u16::MAX as usize)];
    out.extend_from_slice(&(leagues.len() as u16).to_le_bytes());
    for l in leagues {
      out.extend_from_slice(&(l.nation as u16).to_le_bytes());
      text16(&mut out, &l.name);
      text16(&mut out, &l.full_name);
      text16(&mut out, &l.short_name);
    }
    out.extend_from_slice(&(self.clubs.len() as u32).to_le_bytes());
    for (i, c) in self.clubs.iter().enumerate() {
      out.extend_from_slice(&(c.nation as u16).to_le_bytes());
      let league = self.club_league.get(i).copied().flatten().filter(|&l| l < leagues.len());
      out.extend_from_slice(&league.map_or(u16::MAX, |l| l as u16).to_le_bytes());
      text16(&mut out, if c.short_name.is_empty() { &c.name } else { &c.short_name });
    }
    out.extend_from_slice(&(self.players.len() as u32).to_le_bytes());
    let index = |team: u32| owner.get(&team).map_or(NONE, |&i| i as u32);
    for p in &self.players {
      out.extend_from_slice(&p.positions);
      out.extend_from_slice(&p.values);
      out.extend_from_slice(&p.birth.day.to_le_bytes());
      out.extend_from_slice(&p.birth.year.to_le_bytes());
      out.extend_from_slice(&(p.nation as u16).to_le_bytes());
      let club = index(p.team);
      out.extend_from_slice(&club.to_le_bytes());
      // club propriétaire, s'il est différent (joueur prêté) : celui du dernier contrat
      let owned_by = p.loan_owner().map_or(NONE, |c| index(c.team));
      out.extend_from_slice(&(if owned_by == club { NONE } else { owned_by }).to_le_bytes());
      // contrat avec le club propriétaire (salaire complet, vraie fin de contrat)
      let contract = p.owner_contract();
      let end = contract.and_then(|c| c.end).unwrap_or(GameDate { day: 0, year: 0 });
      out.extend_from_slice(&end.day.to_le_bytes());
      out.extend_from_slice(&end.year.to_le_bytes());
      out.extend_from_slice(&contract.map_or(0, |c| c.wage).to_le_bytes());
      out.extend_from_slice(&p.value.unwrap_or(NONE).to_le_bytes());
      // notes de la saison : somme×10 (u16) et matchs (u8), 0 si aucune
      let s = self.stats.get(&p.id).copied().unwrap_or_default();
      let (sum, apps) = if s.rated > 255 || s.rating_sum > u32::from(u16::MAX) { (0, 0) } else { (s.rating_sum, s.rated) };
      out.extend_from_slice(&(sum as u16).to_le_bytes());
      out.push(apps as u8);
      // stats détaillées de la saison (FMS5)
      out.extend_from_slice(&s.minutes.to_le_bytes());
      out.extend_from_slice(&[s.starts, s.subs, s.goals, s.assists, s.pom]);
      for v in [s.passes, s.passes_done, s.tackles, s.tackles_won, s.dribbles, s.shots, s.shots_on_target, s.xg, s.xa] {
        out.extend_from_slice(&v.to_le_bytes());
      }
      // FMS6
      for v in [s.fouls, s.fouled, s.aerials, s.aerials_won, s.offsides, s.crosses, s.crosses_done] {
        out.extend_from_slice(&v.to_le_bytes());
      }
      out.extend_from_slice(&[s.saves, s.conceded]);
      // FMSA
      for v in [s.key_passes, s.pressures_completed, s.np_xg] {
        out.extend_from_slice(&v.to_le_bytes());
      }
      // FMS7
      out.extend_from_slice(&[p.ca, p.pa]);
      let name = &p.name.as_bytes()[..p.name.len().min(255)];
      out.push(name.len() as u8);
      out.extend_from_slice(name);
    }
    out
  }
}

/// Clé du cache : chemin, taille et date de modification (le jeu réécrit le fichier à chaque sauvegarde).
fn cache_key(path: &str) -> Result<String, String> {
  let meta = std::fs::metadata(path).map_err(|e| e.to_string())?;
  let modified = meta.modified().ok().and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map_or(0, |d| d.as_millis());
  Ok(format!("{path}|{}|{modified}", meta.len()))
}

fn cached(key: &str) -> Option<Arc<ParsedSave>> {
  let cache = CACHE.lock().ok()?;
  cache.as_ref().filter(|(k, _)| k == key).map(|(_, s)| s.clone())
}

/// Lit une sauvegarde (ou reprend la dernière lue si le fichier n'a pas changé) et la garde en mémoire.
pub fn load(path: &str) -> Result<Arc<ParsedSave>, String> {
  let key = cache_key(path)?;
  if let Some(s) = cached(&key) {
    return Ok(s);
  }
  let file = std::fs::read(path).map_err(|e| e.to_string())?;
  let parsed = Arc::new(parse(&file)?);
  if let Ok(mut cache) = CACHE.lock() {
    *cache = Some((key, parsed.clone()));
  }
  Ok(parsed)
}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn date_ignores_flag_bits() {
    let d = [0xd4, 0x12, 0xea, 0x07];
    assert_eq!(date_at(&d, 0), GameDate { day: 212, year: 2026 });
  }

  #[test]
  fn reads_name_tables() {
    let mut d = vec![9u8; 5];
    for t in 0..3 {
      for id in 0..1200u32 {
        // entrée vide après le nom du manager, puis les noms créés en cours de partie
        let s = if id == 1000 { String::new() } else { format!("n{t}-{id}") };
        d.extend_from_slice(&id.to_le_bytes());
        d.extend_from_slice(&(s.len() as u32).to_le_bytes());
        d.extend_from_slice(s.as_bytes());
      }
      d.extend_from_slice(&[7, 7, 7]);
    }
    let tables = name_tables(&d);
    assert_eq!(tables.len(), 3);
    assert_eq!(tables[1][42], "n1-42");
    assert_eq!(tables[2].len(), 1200);
    assert_eq!(tables[0][1150], "n0-1150");
  }

  /// Résultat complet de la lecture d'une vraie sauvegarde (`FM_SAVE`) écrit dans `FM_SAVE_DUMP` : base de scouting,
  /// résumé, effectif et jeunes du club géré, avec la durée de chaque étape. Sert à vérifier qu'une optimisation de
  /// la lecture ne change rien (comparer les fichiers avant / après).
  #[test]
  #[ignore]
  #[allow(clippy::type_complexity)]
  fn dump_parsed_save() {
    let path = std::env::var("FM_SAVE").expect("FM_SAVE");
    let file = std::fs::read(&path).unwrap();
    let t = std::time::Instant::now();
    let d = decompress(&file).unwrap();
    println!("décompression en {:?} ({} Mo)", t.elapsed(), d.len() >> 20);
    let t = std::time::Instant::now();
    assert!(d == decompress_sequential(&file).unwrap(), "décompression parallèle différente");
    println!("décompression d'un seul tenant en {:?}", t.elapsed());
    let t = std::time::Instant::now();
    let steps: [(&str, Box<dyn Fn()>); 5] = [
      ("noms", Box::new(|| drop(name_tables(&d)))),
      ("joueurs", Box::new(|| drop(parse_players(&d, &name_tables(&d))))),
      ("clubs", Box::new(|| drop(parse_clubs(&d)))),
      ("stats", Box::new(|| drop(season_stats(&d)))),
      ("matchs", Box::new(|| drop(match_competitions(&d)))),
    ];
    for (what, f) in steps {
      let t = std::time::Instant::now();
      f();
      println!("{what} en {:?}", t.elapsed());
    }
    drop(d);
    println!("étapes en {:?}", t.elapsed());
    let t = std::time::Instant::now();
    let save = parse(&file).unwrap();
    println!("lecture en {:?}", t.elapsed());
    let s = save.summary();
    let club = s.managed_club_id.or_else(|| s.clubs.first().map(|c| c.id)).unwrap();
    let mut out = save.scouting_snapshot("x", 0);
    out.extend_from_slice(serde_json::to_string(&s).unwrap().as_bytes());
    out.extend_from_slice(serde_json::to_string(&save.club_players(club).unwrap_or_default()).unwrap().as_bytes());
    out.extend_from_slice(serde_json::to_string(&save.club_youth(club).unwrap_or_default()).unwrap().as_bytes());
    std::fs::write(std::env::var("FM_SAVE_DUMP").expect("FM_SAVE_DUMP"), out).unwrap();
  }

  /// Sur une vraie sauvegarde : `FM_SAVE=chemin.fm cargo test --release -- --ignored --nocapture`
  #[test]
  #[ignore]
  fn reads_real_save() {
    let path = std::env::var("FM_SAVE").expect("FM_SAVE");
    let t = std::time::Instant::now();
    let save = load(&path).unwrap();
    let s = save.summary();
    println!("{:?} manager {} club {:?} date {:?}", t.elapsed(), s.manager, s.managed_club_id, s.game_date);
    println!("joueurs {} clubs {}", s.total_players, s.clubs.len());
    // un faux repère ferait lire deux fois la même fiche d'identité
    let mut seen = std::collections::HashSet::new();
    let dup = save.players.iter().filter(|p| !seen.insert(p.marker)).count();
    println!("fiches lues deux fois {dup}");
    let players = save.club_players(s.managed_club_id.unwrap()).unwrap();
    if let Ok(out) = std::env::var("FM_SAVE_OUT") {
      std::fs::write(out, serde_json::to_string(&players).unwrap()).unwrap();
    }
    if let Ok(out) = std::env::var("FM_SCOUT_OUT") {
      std::fs::write(out, save.scouting_snapshot(&path, 0)).unwrap();
    }
    let mut youth: std::collections::BTreeMap<(u8, u8, String), usize> = Default::default();
    for y in save.club_youth(s.managed_club_id.unwrap()).unwrap() {
      *youth.entry((y.kind, y.rank, y.team_club)).or_default() += 1;
    }
    println!("jeunes/affiliés (nature, rang) -> joueurs : {youth:?}");
    let with_league = save.club_league.iter().flatten().count();
    println!("championnats {} clubs avec championnat {with_league}", save.leagues.len());
    for (l, league) in save.leagues.iter().enumerate() {
      let clubs: Vec<&str> = save.club_league.iter().enumerate().filter(|&(_, &c)| c == Some(l)).map(|(i, _)| save.clubs[i].short_name.as_str()).collect();
      println!("  {} ({}) {} clubs : {}", league.name, league.nation, clubs.len(), clubs.iter().take(4).copied().collect::<Vec<_>>().join(", "));
    }
    for p in &players {
      println!("{} né {:?} nation {} fin {:?} salaire {} £ valeur {:?} £ note {:?} ({} matchs) prêt {} {}", p.name, p.birth, p.nation, p.contract_end, p.wage, p.value, p.avg_rating, p.rated_matches, p.on_loan, p.host_club);
    }
  }

  /// Recherche : trous de la lecture (clubs sans championnat, joueurs sans contrat ni salaire).
  /// `FM_SAVE=chemin.fm cargo test --release diagnose_gaps -- --ignored --nocapture`
  #[test]
  #[ignore]
  fn diagnose_gaps() {
    let path = std::env::var("FM_SAVE").expect("FM_SAVE");
    let file = std::fs::read(&path).unwrap();
    let d = decompress(&file).unwrap();
    let save = load(&path).unwrap();
    let owner = save.team_owner();
    let n = save.players.len();
    let no_team = save.players.iter().filter(|p| p.team == NONE).count();
    let unknown_team = save.players.iter().filter(|p| p.team != NONE && !owner.contains_key(&p.team)).count();
    let no_contract = save.players.iter().filter(|p| p.contracts.is_empty()).count();
    let no_wage = save.players.iter().filter(|p| p.owner_contract().is_some_and(|c| c.wage == 0)).count();
    let no_end = save.players.iter().filter(|p| p.owner_contract().is_some_and(|c| c.end.is_none())).count();
    println!("joueurs {n} sans équipe {no_team} équipe inconnue {unknown_team} sans contrat {no_contract} salaire 0 {no_wage} sans fin {no_end}");
    // sans contrat : équipe connue ?
    let nc_with_team = save.players.iter().filter(|p| p.contracts.is_empty() && p.team != NONE).count();
    println!("sans contrat mais avec équipe {nc_with_team}");
    // joueurs par club sans championnat
    let mut by_club: HashMap<usize, usize> = HashMap::new();
    let mut in_league = 0;
    for p in &save.players {
      let Some(&c) = owner.get(&p.team) else { continue };
      if save.club_league[c].is_some() {
        in_league += 1;
      } else {
        *by_club.entry(c).or_default() += 1;
      }
    }
    let total_out: usize = by_club.values().sum();
    println!("joueurs avec championnat {in_league}, sans {total_out} dans {} clubs", by_club.len());
    // équipe A ou non ?
    let first_out: usize = save.players.iter().filter(|p| owner.get(&p.team).is_some_and(|&c| save.club_league[c].is_none() && save.clubs[c].teams.first() == Some(&p.team))).count();
    println!("  dont en équipe A {first_out}");
    let mut nations: HashMap<u32, usize> = HashMap::new();
    for (&c, &k) in &by_club {
      *nations.entry(save.clubs[c].nation).or_default() += k;
    }
    let mut nv: Vec<_> = nations.into_iter().collect();
    nv.sort_by_key(|&(_, k)| std::cmp::Reverse(k));
    println!("  par nation : {:?}", &nv[..nv.len().min(25)]);
    let mut cv: Vec<_> = by_club.into_iter().collect();
    cv.sort_by_key(|&(_, k)| std::cmp::Reverse(k));
    for &nation in &[170u32, 145, 189, 167, 150] {
      let names: Vec<String> = cv.iter().filter(|&&(c, _)| save.clubs[c].nation == nation).take(6).map(|&(c, k)| format!("{} {k}", save.clubs[c].short_name)).collect();
      println!("  nation {nation} : {}", names.join(", "));
    }
    for &(c, k) in cv.iter().take(30) {
      let cl = &save.clubs[c];
      println!("  {} / {} (nation {}, équipes {:?}) {k} joueurs", cl.name, cl.short_name, cl.nation, cl.teams);
    }
    // règles de championnat rejetées
    let mut first_of: HashMap<u32, usize> = HashMap::new();
    for (i, c) in save.clubs.iter().enumerate() {
      if let (Some(&t), false) = (c.teams.first(), c.women) {
        first_of.entry(t).or_insert(i);
      }
    }
    let mut rejected: std::collections::BTreeMap<String, String> = Default::default();
    let mut p = 0;
    while let Some(k) = find(&d, &RULES_KEY, p) {
      p = k + 1;
      let len = u32_at(&d, k + 6) as usize;
      if !(3..=80).contains(&len) || k + 10 + len > d.len() {
        continue;
      }
      let Ok(name) = std::str::from_utf8(&d[k + 10..k + 10 + len]) else { continue };
      if !is_league_rule(name) {
        continue;
      }
      let why = match competition_teams(&d, k + 10 + len, &owner) {
        None => "pas de liste".to_string(),
        Some(t) => {
          let f = t.iter().filter(|t| first_of.contains_key(t)).count();
          if t.len() >= 6 && f * 2 >= t.len() { "ok".into() } else { format!("{} équipes, {f} équipes A", t.len()) }
        }
      };
      let e = rejected.entry(name.to_string()).or_default();
      if e.is_empty() || why == "ok" || (e.as_str() == "pas de liste") {
        *e = why;
      }
    }
    let bad: Vec<_> = rejected.iter().filter(|(_, w)| w.as_str() != "ok").collect();
    println!("règles de championnat : {} dont {} sans liste valable", rejected.len(), bad.len());
    for (name, why) in bad {
      println!("  {name} : {why}");
    }
  }

  /// Recherche : chaque occurrence de la règle `FM_RULE` (offset, octets qui suivent) et des équipes `FM_TEAMS`
  /// (u32 séparés par des virgules) proches les unes des autres.
  #[test]
  #[ignore]
  fn dump_rule() {
    let path = std::env::var("FM_SAVE").expect("FM_SAVE");
    let d = decompress(&std::fs::read(&path).unwrap()).unwrap();
    let hex = |a: usize, n: usize| d[a..(a + n).min(d.len())].iter().map(|b| format!("{b:02x}")).collect::<Vec<_>>().join(" ");
    if let Ok(rule) = std::env::var("FM_RULE") {
      let mut key = RULES_KEY.to_vec();
      key.extend_from_slice(&(rule.len() as u32).to_le_bytes());
      key.extend_from_slice(rule.as_bytes());
      let mut p = 0;
      while let Some(k) = find(&d, &key, p) {
        p = k + 1;
        println!("{rule} @{k}");
        for line in 0..8 {
          println!("  +{:4} {}", line * 48, hex(k + key.len() + line * 48, 48));
        }
      }
    }
    if let Ok(teams) = std::env::var("FM_TEAMS") {
      let ids: Vec<u32> = teams.split(',').map(|s| s.trim().parse().unwrap()).collect();
      // positions de la première équipe où les autres apparaissent à moins de 4 Ko
      let pat = ids[0].to_le_bytes();
      let mut p = 0;
      while let Some(k) = find(&d, &pat, p) {
        p = k + 1;
        let lo = k.saturating_sub(4096);
        let hi = (k + 4096).min(d.len());
        let near = ids[1..].iter().filter(|t| find(&d[lo..hi], &t.to_le_bytes(), 0).is_some()).count();
        if near * 2 >= ids.len() - 1 {
          println!("équipe {} @{k} ({near}/{} voisines) avant : {}", ids[0], ids.len() - 1, hex(k.saturating_sub(64), 64));
          println!("    après : {}", hex(k, 96));
        }
      }
    }
  }

  /// Recherche : occurrences du texte `FM_TEXT` (octets avant en hexadécimal, texte autour).
  #[test]
  #[ignore]
  fn find_text() {
    let path = std::env::var("FM_SAVE").expect("FM_SAVE");
    let text = std::env::var("FM_TEXT").expect("FM_TEXT");
    let d = decompress(&std::fs::read(&path).unwrap()).unwrap();
    let mut p = 0;
    let mut n = 0;
    while let Some(k) = find(&d, text.as_bytes(), p) {
      p = k + 1;
      n += 1;
      if n > 40 {
        continue;
      }
      let a = k.saturating_sub(std::env::var("FM_BEFORE").ok().and_then(|s| s.parse().ok()).unwrap_or(48));
      let hex: Vec<String> = d[a..k].iter().map(|b| format!("{b:02x}")).collect();
      let around = String::from_utf8_lossy(&d[k.saturating_sub(120)..(k + 160).min(d.len())]).replace(|c: char| c.is_control(), ".");
      let after: usize = std::env::var("FM_AFTER").ok().and_then(|s| s.parse().ok()).unwrap_or(0);
      let hex_after: Vec<String> = d[k..(k + after).min(d.len())].iter().map(|b| format!("{b:02x}")).collect();
      println!("@{k}\n  {}\n  {around}\n  après : {}", hex.join(" "), hex_after.join(" "));
    }
    println!("{n} occurrences");
  }

  /// Recherche : clés `eman` (name) proches d'une clé `elif` (règle) dont le nom contient `FM_RULE`.
  #[test]
  #[ignore]
  fn rule_names() {
    let path = std::env::var("FM_SAVE").expect("FM_SAVE");
    let rule = std::env::var("FM_RULE").expect("FM_RULE");
    let d = decompress(&std::fs::read(&path).unwrap()).unwrap();
    let text = |k: usize| {
      let len = u32_at(&d, k + 6) as usize;
      (len <= 200 && k + 10 + len <= d.len()).then(|| String::from_utf8_lossy(&d[k + 10..k + 10 + len]).into_owned())
    };
    let mut p = 0;
    while let Some(k) = find(&d, &RULES_KEY, p) {
      p = k + 1;
      let Some(name) = text(k) else { continue };
      if !name.contains(&rule) {
        continue;
      }
      // chaînes `xxxx 01 1A [len][texte]` à ±3000 octets
      let mut keys = Vec::new();
      let mut q = k.saturating_sub(3000);
      while q < (k + 3000).min(d.len() - 10) {
        if d[q + 4] == 1 && d[q + 5] == 0x1a && d[q..q + 4].iter().all(u8::is_ascii_alphanumeric) {
          if let Some(s) = text(q) {
            keys.push(format!("{}={s:?}@{}", String::from_utf8_lossy(&d[q..q + 4]), q as isize - k as isize));
          }
        }
        q += 1;
      }
      println!("{name} @{k}: {}", keys.join(" "));
    }
  }

  /// Recherche : équipes de chaque objet de la règle `FM_RULE` (club, équipe A ou non, championnat retenu) et chaînes
  /// lisibles `[u32 longueur][texte]` à moins de `FM_SPAN` octets (nom complet du championnat ?).
  #[test]
  #[ignore]
  fn league_detail() {
    let path = std::env::var("FM_SAVE").expect("FM_SAVE");
    let rule = std::env::var("FM_RULE").expect("FM_RULE");
    let span: usize = std::env::var("FM_SPAN").ok().and_then(|s| s.parse().ok()).unwrap_or(1500);
    let d = decompress(&std::fs::read(&path).unwrap()).unwrap();
    let save = load(&path).unwrap();
    let owner = save.team_owner();
    let mut key = RULES_KEY.to_vec();
    key.extend_from_slice(&(rule.len() as u32).to_le_bytes());
    key.extend_from_slice(rule.as_bytes());
    let strings = |from: usize, to: usize| {
      let mut out = Vec::new();
      let mut q = from;
      while q + 4 < to {
        let len = u32_at(&d, q) as usize;
        if (4..=60).contains(&len) && q + 4 + len <= d.len() {
          if let Ok(s) = std::str::from_utf8(&d[q + 4..q + 4 + len]) {
            if s.chars().all(|c| !c.is_control()) && s.chars().filter(|c| c.is_alphabetic()).count() * 2 > len {
              out.push(format!("{}@{}", s, q as isize - from as isize));
              q += 4 + len;
              continue;
            }
          }
        }
        q += 1;
      }
      out
    };
    if rule == "*" {
      // tous les championnats retenus : équipes sans club, ou dont le club a un autre championnat
      let mut p = 0;
      let mut total = 0;
      while let Some(k) = find(&d, &RULES_KEY, p) {
        p = k + 1;
        let len = u32_at(&d, k + 6) as usize;
        if !(3..=80).contains(&len) || k + 10 + len > d.len() {
          continue;
        }
        let Ok(name) = std::str::from_utf8(&d[k + 10..k + 10 + len]) else { continue };
        if !is_league_rule(name) || !save.leagues.iter().any(|l| l.name == name) {
          continue;
        }
        let Some(teams) = competition_teams(&d, k + 10 + len, &owner) else { continue };
        let orphans: Vec<u32> = teams.iter().copied().filter(|t| !owner.contains_key(t)).collect();
        let other: Vec<String> = teams.iter().filter_map(|t| owner.get(t)).filter(|&&c| save.club_league[c].is_none_or(|l| save.leagues[l].name != name)).map(|&c| format!("{}→{}", save.clubs[c].short_name, save.club_league[c].map_or("-", |l| save.leagues[l].name.as_str()))).collect();
        if !orphans.is_empty() || !other.is_empty() {
          total += orphans.len();
          println!("{name} @{k} ({} équipes) orphelines {orphans:?} ailleurs {other:?}", teams.len());
        }
      }
      println!("équipes orphelines : {total}");
      let mut counts = vec![0usize; save.leagues.len()];
      for &l in save.club_league.iter().flatten() {
        counts[l] += 1;
      }
      for (l, league) in save.leagues.iter().enumerate() {
        println!("ligue {} {} « {} » « {} »", league.name, counts[l], league.full_name, league.short_name);
      }
      return;
    }
    let mut p = 0;
    while let Some(k) = find(&d, &key, p) {
      p = k + 1;
      let s = k + key.len();
      match competition_teams(&d, s, &owner) {
        None => println!("{rule} @{k} : pas de liste"),
        Some(teams) => {
          println!("{rule} @{k} : {} équipes", teams.len());
          for t in &teams {
            match owner.get(t) {
              Some(&c) => {
                let cl = &save.clubs[c];
                let league = save.club_league[c].map(|l| save.leagues[l].name.as_str()).unwrap_or("-");
                println!("  {t} {} (équipe A {}) -> {league}", cl.short_name, cl.teams.first() == Some(t));
              }
              None => println!("  {t} ??? (équipe inconnue)"),
            }
          }
        }
      }
      println!("  chaînes avant : {:?}", strings(k.saturating_sub(span), k));
      println!("  chaînes après : {:?}", strings(s, (s + span).min(d.len())));
    }
  }

  /// Recherche : fiche club d'une équipe orpheline `FM_TEAM` : listes `00 FF 0x n` qui la contiennent, et en remontant,
  /// les débuts `[id][uid][uid] 00` les plus proches avec ce qui manque au motif de `parse_clubs`.
  #[test]
  #[ignore]
  fn orphan_team() {
    let path = std::env::var("FM_SAVE").expect("FM_SAVE");
    let team: u32 = std::env::var("FM_TEAM").expect("FM_TEAM").parse().unwrap();
    let d = decompress(&std::fs::read(&path).unwrap()).unwrap();
    if let Ok(name) = std::env::var("FM_NAME") {
      for c in parse_clubs(&d).iter().filter(|c| c.name.contains(&name)) {
        println!("club {} id {} nation {} équipes {:?} féminin {}", c.name, c.id, c.nation, c.teams, c.women);
      }
    }
    let hex = |a: usize, n: usize| d[a..(a + n).min(d.len())].iter().map(|b| format!("{b:02x}")).collect::<Vec<_>>().join(" ");
    let mut p = 0;
    while let Some(k) = find(&d, &team.to_le_bytes(), p) {
      p = k + 1;
      // début de liste : `00 FF 0x n` à 4·j octets avant
      let Some(q) = (0..12usize).map(|j| k.wrapping_sub(4 + 4 * j)).find(|&q| q < d.len() && d[q] == 0 && d[q + 1] == 0xff && d[q + 2] <= 1 && (d[q + 3] as usize) > (k - q - 4) / 4) else { continue };
      println!("liste @{q} : {}", hex(q, 4 + 4 * d[q + 3] as usize));
      // fiches candidates : [id][uid][uid] 00 ... nom lisible à +43
      let lo = q.saturating_sub(TEAM_LIST_MAX);
      let mut shown = 0;
      for i in (lo..q).rev() {
        if u32_at(&d, i + 4) != u32_at(&d, i + 8) || u32_at(&d, i + 4) == 0 || u32_at(&d, i + 4) == NONE || d[i + 12] != 0 {
          continue;
        }
        let len = u32_at(&d, i + 39) as usize;
        let name = (1..=120).contains(&len).then(|| String::from_utf8_lossy(&d[i + 43..(i + 43 + len).min(d.len())]).into_owned());
        let checks = [
          ("0x10..0x20 @36", (0x10..0x20).contains(&d[i + 36])),
          ("FFFFFFFF @17", u32_at(&d, i + 17) == NONE),
          ("nation @13=@21", u32_at(&d, i + 13) == u32_at(&d, i + 21)),
          ("nation @13=@25", u32_at(&d, i + 13) == u32_at(&d, i + 25)),
        ];
        let failed: Vec<&str> = checks.iter().filter(|c| !c.1).map(|c| c.0).collect();
        if failed.len() <= 2 {
          println!("  fiche @{i} (−{}) nom {name:?} échecs {failed:?}", q - i);
          println!("    {}", hex(i, 64));
          shown += 1;
          if shown >= 4 {
            break;
          }
        }
      }
    }
  }

  /// Recherche sur le type des équipes de jeunes (2026-12-03, sans résultat) : les équipes A de la base ont des fiches
  /// de 77 octets à ids consécutifs (~90 Ko, ids 0..3 900) ; les équipes de jeunes (ids ~39 000+, créées par le jeu)
  /// n'ont aucun objet `[id][uid][uid]`, et n'apparaissent que dans des fiches d'historique de carrière (~337 Mo).
  /// Variables : `FM_TABLE=ancre,id,taille` (parcourt une table), `FM_RAW=ids` (+ `FM_PAIR`, `FM_LIMIT`),
  /// `FM_AGES` + `FM_CLUBS` (années de naissance par équipe), sinon objets `[id][uid][uid] 00 FF FF` (`FM_LOOSE`).
  #[test]
  #[ignore]
  fn team_objects() {
    let path = std::env::var("FM_SAVE").expect("FM_SAVE");
    let d = decompress(&std::fs::read(&path).unwrap()).unwrap();
    let clubs = parse_clubs(&d);
    let hex = |a: usize, n: usize| d[a..(a + n).min(d.len())].iter().map(|b| format!("{b:02x}")).collect::<Vec<_>>().join(" ");
    // index des positions où [x][u][u] avec u ≠ 0, FFFFFFFF
    let mut objects: HashMap<u32, Vec<usize>> = HashMap::new();
    let wanted: std::collections::HashSet<u32> = clubs.iter().flat_map(|c| c.teams.iter().copied()).collect();
    let limit: usize = std::env::var("FM_LIMIT").ok().and_then(|s| s.parse().ok()).unwrap_or(usize::MAX);
    let loose = std::env::var("FM_LOOSE").is_ok();
    for i in 0..d.len().saturating_sub(12) {
      let x = u32_at(&d, i);
      if !wanted.contains(&x) {
        continue;
      }
      let u = u32_at(&d, i + 4);
      if i < limit && u != 0 && u != NONE && u == u32_at(&d, i + 8) && (loose || (d[i + 12] == 0 && d[i + 13] == 0xff && d[i + 14] == 0xff)) {
        objects.entry(x).or_default().push(i);
      }
    }
    if let Ok(anchor) = std::env::var("FM_TABLE") {
      // table à fiches de taille fixe : `ancre,id,taille` ; parcours dans les deux sens tant que les ids se suivent
      let v: Vec<usize> = anchor.split(',').map(|s| s.parse().unwrap()).collect();
      let (at, id, size) = (v[0], v[1], v[2]);
      let mut start = at;
      while start >= size && u32_at(&d, start - size) as usize + 1 == u32_at(&d, start) as usize {
        start -= size;
      }
      let mut end = at;
      while end + 2 * size < d.len() && u32_at(&d, end + size) as usize == u32_at(&d, end) as usize + 1 {
        end += size;
      }
      println!("table @{start}..@{end} ids {}..{} (ancre {id})", u32_at(&d, start), u32_at(&d, end));
      println!("avant : {}", hex(start.saturating_sub(96), 96));
      println!("dernière : {}", hex(end, size));
      for line in 0..12 {
        println!("après +{:4} {}", line * 48, hex(end + size + line * 48, 48));
      }
      return;
    }
    if std::env::var("FM_AGES").is_ok() {
      // années de naissance des joueurs de chaque équipe des clubs donnés
      let save = load(&path).unwrap();
      let names = std::env::var("FM_CLUBS").unwrap_or_default();
      for c in save.clubs.iter().filter(|c| !c.women && c.teams.len() >= 2 && names.split(',').any(|n| c.short_name == n || c.name == n)) {
        println!("{} ({}) :", c.short_name, c.nation);
        for t in &c.teams {
          let mut years: Vec<u16> = save.players.iter().filter(|p| p.team == *t).map(|p| p.birth.year).collect();
          years.sort_unstable();
          println!("  équipe {t} : {} joueurs {years:?}", years.len());
        }
      }
      return;
    }
    if let Ok(raw) = std::env::var("FM_RAW") {
      // occurrences brutes des équipes données avant FM_LIMIT
      let limit: usize = std::env::var("FM_LIMIT").ok().and_then(|s| s.parse().ok()).unwrap_or(d.len());
      for t in raw.split(',').map(|s| s.trim().parse::<u32>().unwrap()) {
        let mut p = 0;
        while let Some(k) = find(&d[..limit], &t.to_le_bytes(), p) {
          p = k + 1;
          if std::env::var("FM_PAIR").is_ok() && u32_at(&d, k + 4) != u32_at(&d, k + 8) {
            continue;
          }
          println!("{t} @{k} : {} | {}", hex(k.saturating_sub(24), 24), hex(k, 40));
        }
      }
      return;
    }
    let multi: Vec<&RawClub> = clubs.iter().filter(|c| c.teams.len() >= 2 && !c.women).collect();
    let found = multi.iter().flat_map(|c| c.teams.iter()).filter(|t| objects.contains_key(t)).count();
    let total: usize = multi.iter().map(|c| c.teams.len()).sum();
    println!("clubs à plusieurs équipes {} ; équipes avec objet {found}/{total}", multi.len());
    let names = std::env::var("FM_CLUBS").unwrap_or_else(|_| "Real San Sebastián,R. Madrid,Barcelona,Arsenal,Bayern".into());
    for c in multi.iter().filter(|c| names.split(',').any(|n| c.short_name == n || c.name == n)) {
      println!("{} / {} id {} équipes {:?}", c.name, c.short_name, c.id, c.teams);
      for t in &c.teams {
        for &k in objects.get(t).map(|v| v.as_slice()).unwrap_or(&[]) {
          println!("  équipe {t} @{k}");
          println!("    {}", hex(k, 80));
        }
      }
    }
    // octets qui distinguent l'équipe A des autres : vote par décalage sur tous les clubs
    for off in 12..200usize {
      let mut first: HashMap<u8, usize> = HashMap::new();
      let mut other: HashMap<u8, usize> = HashMap::new();
      for c in &multi {
        for (r, t) in c.teams.iter().enumerate() {
          let Some(v) = objects.get(t) else { continue };
          if v.len() != 1 || v[0] + off >= d.len() {
            continue;
          }
          *(if r == 0 { &mut first } else { &mut other }).entry(d[v[0] + off]).or_default() += 1;
        }
      }
      let top = |m: &HashMap<u8, usize>| {
        let mut v: Vec<_> = m.iter().map(|(&b, &k)| (b, k)).collect();
        v.sort_by_key(|&(_, k)| std::cmp::Reverse(k));
        v.truncate(5);
        v
      };
      let (f, o) = (top(&first), top(&other));
      let nf: usize = first.values().sum();
      if nf > 0 && f[0].1 * 10 >= nf * 9 && o.first().is_some_and(|x| x.0 != f[0].0) {
        println!("décalage +{off} : A {f:?} / autres {o:?}");
      }
    }
  }

  /// Fiche de stats : emplacements `01 07` (voir `read_slot`), résumé de saison, bloc de notes, `01` et fiche suivante.
  fn stats_record(d: &mut Vec<u8>, slots: &[[u16; 6]], entries: &[(u16, u8)], notes: &[u8], next: u32) {
    for &[sum, minutes, starts, subs, rated, goals] in slots {
      let mut s = vec![0u8; 155];
      s[0..2].copy_from_slice(&sum.to_le_bytes());
      s[2..4].copy_from_slice(&minutes.to_le_bytes());
      s[4] = starts as u8;
      s[5] = subs as u8;
      s[6] = rated as u8;
      s[7] = goals as u8;
      s[89..91].copy_from_slice(&(goals * 90).to_le_bytes());
      d.extend_from_slice(&[1, 7]);
      d.extend_from_slice(&s);
    }
    for &(sum, apps) in entries {
      d.extend_from_slice(&[2]);
      d.extend_from_slice(&sum.to_le_bytes());
      d.extend_from_slice(&[12, apps, 1, 1, apps]);
    }
    d.push(0x10);
    for _ in notes.len()..16 {
      d.extend_from_slice(&[0, 0, 0]);
    }
    for &n in notes {
      d.extend_from_slice(&[n, 0x12, 7]);
    }
    d.push(1);
    d.extend_from_slice(&next.to_le_bytes());
    d.extend_from_slice(&[0xff; 4]);
    d.extend_from_slice(&[0; 40]);
  }

  /// La fiche du joueur X suit le repère « 01 X+1 » ; sans emplacement, la note vient du résumé de saison.
  #[test]
  fn reads_season_ratings() {
    let mut d = vec![0u8; 16];
    stats_record(&mut d, &[], &[], &[], 42566);
    // Oyarzábal (id 42565) : 538/8 en liga + 72/1 en coupe = 6,778
    stats_record(&mut d, &[], &[(538, 8), (72, 1)], &[72, 64, 62, 78, 67, 65, 66, 68, 68], 42567);
    stats_record(&mut d, &[], &[], &[70], 42568);
    let r = season_stats(&d);
    assert_eq!((r[&42565].rating_sum, r[&42565].rated), (610, 9));
    assert_eq!(r[&42566].rated, 0);
  }

  /// Emplacements : sélection, liga, coupe, total (= liga + coupe), saison passée.
  #[test]
  fn picks_season_total_slot() {
    let mut d = vec![0u8; 16];
    stats_record(&mut d, &[], &[], &[], 10250);
    let slots = [[135, 180, 2, 0, 2, 0], [1269, 1007, 7, 19, 19, 6], [148, 57, 1, 1, 2, 0], [1417, 1064, 8, 20, 21, 6], [403, 149, 0, 7, 6, 1]];
    stats_record(&mut d, &slots, &[(1417, 21)], &[67, 70], 10251);
    // un seul emplacement : c'est le total
    stats_record(&mut d, &[[1388, 1710, 19, 0, 19, 4]], &[], &[73], 10252);
    // total = liga + coupe, avec un emplacement étranger glissé entre elles et le total
    let kubo = [[62, 90, 1, 0, 1, 0], [925, 820, 9, 11, 14, 1], [341, 409, 4, 2, 5, 0], [841, 585, 3, 9, 12, 4], [1266, 1229, 13, 13, 19, 1]];
    stats_record(&mut d, &kubo, &[], &[66], 10253);
    stats_record(&mut d, &[], &[], &[70], 10254);
    let r = season_stats(&d);
    let kone = r[&10249];
    assert_eq!((kone.minutes, kone.starts, kone.subs, kone.goals, kone.rated, kone.rating_sum, kone.xg), (1064, 8, 20, 6, 21, 1417, 540));
    assert_eq!((r[&10250].starts, r[&10250].goals), (19, 4));
    assert_eq!((r[&10251].starts, r[&10251].subs, r[&10251].rated), (13, 13, 19));
  }

  #[test]
  fn reads_advanced_stats_offsets() {
    let mut slot = vec![0u8; 155];
    slot[73..75].copy_from_slice(&7u16.to_le_bytes());
    slot[123..125].copy_from_slice(&33u16.to_le_bytes());
    slot[127..129].copy_from_slice(&350u16.to_le_bytes());
    let s = read_slot(&slot, 0);
    assert_eq!((s.key_passes, s.pressures_completed, s.np_xg), (7, 33, 350));
  }

  /// Sur une sauvegarde déjà décompressée : `FM_RAW=save.bin FM_IDS=42565,33445 cargo test --release season_stats_raw -- --ignored --nocapture`
  #[test]
  #[ignore]
  fn season_stats_raw() {
    let d = std::fs::read(std::env::var("FM_RAW").expect("FM_RAW")).unwrap();
    let r = season_stats(&d);
    println!("{} joueurs notés, {} avec minutes", r.values().filter(|v| v.rated > 0).count(), r.values().filter(|v| v.minutes > 0).count());
    for id in std::env::var("FM_IDS").unwrap_or_default().split(',').filter_map(|s| s.parse::<u32>().ok()) {
      println!("{id}: {:?}", r.get(&id));
    }
  }

  #[test]
  fn detects_player_block() {
    let mut d = vec![0u8; 8];
    d.extend_from_slice(&[1; 15]);
    d.extend_from_slice(&[50; 54]);
    d.extend_from_slice(&[0, 0, 0, 0, 0, 83, 0, 0xcb, 0x07, 1, 0, 0x6c, 0x07]);
    d.extend_from_slice(&[0; 40]);
    assert!(is_block(&d, 8));
    assert!(!is_block(&d, 9));
  }

  fn date(year: u16, day: u16) -> GameDate {
    GameDate { day, year }
  }

  fn push_date(d: &mut Vec<u8>, g: Option<GameDate>) {
    match g {
      Some(g) => {
        d.extend_from_slice(&g.day.to_le_bytes());
        d.extend_from_slice(&g.year.to_le_bytes());
      }
      None => d.extend_from_slice(&EMPTY_DATE),
    }
  }

  /// Contrat : en-tête `FF×8 [fin][début][4 octets] 00×6`, `entries` entrées de 29 octets, `00 [date][u32] 00×11`,
  /// puis l'ancre `[date][?][joueur + 1][équipe] 00×4 [salaire] 01 ?? 00`.
  fn contract_record(d: &mut Vec<u8>, player: u32, team: u32, start: Option<GameDate>, end: GameDate, entries: usize, renewed: bool) {
    d.extend_from_slice(&[0; 16]);
    d.extend_from_slice(&[0xff; 8]);
    push_date(d, Some(end));
    push_date(d, start);
    d.extend_from_slice(&[3, 0, 3, 0, 0, 0, 0, 0, 0, 0]);
    for _ in 0..entries {
      let mut e = [0u8; 29];
      e[0] = 7;
      e[13..17].copy_from_slice(&[0xf2, 0, 0xed, 7]);
      e[17..21].copy_from_slice(&[0xf2, 0x48, 0xed, 7]);
      d.extend_from_slice(&e);
    }
    d.push(0);
    push_date(d, Some(date(2026, 194)));
    d.extend_from_slice(&[0; 15]);
    push_date(d, renewed.then(|| date(2029, 185)));
    d.push(0);
    d.extend_from_slice(&(player + 1).to_le_bytes());
    d.extend_from_slice(&team.to_le_bytes());
    d.extend_from_slice(&[0; 4]);
    d.extend_from_slice(&(1000 + team).to_le_bytes());
    d.extend_from_slice(&[1, 0, 0]);
  }

  #[test]
  fn reads_contracts_with_entries() {
    let mut d = vec![0u8; 64];
    contract_record(&mut d, 42, 1415, Some(date(2024, 182)), date(2031, 181), 0, false);
    // partie avancée : entrées glissées entre l'en-tête et la fin de l'enregistrement
    contract_record(&mut d, 42, 1416, Some(date(2022, 200)), date(2032, 182), 3, false);
    // offre non signée (sans date de début), contrat d'un autre joueur, contrat prolongé (date en tête)
    contract_record(&mut d, 42, 1515, None, date(2032, 182), 0, false);
    contract_record(&mut d, 43, 1600, Some(date(2024, 182)), date(2030, 181), 0, false);
    contract_record(&mut d, 42, 1700, Some(date(2026, 194)), date(2031, 181), 1, true);
    d.extend_from_slice(&[0; 32]);
    let c = contracts_between(&d, 0, d.len(), 42);
    let got: Vec<(u32, GameDate, Option<GameDate>, u32)> = c.iter().map(|c| (c.team, c.start, c.end, c.wage)).collect();
    assert_eq!(
      got,
      [
        (1415, date(2024, 182), Some(date(2031, 181)), 2415),
        (1416, date(2022, 200), Some(date(2032, 182)), 2416),
        (1700, date(2026, 194), Some(date(2031, 181)), 2700),
      ]
    );
  }

  fn player_with(team: u32, contracts: Vec<Contract>) -> RawPlayer {
    RawPlayer {
      id: 1,
      block: 0,
      marker: 0,
      name: String::new(),
      first_name: String::new(),
      last_name: String::new(),
      birth: date(2005, 1),
      nation: 0,
      positions: Vec::new(),
      values: Vec::new(),
      value: None,
      ca: 0,
      pa: 0,
      team,
      contracts,
    }
  }

  fn signed(team: u32, start: GameDate, end: GameDate) -> Contract {
    Contract { team, start, end: Some(end), wage: team }
  }

  /// Prêt : contrat avec l'équipe d'accueil signé après le contrat d'origine ; équipe affiliée : contrat miroir.
  #[test]
  fn tells_loans_from_affiliates() {
    let club = [10, 11];
    let loaned = player_with(90, vec![signed(10, date(2024, 182), date(2030, 181)), signed(90, date(2026, 194), date(2027, 181))]);
    assert!(loaned.loaned_by(10, &club));
    assert_eq!(loaned.owner_contract().map(|c| c.team), Some(10));
    assert_eq!(loaned.loan_owner_outside(10).map(|c| c.team), None);
    // prêté sans contrat lu avec l'équipe d'accueil
    assert!(player_with(90, vec![signed(10, date(2024, 182), date(2030, 181))]).loaned_by(10, &club));
    let affiliate = player_with(90, vec![signed(10, date(2024, 182), date(2030, 181)), signed(90, date(2024, 182), date(2030, 181))]);
    assert!(!affiliate.loaned_by(10, &club));
    assert_eq!(affiliate.owner_contract().map(|c| c.team), Some(10));
    assert_eq!(affiliate.loan_owner_outside(10).map(|c| c.team), None);
    // joueur prêté au club : le contrat d'origine (ailleurs) finit plus tard
    let loaned_in = player_with(10, vec![signed(70, date(2023, 182), date(2030, 181)), signed(10, date(2026, 194), date(2027, 181))]);
    assert!(!loaned_in.loaned_by(10, &club));
    assert_eq!(loaned_in.loan_owner().map(|c| c.team), Some(70));
    assert_eq!(loaned_in.loan_owner_outside(10).map(|c| c.team), Some(70));
  }

  /// Contrat en cours : le premier à finir parmi ceux qui ne sont pas échus (le suivant est déjà signé).
  #[test]
  fn picks_running_contract() {
    let p = player_with(
      10,
      vec![signed(10, date(2020, 182), date(2025, 181)), signed(10, date(2017, 69), date(2031, 181)), signed(10, date(2026, 183), date(2027, 181))],
    );
    let today = Some(date(2026, 241));
    assert_eq!(p.contract_with(10, today).and_then(|c| c.end), Some(date(2027, 181)));
    assert!(p.contract_with(20, today).is_none());
  }

  /// Repère de fiche : 2ᵉ octet de 0 à 6 (Ada Arık : 2), 4ᵉ octet de 1 à 16 (Karsten Dewilde : 5),
  /// 5ᵉ octet de 1 à 16 (1 dans les premières sauvegardes, 2-3 après mise à jour / joueurs générés), date de naissance valide.
  #[test]
  fn marker_accepts_flag_byte() {
    let marker = |flag: u8, kind: u8, ver: u8| {
      let mut d = vec![0u8; 26];
      // date de naissance valide à q - 9 (jour 39, année 1995)
      d[0..4].copy_from_slice(&[39, 0, 0xcb, 0x07]);
      d[9..15].copy_from_slice(&[0, flag, 0, kind, ver, 0xad]);
      d
    };
    assert!(is_marker(&marker(0, 3, 1), 9));
    assert!(is_marker(&marker(2, 5, 2), 9));
    assert!(is_marker(&marker(6, 16, 3), 9));
    assert!(!is_marker(&marker(7, 3, 1), 9));
    assert!(!is_marker(&marker(0, 0, 1), 9));
    assert!(!is_marker(&marker(0, 17, 1), 9));
    assert!(!is_marker(&marker(0, 3, 0), 9));
    assert!(!is_marker(&marker(0, 3, 17), 9));
    // 1er octet à 01 (James Simpson, ~7 % des fiches : surtout des joueurs générés)
    let mut d = marker(2, 3, 3);
    d[9] = 1;
    assert!(is_marker(&d, 9));
    d[9] = 2;
    assert!(!is_marker(&d, 9));
    // date de naissance invalide : écartée
    let mut bad = marker(0, 3, 1);
    bad[0..4].copy_from_slice(&[0, 0, 0, 0]);
    assert!(!is_marker(&bad, 9));
  }

  /// Fiche club (voir `parse_clubs`) suivie, `gap` octets plus loin, de sa liste d'équipes `00 FF kind n`.
  fn club_record(d: &mut Vec<u8>, id: u32, flag: u8, name: &str, gap: usize, kind: u8, teams: &[u32]) {
    let mut r = vec![0u8; 43];
    r[0..4].copy_from_slice(&id.to_le_bytes());
    r[4..8].copy_from_slice(&(id + 100).to_le_bytes());
    r[8..12].copy_from_slice(&(id + 100).to_le_bytes());
    for at in [13, 21, 25] {
      r[at..at + 4].copy_from_slice(&139u32.to_le_bytes());
    }
    r[17..21].copy_from_slice(&NONE.to_le_bytes());
    r[36] = flag;
    r[39..43].copy_from_slice(&(name.len() as u32).to_le_bytes());
    d.extend_from_slice(&r);
    d.extend_from_slice(name.as_bytes());
    d.extend_from_slice(&0u32.to_le_bytes());
    d.extend(std::iter::repeat_n(7u8, gap));
    d.extend_from_slice(&[0, 0xff, kind, teams.len() as u8]);
    for t in teams {
      d.extend_from_slice(&t.to_le_bytes());
    }
    d.extend_from_slice(&[9; 16]);
  }

  #[test]
  fn reads_clubs_with_flags_and_women_sections() {
    let mut d = vec![9u8; 8];
    // drapeau hors plage, nom illisible : ignorés
    club_record(&mut d, 5, 0x20, "Faux", 10, 0, &[1]);
    club_record(&mut d, 6, 0x13, "\u{1}\u{2}", 10, 0, &[2]);
    club_record(&mut d, 378, 0x10, "Chelsea", 100, 0, &[510, 39224]);
    // drapeau 0x12 et liste lointaine (Manchester United : 36 Ko)
    club_record(&mut d, 427, 0x12, "Manchester United", 36_000, 0, &[559, 39309, 39310]);
    // section féminine : même nom, liste `00 FF 01 n`
    club_record(&mut d, 28472, 0x10, "Chelsea", 1_500, 1, &[29455, 74671]);
    // section féminine suivie d'une liste `00` étrangère (Angel City) : la première liste l'emporte
    club_record(&mut d, 29873, 0x10, "Angel City FC", 150, 1, &[31201, 76395]);
    d.truncate(d.len() - 16);
    d.extend(std::iter::repeat_n(7u8, 250));
    d.extend_from_slice(&[0, 0xff, 0, 1]);
    d.extend_from_slice(&31202u32.to_le_bytes());
    d.extend_from_slice(&[0; 64]);
    let clubs = parse_clubs(&d);
    let got: Vec<(u32, &str, &[u32], bool)> = clubs.iter().map(|c| (c.id, c.name.as_str(), c.teams.as_slice(), c.women)).collect();
    assert_eq!(
      got,
      vec![
        (378, "Chelsea", &[510, 39224][..], false),
        (427, "Manchester United", &[559, 39309, 39310][..], false),
        (28472, "Chelsea", &[29455, 74671][..], true),
        (29873, "Angel City FC", &[31201, 76395][..], true),
      ]
    );
  }

  #[test]
  fn reads_ability() {
    let mut d = vec![0u8; 40];
    d[16..18].copy_from_slice(&194u16.to_le_bytes());
    d[18..20].copy_from_slice(&197u16.to_le_bytes());
    assert_eq!((ability_at(&d, 40, CA_OFFSET), ability_at(&d, 40, PA_OFFSET)), (194, 197));
    // hors de 1-200 ou avant le début : inconnu
    d[18..20].copy_from_slice(&65535u16.to_le_bytes());
    assert_eq!(ability_at(&d, 40, PA_OFFSET), 0);
    assert_eq!(ability_at(&d, 10, CA_OFFSET), 0);
  }

  #[test]
  fn next_marker_prefers_matching_id_guard() {
    let mut d = vec![0u8; 2000];
    let write_identity = |d: &mut [u8], pos: usize, id: u32, kind: u8| {
      d[pos - 100..pos - 96].copy_from_slice(&(id + 1).to_le_bytes());
      // nom légal vide (longueur 0) à pos - 13, date de naissance valide à pos - 9
      d[pos - 9..pos - 5].copy_from_slice(&[100, 0, 0xd4, 0x07]);
      d[pos..pos + 6].copy_from_slice(&[0, 2, 0, kind, 1, 0x83]);
    };
    // deux fiches imbriquées : d'abord celle du joueur 10, puis celle du joueur 11
    write_identity(&mut d, 500, 10, 3);
    write_identity(&mut d, 900, 11, 5);
    assert_eq!(next_marker(&d, 100, 11).map(|(m, _)| m), Some(900));
    assert_eq!(next_marker(&d, 100, 10).map(|(m, _)| m), Some(500));
    // sans garde correspondante : repli sur le premier repère valide
    assert_eq!(next_marker(&d, 100, 99).map(|(m, _)| m), Some(500));
  }

  #[test]
  fn identity_belongs_to_one_block() {
    let raw = |id: u32, block: usize, marker: usize| RawPlayer {
      id,
      block,
      marker,
      name: String::new(),
      first_name: String::new(),
      last_name: String::new(),
      birth: GameDate { day: 1, year: 2000 },
      nation: 0,
      positions: Vec::new(),
      values: Vec::new(),
      value: None,
      ca: 0,
      pa: 0,
      team: 0,
      contracts: Vec::new(),
    };
    let mut d = vec![0u8; 4000];
    // fiche à 3000 avec l'identifiant 11 (+ 1) ; fiche à 3500 sans garde
    d[2900..2904].copy_from_slice(&12u32.to_le_bytes());
    let ids = |v: Vec<RawPlayer>| v.iter().map(|p| p.id).collect::<Vec<_>>();
    // bloc sans fiche (10) puis le vrai propriétaire (11) : le premier est écarté
    assert_eq!(ids(unique_identities(&d, vec![raw(10, 0, 3000), raw(11, 1000, 3000)])), [11]);
    // le propriétaire passe avant un faux bloc glissé entre lui et sa fiche
    assert_eq!(ids(unique_identities(&d, vec![raw(11, 0, 3000), raw(12, 2000, 3000)])), [11]);
    // sans garde : le bloc le plus proche
    assert_eq!(ids(unique_identities(&d, vec![raw(20, 0, 3500), raw(21, 2000, 3500), raw(22, 3000, 3500)])), [22]);
  }

  /// Fiche de match : noms, `MATCH_KEY`, deux u32, stade, équipes à domicile et à l'extérieur.
  fn fixture(d: &mut Vec<u8>, name: &str, short: &str, home: u32, away: u32) {
    d.extend_from_slice(&[0x77; 20]);
    for s in [name, short] {
      d.extend_from_slice(&(s.len() as u32).to_le_bytes());
      d.extend_from_slice(s.as_bytes());
    }
    d.push(2);
    d.extend_from_slice(&MATCH_KEY);
    d.extend_from_slice(&[0x5b, 0, 0, 0, 0xbd, 2, 0, 0]);
    d.extend_from_slice(&5u32.to_le_bytes());
    d.extend_from_slice(b"Stade");
    d.extend_from_slice(&[3, 2]);
    d.extend_from_slice(&home.to_le_bytes());
    d.extend_from_slice(&[2, 0xbd, 2, 0, 0, 0, 0, 1, 0xca, 1, 0, 0, 0xbd, 2, 0, 0, 0, 3, 2]);
    d.extend_from_slice(&away.to_le_bytes());
    d.extend_from_slice(&[0x66; 40]);
  }

  #[test]
  fn names_leagues_from_fixtures() {
    let mut d = Vec::new();
    fixture(&mut d, "Sky Bet Championship", "EFL Championship", 584, 496);
    fixture(&mut d, "Sky Bet Championship", "EFL Championship", 591, 604);
    // amical et coupe : écartés ; match contre une équipe d'un autre championnat : ignoré
    fixture(&mut d, "Friendly", "Friendly", 584, 591);
    fixture(&mut d, "Emirates FA Cup", "FA Cup", 496, 604);
    fixture(&mut d, "Premier League", "Premier League", 604, 1);
    let matches = match_competitions(&d);
    assert_eq!(matches.values().map(Vec::len).sum::<usize>(), 5);
    assert_eq!(matches[&591][0].away, 604);
    let title = league_title(&[584, 496, 591, 604], &matches);
    assert_eq!(title, Some(("Sky Bet Championship".to_string(), "EFL Championship".to_string())));
    // moins de la moitié des équipes reçoivent un match du championnat : nom inconnu
    assert_eq!(league_title(&[584, 496, 591, 604, 1, 2, 3, 4, 5], &matches), None);
  }

  #[test]
  fn tells_league_rules() {
    for name in ["eng_prem", "esp_second_b_group", "fra_national_2_region", "aut_first_16_teams", "tur_super_league", "ned_first_no_relegation"] {
      assert!(is_league_rule(name), "{name}");
    }
    for name in ["eng_fa_cup", "eur_champions_cup_2024", "ger_u19_first", "wmn_eng_prem", "eng_charity", "rus_reserve_m_league_a", "usa_all_stars", "wc_qualifying", "bra_copa_verde", "bra_north_east_regional_champ"] {
      assert!(!is_league_rule(name), "{name}");
    }
  }

  /// Nom de règle (`elif 01 1A [longueur][nom]`) puis remplissage.
  fn rules_name(d: &mut Vec<u8>, name: &str) {
    d.extend_from_slice(&RULES_KEY);
    d.extend_from_slice(&(name.len() as u32).to_le_bytes());
    d.extend_from_slice(name.as_bytes());
  }

  fn simple_competition(d: &mut Vec<u8>, name: &str, teams: &[u32]) {
    rules_name(d, name);
    d.extend(std::iter::repeat_n(9u8, 142));
    d.push(1);
    d.extend_from_slice(&(teams.len() as u32).to_le_bytes());
    for &t in teams {
      d.push(0);
      d.extend_from_slice(&t.to_le_bytes());
    }
    d.extend_from_slice(&[7; 700]);
  }

  fn detailed_competition(d: &mut Vec<u8>, name: &str, n: u32, teams: &[u32]) {
    rules_name(d, name);
    d.extend_from_slice(b"CvSX\x01\x11\x25");
    d.extend_from_slice(&DETAILED_KEY);
    d.extend_from_slice(&[0x19, 0xef, 0xd4, 0x0f, 0, 0xff, 0xff, 0xff]);
    d.extend_from_slice(&[1, 0xad, 0, 0, 0]);
    d.extend_from_slice(&n.to_le_bytes());
    for (i, &t) in teams.iter().enumerate() {
      d.push(0);
      d.extend_from_slice(&t.to_le_bytes());
      d.push(0);
      // saison commencée : une équipe (l'adversaire) à la place de FFFFFFFF pour la moitié des entrées
      let other = if i % 2 == 1 { teams[i - 1] } else { NONE };
      d.extend_from_slice(&other.to_le_bytes());
      d.extend_from_slice(&[0xff; 2]);
      d.extend_from_slice(&[3; 40]);
    }
    d.extend_from_slice(&[7; 700]);
  }

  #[test]
  fn reads_leagues() {
    let club = |id: u32, nation: u32, teams: Vec<u32>, women: bool| RawClub {
      id,
      name: format!("Club {id}"),
      short_name: String::new(),
      nation,
      teams,
      women,
    };
    // clubs 0-7 : Espagne ; 8-14 : Brésil ; 15 : section féminine
    let mut clubs: Vec<RawClub> = (0..15).map(|i| club(i, if i < 8 { 170 } else { 189 }, vec![100 + i, 200 + i], false)).collect();
    clubs.push(club(15, 170, vec![300], true));
    let firsts = |r: std::ops::Range<u32>| r.map(|i| 100 + i).collect::<Vec<u32>>();
    let mut d = vec![0u8; 64];
    // catalogue : nom sans liste d'équipes
    rules_name(&mut d, "esp_first");
    d.extend_from_slice(&[0; 800]);
    detailed_competition(&mut d, "esp_first", 8, &firsts(0..8));
    // même objet relu : ignoré
    detailed_competition(&mut d, "esp_first", 8, &firsts(0..8));
    // coupe incomplète, coupe simple, championnat réserve, championnat féminin : ignorés
    detailed_competition(&mut d, "esp_super", 9, &firsts(0..8));
    simple_competition(&mut d, "esp_cup", &firsts(0..8));
    simple_competition(&mut d, "esp_second", &(200..208).collect::<Vec<u32>>());
    simple_competition(&mut d, "esp_third", &[300, 300, 300, 300, 300, 300]);
    // championnat d'État : secondaire pour les clubs du championnat national, seul championnat du club 14
    simple_competition(&mut d, "bra_state_sao", &firsts(8..15));
    simple_competition(&mut d, "bra_nat_first", &firsts(8..14));
    let (leagues, of_club) = parse_leagues(&d, &clubs);
    let names: Vec<(&str, u32)> = leagues.iter().map(|l| (l.name.as_str(), l.nation)).collect();
    assert_eq!(names, [("esp_first", 170), ("bra_state_sao", 189), ("bra_nat_first", 189)]);
    let mut want = vec![Some(0); 8];
    want.extend([Some(2); 6]);
    want.extend([Some(1), None]);
    assert_eq!(of_club, want);
  }

  #[test]
  fn reads_header_with_multiple_managers() {
    let club = |id: u32, name: &str, short: &str| RawClub {
      id,
      name: name.into(),
      short_name: short.into(),
      nation: 145,
      teams: vec![id + 100],
      women: false,
    };
    let push_text = |d: &mut Vec<u8>, s: &str| {
      d.extend_from_slice(&(s.len() as u32).to_le_bytes());
      d.extend_from_slice(s.as_bytes());
    };
    let clubs = vec![club(1575, "Rot-Weiss Essen 1907", "RW Essen"), club(935, "SC Preußen Münster", "Münster")];

    // 1 entraîneur
    let mut single = vec![0u8; 32];
    single.push(1);
    push_text(&mut single, "Nathan Thibaudeau");
    push_text(&mut single, "RW Essen");
    single.extend_from_slice(&2249u32.to_le_bytes());
    single.extend_from_slice(&[0xbb, 0x1a, 0xea, 0x07]); // jour 187, 2026
    assert_eq!(parse_header(&single, &clubs), ("Nathan Thibaudeau".into(), Some(1575), Some(date(2026, 187))));

    // 2 entraîneurs humains : la date suit le second
    let mut multi = vec![0u8; 32];
    multi.push(2);
    push_text(&mut multi, "Nathan Thibaudeau");
    push_text(&mut multi, "RW Essen");
    multi.extend_from_slice(&2249u32.to_le_bytes());
    push_text(&mut multi, "Wilfried Polet");
    push_text(&mut multi, "Münster");
    multi.extend_from_slice(&935u32.to_le_bytes());
    multi.extend_from_slice(&[0xbb, 0x1a, 0xea, 0x07]);
    assert_eq!(parse_header(&multi, &clubs), ("Nathan Thibaudeau".into(), Some(1575), Some(date(2026, 187))));

    // 2ᵉ entraîneur sans club (nom vide)
    let mut unemployed = vec![0u8; 32];
    unemployed.push(2);
    push_text(&mut unemployed, "Nathan Thibaudeau");
    push_text(&mut unemployed, "RW Essen");
    unemployed.extend_from_slice(&2249u32.to_le_bytes());
    push_text(&mut unemployed, "Wilfried Polet");
    push_text(&mut unemployed, "");
    unemployed.extend_from_slice(&NONE.to_le_bytes());
    unemployed.extend_from_slice(&[0xbb, 0x1a, 0xea, 0x07]);
    assert_eq!(parse_header(&unemployed, &clubs), ("Nathan Thibaudeau".into(), Some(1575), Some(date(2026, 187))));
  }
}
