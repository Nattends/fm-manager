//! Recherche de la base de scouting en Rust (`searchScouts`, src/domain/scouting.ts) : filtres numériques, notes,
//! tri par clé. Restent côté front : les filtres de texte (nom, club, nationalité, shortlist : liste `allowed`),
//! l'ordre alphabétique des textes (classes envoyées par le front) et le départage final des lignes affichées
//! (matchs notés, nom) : le front reçoit les lignes affichées plus celles à égalité avec la dernière.

use crate::scout_moneyball::age_at;
use crate::scout_rating::{check, search_score, GameDate, Matrix, Request};
use crate::scout_stats::{is_season_stat, season_stat};
use serde::Deserialize;
use std::cmp::Ordering;

/// Familiarité minimale pour « jouer » à un poste (`SCOUT_PLAYS_AT`).
const PLAYS_AT: u8 = 14;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchRequest {
  /// Rôles notés : un seul (`best` faux, rôle choisi) ou ceux dont on prend la meilleure note.
  rating: Request,
  best: bool,
  today: GameDate,
  /// Joueurs qui passent les filtres de texte (index), None = tous.
  allowed: Option<Vec<u32>>,
  hide_loaned: bool,
  min_minutes: Option<f64>,
  /// Postes (index bruts) dont l'un doit être joué au moins « Compétent ».
  positions: Vec<u32>,
  min_age: Option<f64>,
  max_age: Option<f64>,
  min_wage: Option<f64>,
  max_wage: Option<f64>,
  min_value: Option<f64>,
  max_value: Option<f64>,
  min_ca: Option<f64>,
  max_ca: Option<f64>,
  min_pa: Option<f64>,
  max_pa: Option<f64>,
  sort: String,
  desc: Option<bool>,
  limit: usize,
  /// Tri par texte : classe alphabétique (front) par joueur (nom), par club (club) ou par championnat (championnat).
  text_rank: Option<Vec<i32>>,
}

impl SearchRequest {
  pub fn rating(&self) -> &Request {
    &self.rating
  }
}

/// Montant entre deux bornes facultatives (`inRange`).
fn in_range(v: Option<f64>, min: Option<f64>, max: Option<f64>) -> bool {
  if min.is_none() && max.is_none() {
    return true;
  }
  v.is_some_and(|v| min.is_none_or(|m| v >= m) && max.is_none_or(|m| v <= m))
}

/// Sens d'un premier clic (`defaultDescending`).
fn descending(sort: &str) -> bool {
  !matches!(sort, "age" | "name" | "club" | "league" | "foot" | "contract")
}

#[derive(Clone, Copy, PartialEq)]
enum Key {
  Null,
  Num(f64),
}

/// Joueurs qui passent les filtres, triés par clé : nombre total (u32), puis pour chaque ligne renvoyée (les `limit`
/// premières et celles à égalité de clé avec la dernière) : index (u32), note en dixièmes (u16), rôle (i16).
pub fn search(m: &Matrix, req: &SearchRequest) -> Result<Vec<u8>, String> {
  check(m, &req.rating)?;
  if !is_season_stat(&req.sort)
    && !matches!(
      req.sort.as_str(),
      "rating" | "avgRating" | "ca" | "pa" | "age" | "name" | "club" | "league" | "foot" | "contract" | "wage" | "value"
    )
  {
    return Err(format!("tri inconnu : {}", req.sort));
  }
  let allowed = req.allowed.as_ref().map(|list| {
    let mut set = vec![false; m.count];
    for &i in list {
      if let Some(v) = set.get_mut(i as usize) {
        *v = true;
      }
    }
    set
  });
  let text = |i: i64| match &req.text_rank {
    Some(r) if i >= 0 => r.get(i as usize).filter(|&&v| v >= 0).map_or(Key::Null, |&v| Key::Num(v as f64)),
    _ => Key::Null,
  };
  // filtres et notes sur tous les cœurs, par tranches de joueurs remises dans l'ordre de la base
  let threads = std::thread::available_parallelism().map_or(4, |t| t.get()).max(1);
  let chunk = m.count.div_ceil(threads).max(1);
  let mut found: Vec<(u32, u16, i16, Key)> = std::thread::scope(|s| {
    let handles: Vec<_> = (0..m.count)
      .step_by(chunk)
      .map(|first| {
        let (allowed, text) = (&allowed, &text);
        s.spawn(move || filter_range(m, req, first..(first + chunk).min(m.count), allowed.as_deref(), text))
      })
      .collect();
    handles.into_iter().flat_map(|h| h.join().unwrap_or_default()).collect()
  });
  let dir = if req.desc.unwrap_or_else(|| descending(&req.sort)) { -1.0 } else { 1.0 };
  let by_key = |a: &Key, b: &Key| match (a, b) {
    (Key::Null, Key::Null) => Ordering::Equal,
    (Key::Null, _) => Ordering::Greater,
    (_, Key::Null) => Ordering::Less,
    (Key::Num(x), Key::Num(y)) => {
      if x == y { Ordering::Equal } else { ((x - y) * dir).partial_cmp(&0.0).unwrap_or(Ordering::Equal) }
    }
  };
  // tri stable par clé seule, comme le front avant son départage des lignes affichées
  found.sort_by(|a, b| by_key(&a.3, &b.3));
  let mut end = req.limit.min(found.len());
  while end > 0 && end < found.len() && by_key(&found[end - 1].3, &found[end].3) == Ordering::Equal {
    end += 1;
  }
  let mut out = Vec::with_capacity(4 + end * 8);
  out.extend_from_slice(&(found.len() as u32).to_le_bytes());
  for &(i, score, role, _) in &found[..end] {
    out.extend_from_slice(&i.to_le_bytes());
    out.extend_from_slice(&score.to_le_bytes());
    out.extend_from_slice(&role.to_le_bytes());
  }
  Ok(out)
}

/// Joueurs d'une tranche qui passent les filtres : (index, note, rôle, clé de tri).
fn filter_range(
  m: &Matrix, req: &SearchRequest, range: std::ops::Range<usize>, allowed: Option<&[bool]>, text: &(dyn Fn(i64) -> Key + Sync),
) -> Vec<(u32, u16, i16, Key)> {
  let mut found = Vec::new();
  for i in range {
    let p = &m.players[i];
    if req.hide_loaned && p.owner >= 0 {
      continue;
    }
    if let Some(min) = req.min_minutes.filter(|&v| v != 0.0) {
      if p.stats.map_or(0.0, |s| s.minutes) < min {
        continue;
      }
    }
    if allowed.is_some_and(|a| !a[i]) {
      continue;
    }
    if !req.positions.is_empty() && !req.positions.iter().any(|&k| m.positions[i * 15 + k as usize] >= PLAYS_AT) {
      continue;
    }
    let age = age_at(p.birth, req.today);
    if req.min_age.is_some_and(|v| age < v) || req.max_age.is_some_and(|v| age > v) {
      continue;
    }
    if !in_range(p.wage, req.min_wage, req.max_wage) || !in_range(p.value, req.min_value, req.max_value) {
      continue;
    }
    if !in_range(p.ca.map(f64::from), req.min_ca, req.max_ca) || !in_range(p.pa.map(f64::from), req.min_pa, req.max_pa) {
      continue;
    }
    let (score, role) = search_score(m, &req.rating, i, req.best);
    let opt = |v: Option<f64>| v.map_or(Key::Null, Key::Num);
    let key = match req.sort.as_str() {
      "rating" => Key::Num(score as f64),
      "avgRating" => opt(p.avg_rating),
      "ca" => opt(p.ca.map(f64::from)),
      "pa" => opt(p.pa.map(f64::from)),
      "age" => Key::Num(age),
      "name" => text(i as i64),
      "club" => if p.club >= 0 { text(p.club as i64) } else { Key::Null },
      "league" => {
        let league = if p.club >= 0 { m.club_league.get(p.club as usize).copied().unwrap_or(-1) } else { -1 };
        text(league as i64)
      }
      "foot" => Key::Num(p.foot as f64),
      "contract" => opt(p.contract_end.map(|d| d.year as f64 * 400.0 + d.day as f64)),
      "wage" => opt(p.wage),
      "value" => opt(p.value),
      stat => opt(season_stat(p, stat)),
    };
    found.push((i as u32, score, role, key));
  }
  found
}
