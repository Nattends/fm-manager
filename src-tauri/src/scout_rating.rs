//! Notes de toute la base de scouting, calculées en Rust sur tous les cœurs.
//!
//! Même calcul que `rateWith` / `fastScore` (src/domain/rating.ts, src/domain/scouting.ts), avec les mêmes opérations
//! dans le même ordre (somme pondérée des attributs affichés, division par le poids total, courbe de notation,
//! facteur de familiarité, arrondi au dixième) : les notes sont identiques à celles de l'interface. Le front envoie les
//! rôles déjà préparés (index des valeurs, poids, poids total, postes), la courbe et la table des facteurs de
//! familiarité ; il garde son propre calcul en repli.

use serde::Deserialize;
use std::sync::{Arc, Mutex};

/// Partie fixe d'une fiche joueur `FMS8` / `FMS9`, puis `FMSA` (voir `scouting_snapshot`), avant le nom [u8 + texte].
const RECORD_FIXED: usize = 141;
const RECORD_FIXED_ADVANCED: usize = 147;
const POSITIONS: usize = 15;
const VALUES: usize = 54;

/// Base de scouting décodée : postes et attributs affichés de tous les joueurs (dans l'ordre des index), leurs autres
/// champs utiles aux calculs, et le championnat de chaque club.
pub struct Matrix {
  /// Date d'enregistrement de la base (ms, en-tête) et nombre de joueurs : identité de la base côté front.
  pub(crate) refreshed_at: u64,
  pub(crate) count: usize,
  /// Familiarité brute (1-20), `POSITIONS` par joueur.
  pub(crate) positions: Vec<u8>,
  /// Attribut affiché (1-20), `VALUES` par joueur.
  shown: Vec<u8>,
  pub(crate) players: Vec<Player>,
  /// Championnat de chaque club (-1 = inconnu), nombre de championnats.
  pub(crate) club_league: Vec<i32>,
  pub(crate) leagues: usize,
}

/// Date du jeu (jour de l'année, année).
#[derive(Clone, Copy, Debug, Deserialize, PartialEq)]
pub struct GameDate {
  pub day: u16,
  pub year: u16,
}

/// Stats de la saison (comme `SeasonStats` côté front ; xG et xA déjà divisés par 100).
#[derive(Clone, Copy, Debug, Default)]
pub struct Stats {
  pub minutes: f64,
  pub starts: f64,
  pub subs: f64,
  pub goals: f64,
  pub assists: f64,
  pub pom: f64,
  pub passes: f64,
  pub passes_done: f64,
  pub tackles: f64,
  pub tackles_won: f64,
  pub fouls: f64,
  pub fouled: f64,
  pub offsides: f64,
  pub dribbles: f64,
  pub shots: f64,
  pub shots_on_target: f64,
  pub xg: f64,
  pub xa: f64,
  pub aerials: f64,
  pub aerials_won: f64,
  pub crosses: f64,
  pub crosses_done: f64,
  pub saves: f64,
  pub conceded: f64,
  /// Présents seulement dans les bases FMSA et suivantes.
  pub key_passes: Option<f64>,
  pub pressures_completed: Option<f64>,
  pub np_xg: Option<f64>,
}

/// Champs d'un joueur utilisés par les calculs (comme `ScoutPlayer`, mêmes conversions que `readPlayer`).
#[derive(Clone, Debug)]
pub struct Player {
  pub birth: GameDate,
  pub club: i32,
  pub owner: i32,
  pub contract_end: Option<GameDate>,
  pub wage: Option<f64>,
  pub value: Option<f64>,
  pub avg_rating: Option<f64>,
  /// Pied fort (`scoutFoot`) : 0 les deux, 1 gauche, 2 droit (ordre alphabétique de « both », « left », « right »).
  pub foot: u8,
  /// None sans minute jouée.
  pub stats: Option<Stats>,
  pub ca: Option<u8>,
  pub pa: Option<u8>,
}

static CACHE: Mutex<Option<Arc<Matrix>>> = Mutex::new(None);

/// Attribut affiché (1-20) d'une valeur brute (1-100), comme `displayValue`.
fn displayed(raw: u8) -> u8 {
  (raw as f64 / 5.0).round().clamp(1.0, 20.0) as u8
}

/// `Math.round` de JavaScript : au plus proche, les demis vers +∞ (-2,5 → -2), contrairement à `f64::round`.
pub fn js_round(x: f64) -> f64 {
  let f = x.floor();
  let r = if x - f >= 0.5 { f + 1.0 } else { f };
  // de -0,5 à -0 : « -0 », comme JavaScript
  if r == 0.0 && x.is_sign_negative() { -0.0 } else { r }
}

/// Euros pour une livre (`EUR_PER_GBP`).
const EUR_PER_GBP: f64 = 1.1641;
const NONE: u32 = u32::MAX;

fn u16_at(r: &[u8], at: usize) -> u16 {
  u16::from_le_bytes([r[at], r[at + 1]])
}
fn u32_at(r: &[u8], at: usize) -> u32 {
  u32::from_le_bytes([r[at], r[at + 1], r[at + 2], r[at + 3]])
}
fn date_at(r: &[u8], at: usize) -> Option<GameDate> {
  let (day, year) = (u16_at(r, at), u16_at(r, at + 2));
  (year != 0).then_some(GameDate { day, year })
}

/// Fiche fixe d'un joueur `FMS8` à `FMSA` (voir `readPlayer`).
fn read_player(r: &[u8], advanced: bool) -> Player {
  let at = POSITIONS + VALUES;
  let index = |v: u32| if v == NONE { -1 } else { v as i32 };
  // [naissance 4][nation 2][club 4][propriétaire 4][fin de contrat 4][salaire 4][valeur 4][notes 2 + 1][stats…]
  let wage = u32_at(r, at + 18) as f64;
  let raw_value = u32_at(r, at + 22);
  let rating_sum = u16_at(r, at + 26) as f64;
  let rated = r[at + 28] as f64;
  let s = at + 29;
  let minutes = u16_at(r, s);
  let u = |k: usize| u16_at(r, s + 7 + 2 * k) as f64;
  let stats = (minutes != 0).then(|| Stats {
    minutes: minutes as f64,
    starts: r[s + 2] as f64,
    subs: r[s + 3] as f64,
    goals: r[s + 4] as f64,
    assists: r[s + 5] as f64,
    pom: r[s + 6] as f64,
    passes: u(0),
    passes_done: u(1),
    tackles: u(2),
    tackles_won: u(3),
    fouls: u(9),
    fouled: u(10),
    offsides: u(13),
    dribbles: u(4),
    shots: u(5),
    shots_on_target: u(6),
    xg: u(7) / 100.0,
    xa: u(8) / 100.0,
    aerials: u(11),
    aerials_won: u(12),
    crosses: u(14),
    crosses_done: u(15),
    saves: r[s + 39] as f64,
    conceded: r[s + 40] as f64,
    key_passes: advanced.then(|| u16_at(r, s + 41) as f64),
    pressures_completed: advanced.then(|| u16_at(r, s + 43) as f64),
    np_xg: advanced.then(|| u16_at(r, s + 45) as f64 / 100.0),
  });
  let ability = s + if advanced { 47 } else { 41 };
  Player {
    birth: date_at(r, at).unwrap_or(GameDate { day: 1, year: 2000 }),
    club: index(u32_at(r, at + 6)),
    owner: index(u32_at(r, at + 10)),
    contract_end: date_at(r, at + 14),
    wage: (wage > 0.0).then(|| js_round(wage * EUR_PER_GBP / 100.0) * 100.0),
    value: (raw_value != NONE).then(|| js_round(raw_value as f64 * EUR_PER_GBP / 1000.0) * 1000.0),
    avg_rating: (rated > 0.0).then(|| js_round(rating_sum / rated / 10.0 * 100.0) / 100.0),
    foot: {
      // pieds : valeurs brutes 24 (gauche) et 25 (droit), comme `footFrom`
      let (left, right) = (r[POSITIONS + 24], r[POSITIONS + 25]);
      if left.min(right) >= 80 { 0 } else if left > right { 1 } else { 2 }
    },
    stats,
    ca: Some(r[ability]).filter(|&v| v != 0),
    pa: Some(r[ability + 1]).filter(|&v| v != 0),
  }
}

/// Lit une base `FMS8` à `FMSA` ; None pour un autre format (le front calcule alors lui-même).
pub fn matrix(d: &[u8]) -> Option<Matrix> {
  let advanced = match d.get(..4)? {
    b"FMS8" | b"FMS9" => false,
    b"FMSA" => true,
    _ => return None,
  };
  let record_fixed = if advanced { RECORD_FIXED_ADVANCED } else { RECORD_FIXED };
  let refreshed_at = u64::from_le_bytes(d.get(4..12)?.try_into().ok()?);
  let leagues = {
    // championnats : juste avant les clubs, après l'en-tête [chemin][date]
    let at = 12 + 2 + u16::from_le_bytes(d.get(12..14)?.try_into().ok()?) as usize + 4;
    u16::from_le_bytes(d.get(at..at + 2)?.try_into().ok()?) as usize
  };
  let mut p = crate::scout_archive::clubs_at(d)?;
  let clubs = u32::from_le_bytes(d.get(p..p + 4)?.try_into().ok()?) as usize;
  p += 4;
  let mut club_league = Vec::with_capacity(clubs);
  for _ in 0..clubs {
    let league = u16::from_le_bytes(d.get(p + 2..p + 4)?.try_into().ok()?) as usize;
    club_league.push(if league < leagues { league as i32 } else { -1 });
    p += 6 + u16::from_le_bytes(d.get(p + 4..p + 6)?.try_into().ok()?) as usize;
  }
  let count = u32::from_le_bytes(d.get(p..p + 4)?.try_into().ok()?) as usize;
  p += 4;
  let mut positions = Vec::with_capacity(count * POSITIONS);
  let mut shown = Vec::with_capacity(count * VALUES);
  let mut players = Vec::with_capacity(count);
  for _ in 0..count {
    let record = d.get(p..p + record_fixed + 1)?;
    positions.extend_from_slice(&record[..POSITIONS]);
    shown.extend(record[POSITIONS..POSITIONS + VALUES].iter().map(|&v| displayed(v)));
    players.push(read_player(record, advanced));
    p += record_fixed + 1 + record[record_fixed] as usize;
  }
  (p <= d.len()).then_some(Matrix { refreshed_at, count, positions, shown, players, club_league, leagues })
}

/// Garde en mémoire la base qui vient d'être lue (appelé quand le front la charge).
pub fn remember(d: &[u8]) {
  let m = matrix(d).map(Arc::new);
  *CACHE.lock().unwrap_or_else(|e| e.into_inner()) = m;
}

/// Base en mémoire, quelle qu'elle soit (le classement Moneyball vérifie lui-même qu'il s'agit de la sienne).
pub fn cached() -> Option<Arc<Matrix>> {
  CACHE.lock().unwrap_or_else(|e| e.into_inner()).clone()
}

/// Base en mémoire si c'est bien celle du front, sinon relue depuis `bytes` (fichier) ; None si elle ne correspond pas.
pub fn current(refreshed_at: u64, count: usize, bytes: impl FnOnce() -> Option<Vec<u8>>) -> Option<Arc<Matrix>> {
  let matches = |m: &Matrix| m.refreshed_at == refreshed_at && m.count == count;
  if let Some(m) = CACHE.lock().unwrap_or_else(|e| e.into_inner()).as_ref().filter(|m| matches(m)) {
    return Some(m.clone());
  }
  let m = Arc::new(matrix(&bytes()?)?);
  if !matches(&m) {
    return None;
  }
  *CACHE.lock().unwrap_or_else(|e| e.into_inner()) = Some(m.clone());
  Some(m)
}

/// Rôle préparé par le front (`ratingPayload`) : index des valeurs brutes, poids, poids total, postes.
#[derive(Deserialize)]
pub struct Role {
  values: Vec<u32>,
  weights: Vec<f64>,
  total: f64,
  positions: Vec<u32>,
}

/// Couple rôle (index dans `roles`) / postes dont on prend la meilleure familiarité.
#[derive(Deserialize)]
pub struct Part {
  pub(crate) role: u32,
  pub(crate) positions: Vec<u32>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Request {
  refreshed_at: u64,
  count: u32,
  pub(crate) roles: Vec<Role>,
  /// Moyenne d'attributs (1-20) → note sur 100.
  curve: Vec<(f64, f64)>,
  /// Facteur de familiarité de chaque familiarité brute (0-255).
  familiarity: Vec<f64>,
}

impl Request {
  pub fn refreshed_at(&self) -> u64 {
    self.refreshed_at
  }
  pub fn count(&self) -> usize {
    self.count as usize
  }
  fn check(&self, m: &Matrix) -> Result<(), String> {
    if self.familiarity.len() != 256 || self.curve.is_empty() {
      return Err("paramètres de note invalides".into());
    }
    for r in &self.roles {
      if r.values.len() != r.weights.len()
        || r.values.iter().any(|&v| v as usize >= VALUES)
        || r.positions.iter().any(|&p| p as usize >= POSITIONS)
      {
        return Err("rôle invalide".into());
      }
    }
    if m.count != self.count() {
      return Err("base de scouting différente".into());
    }
    Ok(())
  }
}

/// Courbe linéaire par morceaux, comme `interpolate` (rating.ts).
fn interpolate(curve: &[(f64, f64)], x: f64) -> f64 {
  if x <= curve[0].0 {
    return curve[0].1;
  }
  for i in 1..curve.len() {
    let (x1, y1) = curve[i];
    if x <= x1 {
      let (x0, y0) = curve[i - 1];
      return y0 + ((x - x0) / (x1 - x0)) * (y1 - y0);
    }
  }
  curve[curve.len() - 1].1
}

/// Note sur 100 avant familiarité : moyenne pondérée des attributs affichés passée dans la courbe.
fn base_score(shown: &[u8], role: &Role, curve: &[(f64, f64)]) -> f64 {
  let mut sum = 0.0;
  for (&v, &w) in role.values.iter().zip(&role.weights) {
    sum += shown[v as usize] as f64 * w;
  }
  interpolate(curve, sum / role.total)
}

fn best_familiarity(positions: &[u8], wanted: &[u32]) -> u8 {
  wanted.iter().map(|&p| positions[p as usize]).fold(0, u8::max)
}

/// Note arrondie au dixième, en dixièmes (comme `Math.round(base × facteur × 10)`).
fn tenths(base: f64, factor: f64) -> f64 {
  (base * factor * 10.0).round()
}

/// Découpe les joueurs entre les cœurs ; `f(premier index, sortie)` remplit `per_player` éléments par joueur.
fn parallel<T: Send + Default + Clone>(count: usize, per_player: usize, f: impl Fn(usize, &mut [T]) + Sync) -> Vec<T> {
  let mut out = vec![T::default(); count * per_player];
  let threads = std::thread::available_parallelism().map_or(4, |n| n.get()).max(1);
  let chunk = count.div_ceil(threads).max(1);
  std::thread::scope(|s| {
    for (i, slice) in out.chunks_mut(chunk * per_player.max(1)).enumerate() {
      let f = &f;
      s.spawn(move || f(i * chunk, slice));
    }
  });
  out
}

/// Meilleure note de chaque joueur sur les rôles dont il connaît un poste (comme `bestOf`) : pour chaque joueur,
/// la note (f32, petit-boutiste) puis, après tous les joueurs, l'index du rôle (i16, -1 = aucun).
pub fn best(m: &Matrix, req: &Request) -> Result<Vec<u8>, String> {
  let results = best_scores(m, req)?;
  let mut bytes = Vec::with_capacity(m.count * 6);
  for (s, _) in &results {
    bytes.extend_from_slice(&s.to_le_bytes());
  }
  for (_, r) in &results {
    bytes.extend_from_slice(&r.to_le_bytes());
  }
  Ok(bytes)
}

/// Meilleure note (f32, comme le `Float32Array` du front) et rôle de chaque joueur.
pub(crate) fn check(m: &Matrix, req: &Request) -> Result<(), String> {
  req.check(m)
}

/// Note d'un joueur (index `i`, demande déjà vérifiée par `check`) en dixièmes, et son rôle :
/// - `best` : meilleure note parmi les rôles dont il connaît un poste (`bestOf`, rôle -1 si aucun) ;
/// - sinon : note du premier rôle à son meilleur poste du rôle, même jamais joué (`fastScore`).
pub(crate) fn search_score(m: &Matrix, req: &Request, i: usize, best: bool) -> (u16, i16) {
  let positions = &m.positions[i * POSITIONS..(i + 1) * POSITIONS];
  let shown = &m.shown[i * VALUES..(i + 1) * VALUES];
  if !best {
    let Some(def) = req.roles.first() else { return (0, -1) };
    if def.total == 0.0 {
      return (0, 0);
    }
    let fam = best_familiarity(positions, &def.positions);
    return (tenths(base_score(shown, def, &req.curve), req.familiarity[fam as usize]) as u16, 0);
  }
  let mut score = 0.0;
  let mut role = -1i16;
  for (r, def) in req.roles.iter().enumerate() {
    let fam = best_familiarity(positions, &def.positions);
    if fam <= 1 || def.total == 0.0 {
      continue;
    }
    let s = tenths(base_score(shown, def, &req.curve), req.familiarity[fam as usize]);
    if s > score {
      score = s;
      role = r as i16;
    }
  }
  (score as u16, role)
}

pub fn best_scores(m: &Matrix, req: &Request) -> Result<Vec<(f32, i16)>, String> {
  req.check(m)?;
  Ok(parallel(m.count, 1, |first, out| {
    for (k, slot) in out.iter_mut().enumerate() {
      let i = first + k;
      let positions = &m.positions[i * POSITIONS..(i + 1) * POSITIONS];
      let shown = &m.shown[i * VALUES..(i + 1) * VALUES];
      let mut score = 0.0;
      let mut role = -1i16;
      for (r, def) in req.roles.iter().enumerate() {
        let fam = best_familiarity(positions, &def.positions);
        if fam <= 1 || def.total == 0.0 {
          continue;
        }
        let s = tenths(base_score(shown, def, &req.curve), req.familiarity[fam as usize]) / 10.0;
        if s > score {
          score = s;
          role = r as i16;
        }
      }
      *slot = (score as f32, role);
    }
  }))
}

/// Note de chaque joueur sur chaque couple rôle / postes (comme `scoutRater`), en dixièmes (u16, petit-boutiste),
/// `parts.len()` valeurs par joueur.
pub fn parts(m: &Matrix, req: &Request, parts: &[Part]) -> Result<Vec<u8>, String> {
  Ok(part_tenths(m, req, parts)?.iter().flat_map(|v| v.to_le_bytes()).collect())
}

/// Notes en dixièmes de chaque joueur sur chaque couple, `parts.len()` par joueur.
pub fn part_tenths(m: &Matrix, req: &Request, parts: &[Part]) -> Result<Vec<u16>, String> {
  req.check(m)?;
  if parts.iter().any(|p| p.role as usize >= req.roles.len() || p.positions.iter().any(|&x| x as usize >= POSITIONS)) {
    return Err("poste invalide".into());
  }
  let n = parts.len();
  let values: Vec<u16> = parallel(m.count, n, |first, out| {
    let mut bases = vec![0.0; req.roles.len()];
    for (k, row) in out.chunks_mut(n.max(1)).enumerate() {
      let i = first + k;
      let positions = &m.positions[i * POSITIONS..(i + 1) * POSITIONS];
      let shown = &m.shown[i * VALUES..(i + 1) * VALUES];
      for (b, def) in bases.iter_mut().zip(&req.roles) {
        *b = if def.total == 0.0 { 0.0 } else { base_score(shown, def, &req.curve) };
      }
      for (slot, part) in row.iter_mut().zip(parts) {
        let def = &req.roles[part.role as usize];
        let fam = best_familiarity(positions, &part.positions);
        *slot = if def.total == 0.0 { 0 } else { tenths(bases[part.role as usize], req.familiarity[fam as usize]) as u16 };
      }
    }
  });
  Ok(values)
}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn reads_optional_advanced_stats() {
    let mut record = vec![0u8; RECORD_FIXED_ADVANCED];
    let s = POSITIONS + VALUES + 29;
    record[s..s + 2].copy_from_slice(&900u16.to_le_bytes());
    record[s + 41..s + 43].copy_from_slice(&7u16.to_le_bytes());
    record[s + 43..s + 45].copy_from_slice(&33u16.to_le_bytes());
    record[s + 45..s + 47].copy_from_slice(&350u16.to_le_bytes());
    record[s + 47] = 158;
    record[s + 48] = 160;
    let player = read_player(&record, true);
    let stats = player.stats.unwrap();
    assert_eq!((stats.key_passes, stats.pressures_completed, stats.np_xg), (Some(7.0), Some(33.0), Some(3.5)));
    assert_eq!((player.ca, player.pa), (Some(158), Some(160)));

    let mut old = vec![0u8; RECORD_FIXED];
    old[s..s + 2].copy_from_slice(&900u16.to_le_bytes());
    old[s + 41] = 158;
    old[s + 42] = 160;
    let player = read_player(&old, false);
    assert_eq!(player.stats.unwrap().key_passes, None);
    assert_eq!((player.ca, player.pa), (Some(158), Some(160)));
  }

  #[test]
  fn interpolates_like_the_front() {
    let curve = [(1.0, 0.0), (8.0, 20.0), (11.5, 50.0)];
    assert_eq!(interpolate(&curve, 0.5), 0.0);
    assert_eq!(interpolate(&curve, 8.0), 20.0);
    assert_eq!(interpolate(&curve, 9.75), 20.0 + ((9.75 - 8.0) / (11.5 - 8.0)) * 30.0);
    assert_eq!(interpolate(&curve, 30.0), 50.0);
    assert_eq!(displayed(2), 1);
    assert_eq!(displayed(63), 13);
    assert_eq!(displayed(100), 20);
  }

  /// Mêmes notes que le calcul TypeScript : `FM_SCOUT` = base, `FM_RATING_DIR` = dossier des demandes et résultats
  /// écrits par le front (`best.json` / `best.bin`, `parts.json` / `parts.bin` en f64).
  #[test]
  #[ignore]
  fn matches_typescript() {
    #[derive(Deserialize)]
    struct PartsFile {
      request: Request,
      parts: Vec<Part>,
    }
    let dir = std::path::PathBuf::from(std::env::var("FM_RATING_DIR").expect("FM_RATING_DIR"));
    let m = matrix(&std::fs::read(std::env::var("FM_SCOUT").expect("FM_SCOUT")).unwrap()).unwrap();
    let req: Request = serde_json::from_slice(&std::fs::read(dir.join("best.json")).unwrap()).unwrap();
    let start = std::time::Instant::now();
    let got = best(&m, &req).unwrap();
    println!("meilleures notes ({} rôles) en {:?}", req.roles.len(), start.elapsed());
    assert!(got == std::fs::read(dir.join("best.bin")).unwrap(), "meilleures notes différentes");
    let file: PartsFile = serde_json::from_slice(&std::fs::read(dir.join("parts.json")).unwrap()).unwrap();
    let start = std::time::Instant::now();
    let got = parts(&m, &file.request, &file.parts).unwrap();
    println!("{} couples en {:?}", file.parts.len(), start.elapsed());
    let expected = std::fs::read(dir.join("parts.bin")).unwrap();
    assert_eq!(expected.len(), got.len() * 4);
    let mut diffs = 0;
    for (k, e) in got.chunks(2).zip(expected.chunks(8)) {
      let tenths = u16::from_le_bytes([k[0], k[1]]) as f64;
      if tenths / 10.0 != f64::from_le_bytes(e.try_into().unwrap()) {
        diffs += 1;
      }
    }
    assert_eq!(diffs, 0, "notes par poste différentes");
  }

  /// Base réelle (`FM_SCOUT=…/scouting.bin`) : temps de calcul de la meilleure note sur 68 rôles fictifs.
  #[test]
  #[ignore]
  fn real_database() {
    let d = std::fs::read(std::env::var("FM_SCOUT").expect("FM_SCOUT")).unwrap();
    let start = std::time::Instant::now();
    let m = matrix(&d).expect("base FMS8/FMS9");
    println!("{} joueurs lus en {:?}", m.count, start.elapsed());
    let roles = (0..68)
      .map(|r| Role { values: (0..45).collect(), weights: (0..45).map(|k| ((k + r) % 5 + 1) as f64).collect(), total: 0.0, positions: vec![(r % 15) as u32] })
      .map(|mut r| {
        r.total = r.weights.iter().sum();
        r
      })
      .collect();
    let req = Request {
      refreshed_at: m.refreshed_at, count: m.count as u32, roles,
      curve: vec![(1.0, 0.0), (8.0, 20.0), (11.5, 50.0), (13.0, 67.0), (15.0, 85.0), (16.0, 92.0), (18.0, 98.0), (20.0, 100.0)],
      familiarity: (0..256).map(|f| if f > 1 { 0.9 } else { 0.5 }).collect(),
    };
    let start = std::time::Instant::now();
    let out = best(&m, &req).unwrap();
    println!("meilleures notes en {:?} ({} octets)", start.elapsed(), out.len());
  }
}
