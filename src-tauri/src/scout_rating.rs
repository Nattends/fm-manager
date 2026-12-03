//! Notes de toute la base de scouting, calculées en Rust sur tous les cœurs.
//!
//! Même calcul que `rateWith` / `fastScore` (src/domain/rating.ts, src/domain/scouting.ts), avec les mêmes opérations
//! dans le même ordre (somme pondérée des attributs affichés, division par le poids total, courbe de notation,
//! facteur de familiarité, arrondi au dixième) : les notes sont identiques à celles de l'interface. Le front envoie les
//! rôles déjà préparés (index des valeurs, poids, poids total, postes), la courbe et la table des facteurs de
//! familiarité ; il garde son propre calcul en repli.

use serde::Deserialize;
use std::sync::{Arc, Mutex};

/// Partie fixe d'une fiche joueur `FMS8` / `FMS9` (voir `scouting_snapshot`), avant le nom [u8 + texte].
const RECORD_FIXED: usize = 141;
const POSITIONS: usize = 15;
const VALUES: usize = 54;

/// Postes et attributs affichés de tous les joueurs d'une base, dans l'ordre des index.
pub struct Matrix {
  /// Date d'enregistrement de la base (ms, en-tête) et nombre de joueurs : identité de la base côté front.
  refreshed_at: u64,
  count: usize,
  /// Familiarité brute (1-20), `POSITIONS` par joueur.
  positions: Vec<u8>,
  /// Attribut affiché (1-20), `VALUES` par joueur.
  shown: Vec<u8>,
}

static CACHE: Mutex<Option<Arc<Matrix>>> = Mutex::new(None);

/// Attribut affiché (1-20) d'une valeur brute (1-100), comme `displayValue`.
fn displayed(raw: u8) -> u8 {
  (raw as f64 / 5.0).round().clamp(1.0, 20.0) as u8
}

/// Lit une base `FMS8` / `FMS9` ; None pour un autre format (le front calcule alors lui-même).
pub fn matrix(d: &[u8]) -> Option<Matrix> {
  if !matches!(d.get(..4), Some(b"FMS8" | b"FMS9")) {
    return None;
  }
  let refreshed_at = u64::from_le_bytes(d.get(4..12)?.try_into().ok()?);
  let mut p = crate::scout_archive::players_at(d)?;
  let count = u32::from_le_bytes(d.get(p..p + 4)?.try_into().ok()?) as usize;
  p += 4;
  let mut positions = Vec::with_capacity(count * POSITIONS);
  let mut shown = Vec::with_capacity(count * VALUES);
  for _ in 0..count {
    let record = d.get(p..p + RECORD_FIXED + 1)?;
    positions.extend_from_slice(&record[..POSITIONS]);
    shown.extend(record[POSITIONS..POSITIONS + VALUES].iter().map(|&v| displayed(v)));
    p += RECORD_FIXED + 1 + record[RECORD_FIXED] as usize;
  }
  (p <= d.len()).then_some(Matrix { refreshed_at, count, positions, shown })
}

/// Garde en mémoire la base qui vient d'être lue (appelé quand le front la charge).
pub fn remember(d: &[u8]) {
  let m = matrix(d).map(Arc::new);
  *CACHE.lock().unwrap_or_else(|e| e.into_inner()) = m;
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
  role: u32,
  positions: Vec<u32>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Request {
  refreshed_at: u64,
  count: u32,
  roles: Vec<Role>,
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
  req.check(m)?;
  let results: Vec<(f32, i16)> = parallel(m.count, 1, |first, out| {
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
  });
  let mut bytes = Vec::with_capacity(m.count * 6);
  for (s, _) in &results {
    bytes.extend_from_slice(&s.to_le_bytes());
  }
  for (_, r) in &results {
    bytes.extend_from_slice(&r.to_le_bytes());
  }
  Ok(bytes)
}

/// Note de chaque joueur sur chaque couple rôle / postes (comme `scoutRater`), en dixièmes (u16, petit-boutiste),
/// `parts.len()` valeurs par joueur.
pub fn parts(m: &Matrix, req: &Request, parts: &[Part]) -> Result<Vec<u8>, String> {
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
  Ok(values.iter().flat_map(|v| v.to_le_bytes()).collect())
}

#[cfg(test)]
mod tests {
  use super::*;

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
