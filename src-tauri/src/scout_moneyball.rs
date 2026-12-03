//! Moneyball calculé en Rust : apprentissage du modèle (marché, rendement) et évaluation de toute la base.
//!
//! Portage exact de src/domain/moneyball.ts (`buildModel`, `buildOutput`, `regress`, `fitCurve`, `evaluate`,
//! `evaluateMoneyball`) : mêmes opérations dans le même ordre, `Math.round` reproduit par `js_round`, notes et niveaux
//! stockés en f32 comme les `Float32Array` du front. Le classement (poids, tri, limite) reste côté front
//! (`rankMoneyball`, comparaisons de textes selon la langue). Toute modification du calcul TypeScript doit être
//! reportée ici ; le test ignoré `matches_typescript` compare les deux sur une base réelle.

use crate::scout_rating::{best_scores, js_round, part_tenths, GameDate, Matrix, Part, Player, Request};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::{Arc, Mutex};

// --- dates ----------------------------------------------------------------------------------------------

/// Jours depuis le 1er janvier 1970 d'une date civile (algorithme de H. Hinnant).
fn days_from_civil(y: i64, m: i64, d: i64) -> i64 {
  let y = if m <= 2 { y - 1 } else { y };
  let era = if y >= 0 { y } else { y - 399 } / 400;
  let yoe = y - era * 400;
  let doy = (153 * (if m > 2 { m - 3 } else { m + 9 }) + 2) / 5 + d - 1;
  let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
  era * 146097 + doe - 719468
}

/// Date civile (année, mois 1-12, jour) d'un nombre de jours depuis 1970.
fn civil_from_days(z: i64) -> (i64, i64, i64) {
  let z = z + 719468;
  let era = if z >= 0 { z } else { z - 146096 } / 146097;
  let doe = z - era * 146097;
  let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
  let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
  let mp = (5 * doy + 2) / 153;
  let d = doy - (153 * mp + 2) / 5 + 1;
  let m = if mp < 10 { mp + 3 } else { mp - 9 };
  (yoe + era * 400 + i64::from(m <= 2), m, d)
}

/// Jours depuis 1970 d'une date du jeu, comme `Date.UTC(year, 0, day)` (un jour hors de l'année déborde).
fn game_days(d: GameDate) -> i64 {
  days_from_civil(d.year as i64, 1, 1) + d.day as i64 - 1
}

/// Âge à la date du jeu (`ageAt`).
pub(crate) fn age_at(birth: GameDate, today: GameDate) -> f64 {
  let (by, bm, bd) = civil_from_days(game_days(birth));
  let (ty, tm, td) = civil_from_days(game_days(today));
  let mut age = ty - by;
  if tm < bm || (tm == bm && td < bd) {
    age -= 1;
  }
  age as f64
}

// --- postes ---------------------------------------------------------------------------------------------

#[derive(Clone, Copy, PartialEq, Eq, Hash, Debug)]
enum Line {
  Gk,
  Def,
  Mid,
  Att,
}

impl Line {
  fn name(self) -> &'static str {
    match self {
      Line::Gk => "gk",
      Line::Def => "def",
      Line::Mid => "mid",
      Line::Att => "att",
    }
  }
}

const GROUPS: [&str; 6] = ["gk", "cb", "fb", "dm", "mid", "att"];

/// Ligne et groupe de rendement de chaque poste de la sauvegarde (`SAVE_POSITIONS`, `LINE_OF`, `OUTPUT_GROUP_OF`).
fn position_info(i: usize) -> Option<(Line, usize)> {
  Some(match i {
    0 => (Line::Gk, 0),
    3 => (Line::Def, 1),
    2 | 4 | 13 | 14 => (Line::Def, 2),
    5 => (Line::Mid, 3),
    6..=8 => (Line::Mid, 4),
    9..=12 => (Line::Att, 5),
    _ => return None,
  })
}

/// Poste le plus familier (`primaryPosition`) : index brut, None s'il n'en a aucun.
fn primary_position(positions: &[u8]) -> Option<usize> {
  let mut best = None;
  let mut fam = 1;
  for (i, &f) in positions.iter().enumerate() {
    if position_info(i).is_some() && f > fam {
      fam = f;
      best = Some(i);
    }
  }
  best
}

// --- stats ----------------------------------------------------------------------------------------------

#[derive(Clone, Copy, PartialEq, Eq, Hash, Debug)]
enum Stat {
  Xg,
  Goals,
  Xa,
  ShotsOnTarget,
  Dribbles,
  TacklesWon,
  Passes,
  PassPct,
  AerialsWon,
  AerialPct,
  CrossPct,
  SavePct,
  Conceded,
  Rating,
}

impl Stat {
  fn parse(s: &str) -> Option<Stat> {
    Some(match s {
      "xg" => Stat::Xg,
      "goals" => Stat::Goals,
      "xa" => Stat::Xa,
      "shotsOnTarget" => Stat::ShotsOnTarget,
      "dribbles" => Stat::Dribbles,
      "tacklesWon" => Stat::TacklesWon,
      "passes" => Stat::Passes,
      "passPct" => Stat::PassPct,
      "aerialsWon" => Stat::AerialsWon,
      "aerialPct" => Stat::AerialPct,
      "crossPct" => Stat::CrossPct,
      "savePct" => Stat::SavePct,
      "conceded" => Stat::Conceded,
      "rating" => Stat::Rating,
      _ => return None,
    })
  }
}

/// Valeur d'une stat de la saison (`statValue`, avec les règles de `seasonStat` pour les stats étendues).
fn stat_value(p: &Player, stat: Stat) -> Option<f64> {
  if stat == Stat::Rating {
    return p.avg_rating;
  }
  let s = p.stats.as_ref()?;
  let per90 = |n: f64| (n * 90.0) / s.minutes;
  let pct = |n: f64, d: f64| if d >= 10.0 { Some((n / d) * 100.0) } else { None };
  let detailed = s.passes != 0.0 || s.shots != 0.0;
  let keeper = s.saves != 0.0 || s.conceded != 0.0;
  match stat {
    Stat::Goals => Some(per90(s.goals)),
    Stat::PassPct => (s.passes >= 20.0).then(|| (s.passes_done / s.passes) * 100.0),
    Stat::AerialsWon => detailed.then(|| per90(s.aerials_won)),
    Stat::AerialPct => if detailed { pct(s.aerials_won, s.aerials) } else { None },
    Stat::CrossPct => if detailed { pct(s.crosses_done, s.crosses) } else { None },
    Stat::SavePct => if detailed && keeper { pct(s.saves, s.saves + s.conceded) } else { None },
    Stat::Conceded => (detailed && keeper).then(|| per90(s.conceded)),
    _ => {
      if !detailed {
        return None;
      }
      Some(per90(match stat {
        Stat::Xg => s.xg,
        Stat::Xa => s.xa,
        Stat::ShotsOnTarget => s.shots_on_target,
        Stat::Dribbles => s.dribbles,
        Stat::TacklesWon => s.tackles_won,
        _ => s.passes,
      }))
    }
  }
}

// --- courbes et régression ------------------------------------------------------------------------------

type Curve = Vec<(f64, f64)>;

fn read_curve(curve: &Curve, x: f64) -> f64 {
  if curve.is_empty() {
    return 0.0;
  }
  if x <= curve[0].0 {
    return curve[0].1;
  }
  for i in 1..curve.len() {
    let (x1, y1) = curve[i];
    if x <= x1 {
      let (x0, y0) = curve[i - 1];
      return if x1 == x0 { y1 } else { y0 + ((x - x0) / (x1 - x0)) * (y1 - y0) };
    }
  }
  curve[curve.len() - 1].1
}

fn median(sorted: &[f64]) -> f64 {
  let m = sorted.len() >> 1;
  if sorted.len() % 2 == 1 { sorted[m] } else { (sorted[m - 1] + sorted[m]) / 2.0 }
}

/// Courbe croissante qui suit des points (`fitCurve`).
fn fit_curve(points: &[(f64, f64)], bin_size: f64) -> Curve {
  if points.is_empty() {
    return Vec::new();
  }
  let mut sorted = points.to_vec();
  sorted.sort_by(|a, b| a.0.partial_cmp(&b.0).unwrap_or(std::cmp::Ordering::Equal));
  let len = sorted.len() as f64;
  let count = js_round(len / bin_size.max(1.0)).max(1.0);
  let mut bins: Vec<(f64, f64, f64)> = Vec::new();
  for b in 0..count as usize {
    let from = ((b as f64 * len) / count).floor() as usize;
    let to = (((b + 1) as f64 * len) / count).floor() as usize;
    let chunk = &sorted[from..to];
    if chunk.is_empty() {
      continue;
    }
    let xs: Vec<f64> = chunk.iter().map(|p| p.0).collect();
    let mut ys: Vec<f64> = chunk.iter().map(|p| p.1).collect();
    ys.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
    bins.push((median(&xs), median(&ys), chunk.len() as f64));
  }
  let mut pools: Vec<(f64, f64, f64)> = Vec::new();
  for bin in bins {
    pools.push(bin);
    while pools.len() > 1 && pools[pools.len() - 2].1 >= pools[pools.len() - 1].1 {
      let b = pools.pop().unwrap();
      let a = pools.pop().unwrap();
      let w = a.2 + b.2;
      pools.push(((a.0 * a.2 + b.0 * b.2) / w, (a.1 * a.2 + b.1 * b.2) / w, w));
    }
  }
  pools.into_iter().map(|p| (p.0, p.1)).collect()
}

/// Moindres carrés (`regress`) : [c0, c1, …], None si les variables sont colinéaires.
fn regress(points: &[(Vec<f64>, f64)]) -> Option<Vec<f64>> {
  let n = points.len();
  let k = points.first().map_or(0, |p| p.0.len());
  if n <= k {
    return None;
  }
  let nf = n as f64;
  let mx: Vec<f64> = (0..k).map(|j| points.iter().fold(0.0, |s, q| s + q.0[j]) / nf).collect();
  let my = points.iter().fold(0.0, |s, q| s + q.1) / nf;
  let mut m = vec![vec![0.0; k + 1]; k];
  for q in points {
    let dx: Vec<f64> = q.0.iter().zip(&mx).map(|(v, m)| v - m).collect();
    let dy = q.1 - my;
    for i in 0..k {
      for j in 0..k {
        m[i][j] += dx[i] * dx[j];
      }
      m[i][k] += dx[i] * dy;
    }
  }
  let scale: Vec<f64> = (0..k).map(|j| m[j][j]).collect();
  for col in 0..k {
    let mut pivot = col;
    for r in col + 1..k {
      if m[r][col].abs() > m[pivot][col].abs() {
        pivot = r;
      }
    }
    if m[pivot][col].abs() <= 1e-9 * scale[col] {
      return None;
    }
    m.swap(col, pivot);
    for r in 0..k {
      if r == col {
        continue;
      }
      let f = m[r][col] / m[col][col];
      for c in col..=k {
        m[r][c] -= f * m[col][c];
      }
    }
  }
  let coef: Vec<f64> = (0..k).map(|i| m[i][k] / m[i][i]).collect();
  let intercept = my - coef.iter().zip(&mx).fold(0.0, |s, (c, x)| s + c * x);
  Some(std::iter::once(intercept).chain(coef).collect())
}

// --- paramètres -----------------------------------------------------------------------------------------

/// Réglages qui servent à apprendre le modèle (`modelParamsKey`).
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelParams {
  output_min_minutes: f64,
  /// Poids des stats par groupe, dans l'ordre des groupes puis des clés de l'objet côté front.
  output_weights: Vec<(String, Vec<(String, f64)>)>,
  age_bands: Vec<f64>,
  market_min_group: f64,
  club_top: f64,
  club_min_players: f64,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelRequest {
  key: String,
  rating: Request,
  today: GameDate,
  params: ModelParams,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct FeeParams {
  expired: f64,
  short_days: f64,
  short: f64,
  year_days: f64,
  year: f64,
}

#[derive(Deserialize)]
struct Weights {
  gain: f64,
  surplus: f64,
  perf: f64,
  contract: f64,
  tier: f64,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct EvalParams {
  weights: Weights,
  min_gain: f64,
  depth_share: f64,
  output_min_minutes: f64,
  output_prior_minutes: f64,
  output_points_per_sd: f64,
  output_cap: f64,
  fee: FeeParams,
  league_factor_per_point: f64,
  league_factor_min: f64,
  league_factor_max: f64,
  tier_per_point: f64,
  tier_cap: f64,
}

#[derive(Deserialize)]
struct Reach {
  #[serde(rename = "clubLevel")]
  club_level: Option<f64>,
  level: Option<f64>,
  fee: Option<f64>,
  wage: Option<f64>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Filters {
  /// Index des joueurs qui passent la recherche par nom et la shortlist (filtrés côté front) ; None = tous.
  allowed: Option<Vec<u32>>,
  min_age: Option<f64>,
  max_age: Option<f64>,
  min_ca: Option<f64>,
  min_pa: Option<f64>,
  max_fee: Option<f64>,
  max_wage: Option<f64>,
  hide_loaned: bool,
  only_gain: bool,
  own_club: i32,
  reach: Option<Reach>,
}

/// Titulaire et remplaçant d'un poste évalué (`TeamSlot.starter` / `backup`).
#[derive(Deserialize)]
struct Slot {
  starter: f64,
  backup: f64,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EvalRequest {
  model: ModelRequest,
  /// Notes des couples (avec ballon, sans ballon) de chaque poste évalué, dans l'ordre (`partsPayload(slotParts(…))`).
  rating: Request,
  parts: Vec<Part>,
  slots: Vec<Slot>,
  filters: Filters,
  params: EvalParams,
}

impl ModelRequest {
  pub fn rating(&self) -> &Request {
    &self.rating
  }
}

impl EvalRequest {
  pub fn rating(&self) -> &Request {
    &self.rating
  }
}

// --- modèle ---------------------------------------------------------------------------------------------

#[derive(Serialize, Clone, Copy)]
struct Fit {
  a: f64,
  b: f64,
  c: f64,
  d: f64,
  sd: f64,
  level: f64,
  league: f64,
}

/// Modèle appris (comme `MoneyballModel`, sans ce que le front déduit de sa base).
pub struct Model {
  scores: Vec<f32>,
  club_levels: Vec<f32>,
  league_levels: Vec<f32>,
  by_group: HashMap<(Line, usize), Curve>,
  by_line: HashMap<Line, Curve>,
  age_bands: Vec<f64>,
  /// Par groupe (ordre de `GROUPS`) : moyennes et écarts-types des stats (dans l'ordre des poids), ajustement.
  norms: Vec<Vec<(Stat, f64, f64)>>,
  fits: Vec<Option<Fit>>,
  weights: Vec<Vec<(Stat, f64)>>,
  /// Noms des stats et poids tels que reçus (pour renvoyer les normes au front).
  stat_names: HashMap<Stat, String>,
}

fn age_band(age: f64, bands: &[f64]) -> usize {
  bands.iter().position(|&max| age <= max).unwrap_or(bands.len())
}

fn log_cost(cost: f64) -> f64 {
  js_log10(cost.max(1e4))
}

/// `Math.log10` de V8 (fdlibm, src/base/ieee754.cc) : `f64::log10` (bibliothèque C du système) diffère parfois du
/// dernier bit, ce qui décale les courbes de marché. Constantes de fdlibm, à garder telles quelles.
#[allow(clippy::approx_constant, clippy::excessive_precision)]
fn js_log10(x: f64) -> f64 {
  const TWO54: f64 = 1.80143985094819840000e+16;
  const IVLN10: f64 = 4.34294481903251816668e-01;
  const LOG10_2HI: f64 = 3.01029995663611771306e-01;
  const LOG10_2LO: f64 = 3.69423907715893078616e-13;
  let mut x = x;
  let mut hx = (x.to_bits() >> 32) as i32;
  let mut lx = x.to_bits() as u32;
  let mut k: i32 = 0;
  if hx < 0x0010_0000 {
    if ((hx & 0x7FFF_FFFF) as u32 | lx) == 0 {
      return f64::NEG_INFINITY;
    }
    if hx < 0 {
      return f64::NAN;
    }
    k -= 54;
    x *= TWO54;
    hx = (x.to_bits() >> 32) as i32;
    lx = x.to_bits() as u32;
  }
  if hx >= 0x7FF0_0000 {
    return x + x;
  }
  if hx == 0x3FF0_0000 && lx == 0 {
    return 0.0;
  }
  k += (hx >> 20) - 1023;
  let i = ((k as u32 & 0x8000_0000) >> 31) as i32;
  hx = (hx & 0x000F_FFFF) | ((0x3FF - i) << 20);
  let y = (k + i) as f64;
  let x = f64::from_bits(((hx as u32 as u64) << 32) | lx as u64);
  let z = y * LOG10_2LO + IVLN10 * js_log(x);
  z + y * LOG10_2HI
}

/// `Math.log` de V8 (fdlibm `__ieee754_log`).
#[allow(clippy::excessive_precision)]
fn js_log(x: f64) -> f64 {
  const LN2_HI: f64 = 6.93147180369123816490e-01;
  const LN2_LO: f64 = 1.90821492927058770002e-10;
  const TWO54: f64 = 1.80143985094819840000e+16;
  const LG1: f64 = 6.666666666666735130e-01;
  const LG2: f64 = 3.999999999940941908e-01;
  const LG3: f64 = 2.857142874366239149e-01;
  const LG4: f64 = 2.222219843214978396e-01;
  const LG5: f64 = 1.818357216161805012e-01;
  const LG6: f64 = 1.531383769920937332e-01;
  const LG7: f64 = 1.479819860511658591e-01;
  let mut x = x;
  let mut hx = (x.to_bits() >> 32) as i32;
  let lx = x.to_bits() as u32;
  let mut k: i32 = 0;
  if hx < 0x0010_0000 {
    if ((hx & 0x7FFF_FFFF) as u32 | lx) == 0 {
      return f64::NEG_INFINITY;
    }
    if hx < 0 {
      return f64::NAN;
    }
    k -= 54;
    x *= TWO54;
    hx = (x.to_bits() >> 32) as i32;
  }
  if hx >= 0x7FF0_0000 {
    return x + x;
  }
  k += (hx >> 20) - 1023;
  hx &= 0x000F_FFFF;
  let i = (hx + 0x95F64) & 0x10_0000;
  // x normalisé dans [sqrt(2)/2, sqrt(2)]
  let x = f64::from_bits(((((hx | (i ^ 0x3FF0_0000)) as u32) as u64) << 32) | (x.to_bits() & 0xFFFF_FFFF));
  k += i >> 20;
  let f = x - 1.0;
  if (0x000F_FFFF & (2 + hx)) < 3 {
    if f == 0.0 {
      if k == 0 {
        return 0.0;
      }
      let dk = k as f64;
      return dk * LN2_HI + dk * LN2_LO;
    }
    let r = f * f * (0.5 - 0.33333333333333333 * f);
    if k == 0 {
      return f - r;
    }
    let dk = k as f64;
    return dk * LN2_HI - ((r - dk * LN2_LO) - f);
  }
  let s = f / (2.0 + f);
  let dk = k as f64;
  let z = s * s;
  let mut i = hx - 0x6147A;
  let w = z * z;
  let j = 0x6B851 - hx;
  let t1 = w * (LG2 + w * (LG4 + w * LG6));
  let t2 = z * (LG1 + w * (LG3 + w * (LG5 + w * LG7)));
  i |= j;
  let r = t2 + t1;
  if i > 0 {
    let hfsq = 0.5 * f * f;
    if k == 0 {
      f - (hfsq - s * (hfsq + r))
    } else {
      dk * LN2_HI - ((hfsq - (s * (hfsq + r) + dk * LN2_LO)) - f)
    }
  } else if k == 0 {
    f - s * (f - r)
  } else {
    dk * LN2_HI - ((s * (f - r) - dk * LN2_LO) - f)
  }
}

fn known_value(p: &Player) -> Option<f64> {
  p.value.filter(|&v| v > 0.0)
}

/// Niveau de chaque club (`clubLevels`).
fn club_levels(m: &Matrix, scores: &[f32], top: usize, min_players: usize) -> Vec<f32> {
  let mut by_club: Vec<Vec<f64>> = vec![Vec::new(); m.club_league.len()];
  for (i, p) in m.players.iter().enumerate() {
    if p.club >= 0 {
      if let Some(list) = by_club.get_mut(p.club as usize) {
        list.push(scores[i] as f64);
      }
    }
  }
  by_club
    .into_iter()
    .map(|mut list| {
      if list.len() < min_players {
        return f32::NAN;
      }
      list.sort_by(|a, b| b.partial_cmp(a).unwrap_or(std::cmp::Ordering::Equal));
      list.truncate(top);
      (list.iter().fold(0.0, |s, x| s + x) / list.len() as f64) as f32
    })
    .collect()
}

/// Niveau de chaque championnat (`leagueLevels`, au moins 3 clubs de niveau connu).
fn league_levels(m: &Matrix, levels: &[f32]) -> Vec<f32> {
  let mut sum = vec![0.0f64; m.leagues];
  let mut count = vec![0u32; m.leagues];
  for (i, &league) in m.club_league.iter().enumerate() {
    let level = levels[i];
    if league < 0 || league as usize >= m.leagues || level.is_nan() {
      continue;
    }
    sum[league as usize] += level as f64;
    count[league as usize] += 1;
  }
  sum.iter().zip(&count).map(|(&s, &c)| if c >= 3 { (s / c as f64) as f32 } else { f32::NAN }).collect()
}

fn league_level_of(m: &Matrix, levels: &[f32], club: i32) -> f64 {
  let league = if club >= 0 { m.club_league.get(club as usize).copied().unwrap_or(-1) } else { -1 };
  if league >= 0 { levels.get(league as usize).map_or(f64::NAN, |&v| v as f64) } else { f64::NAN }
}

struct Sample<'a> {
  p: &'a Player,
  group: usize,
  score: f64,
  level: f64,
  league: f64,
}

fn output_index(norms: &[(Stat, f64, f64)], p: &Player, weights: &[(Stat, f64)]) -> Option<f64> {
  let mut sum = 0.0;
  let mut weight = 0.0;
  for &(stat, w) in weights {
    let Some(v) = stat_value(p, stat) else { continue };
    let Some(&(_, mean, sd)) = norms.iter().find(|n| n.0 == stat) else { continue };
    if sd == 0.0 || w == 0.0 {
      continue;
    }
    let sign = if stat == Stat::Conceded { -1.0 } else { 1.0 };
    sum += (sign * w * (v - mean)) / sd;
    weight += w;
  }
  (weight != 0.0).then(|| sum / weight)
}

fn mean(vs: &[f64]) -> f64 {
  if vs.is_empty() { 0.0 } else { vs.iter().fold(0.0, |a, v| a + v) / vs.len() as f64 }
}

fn league_or_proxy(league: f64, level: f64, fit_league: f64) -> f64 {
  if !league.is_nan() { league } else if !level.is_nan() { level } else { fit_league }
}

/// Apprend le modèle (`buildModel`).
pub fn build_model(m: &Matrix, req: &ModelRequest) -> Result<Model, String> {
  let best = best_scores(m, &req.rating)?;
  let scores: Vec<f32> = best.iter().map(|b| b.0).collect();
  let params = &req.params;
  let levels = club_levels(m, &scores, params.club_top as usize, params.club_min_players as usize);
  let leagues = league_levels(m, &levels);
  let mut stat_names = HashMap::new();
  let weights: Vec<Vec<(Stat, f64)>> = GROUPS
    .iter()
    .map(|g| {
      params.output_weights.iter().find(|(name, _)| name == g).map_or_else(Vec::new, |(_, list)| {
        list
          .iter()
          .filter_map(|(s, w)| {
            let stat = Stat::parse(s)?;
            stat_names.insert(stat, s.clone());
            Some((stat, *w))
          })
          .collect()
      })
    })
    .collect();

  let mut groups: HashMap<(Line, usize), Vec<(f64, f64)>> = HashMap::new();
  let mut lines: HashMap<Line, Vec<(f64, f64)>> = HashMap::new();
  let mut played: Vec<Sample> = Vec::new();
  for (i, p) in m.players.iter().enumerate() {
    let score = scores[i] as f64;
    let Some(pos) = primary_position(&m.positions[i * 15..(i + 1) * 15]) else { continue };
    if score <= 0.0 {
      continue;
    }
    let (line, group) = position_info(pos).unwrap();
    if p.stats.map_or(0.0, |s| s.minutes) >= params.output_min_minutes {
      played.push(Sample {
        p,
        group,
        score,
        level: if p.club >= 0 { levels[p.club as usize] as f64 } else { f64::NAN },
        league: league_level_of(m, &leagues, p.club),
      });
    }
    let Some(value) = known_value(p) else { continue };
    if p.club < 0 {
      continue;
    }
    let point = (log_cost(value), score);
    groups.entry((line, age_band(age_at(p.birth, req.today), &params.age_bands))).or_default().push(point);
    lines.entry(line).or_default().push(point);
  }
  let fit = |pts: &Vec<(f64, f64)>| fit_curve(pts, (pts.len() as f64 / 25.0).ceil().max(40.0));
  let by_group = groups.iter().filter(|(_, pts)| pts.len() as f64 >= params.market_min_group).map(|(k, pts)| (*k, fit(pts))).collect();
  let by_line = lines.iter().map(|(k, pts)| (*k, fit(pts))).collect();

  // rendement (`buildOutput`)
  let mut norms = Vec::new();
  let mut fits = Vec::new();
  for (g, group_weights) in weights.iter().enumerate() {
    let list: Vec<&Sample> = played.iter().filter(|s| s.group == g).collect();
    let mut stats = Vec::new();
    for &(stat, _) in group_weights {
      let vs: Vec<f64> = list.iter().filter_map(|s| stat_value(s.p, stat)).collect();
      if vs.len() < 50 {
        continue;
      }
      let mean = vs.iter().fold(0.0, |a, v| a + v) / vs.len() as f64;
      let sd = (vs.iter().fold(0.0, |a, v| a + (v - mean) * (v - mean)) / vs.len() as f64).sqrt();
      stats.push((stat, mean, sd));
    }
    let level = mean(&list.iter().map(|s| s.level).filter(|v| !v.is_nan()).collect::<Vec<_>>());
    let known: Vec<f64> = list.iter().map(|s| s.league).filter(|v| !v.is_nan()).collect();
    let league = if known.is_empty() { level } else { mean(&known) };
    let points: Vec<(Vec<f64>, f64)> = list
      .iter()
      .filter_map(|s| {
        let y = output_index(&stats, s.p, group_weights)?;
        Some((vec![s.score, if s.level.is_nan() { level } else { s.level }, league_or_proxy(s.league, s.level, league)], y))
      })
      .collect();
    let mut fitted = None;
    if points.len() >= 100 {
      let with_league = if known.len() >= 100 { regress(&points) } else { None };
      let coef = with_league.or_else(|| regress(&points.iter().map(|(x, y)| (x[..2].to_vec(), *y)).collect::<Vec<_>>()));
      if let Some(coef) = coef {
        let (a, b, c, d) = (coef[0], coef[1], coef[2], coef.get(3).copied().unwrap_or(0.0));
        let sd = (points.iter().fold(0.0, |s, (x, y)| {
          let r = y - a - b * x[0] - c * x[1] - d * x[2];
          s + r * r
        }) / points.len() as f64)
          .sqrt();
        if sd > 0.0 {
          fitted = Some(Fit { a, b, c, d, sd, level, league });
        }
      }
    }
    norms.push(stats);
    fits.push(fitted);
  }
  Ok(Model { scores, club_levels: levels, league_levels: leagues, by_group, by_line, age_bands: params.age_bands.clone(), norms, fits, weights, stat_names })
}

/// Modèle tel que le front le reconstruit (`MoneyballModel`) ; NaN → null.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelView {
  by_group: Vec<(String, Curve)>,
  by_line: Vec<(String, Curve)>,
  age_bands: Vec<f64>,
  norms: Vec<(String, Vec<(String, f64, f64)>)>,
  fits: Vec<(String, Fit)>,
  // f32 envoyés en f64 : relus exactement par Float32Array.from
  scores: Vec<f64>,
  club_levels: Vec<Option<f64>>,
  league_levels: Vec<Option<f64>>,
}

impl Model {
  pub fn view(&self) -> ModelView {
    let nan = |v: &f32| (!v.is_nan()).then_some(*v as f64);
    ModelView {
      by_group: self.by_group.iter().map(|((line, band), c)| (format!("{}:{}", line.name(), band), c.clone())).collect(),
      by_line: self.by_line.iter().map(|(line, c)| (line.name().to_string(), c.clone())).collect(),
      age_bands: self.age_bands.clone(),
      norms: GROUPS
        .iter()
        .zip(&self.norms)
        .map(|(g, list)| (g.to_string(), list.iter().map(|(s, m, sd)| (self.stat_names[s].clone(), *m, *sd)).collect()))
        .collect(),
      fits: GROUPS.iter().zip(&self.fits).filter_map(|(g, f)| f.map(|f| (g.to_string(), f))).collect(),
      scores: self.scores.iter().map(|&v| v as f64).collect(),
      club_levels: self.club_levels.iter().map(nan).collect(),
      league_levels: self.league_levels.iter().map(nan).collect(),
    }
  }
}

static MODEL: Mutex<Option<(String, u64, Arc<Model>)>> = Mutex::new(None);

/// Modèle en mémoire pour cette clé et cette base, sinon appris (et gardé).
pub fn model_for(m: &Matrix, req: &ModelRequest) -> Result<Arc<Model>, String> {
  let id = m.refreshed_at;
  if let Some((key, base, model)) = MODEL.lock().unwrap_or_else(|e| e.into_inner()).as_ref() {
    if *key == req.key && *base == id {
      return Ok(model.clone());
    }
  }
  let model = Arc::new(build_model(m, req)?);
  *MODEL.lock().unwrap_or_else(|e| e.into_inner()) = Some((req.key.clone(), id, model.clone()));
  Ok(model)
}

// --- évaluation -----------------------------------------------------------------------------------------

fn round1(n: f64) -> f64 {
  js_round(n * 10.0) / 10.0
}

fn expected_score(model: &Model, line: Line, age: f64, cost: f64) -> Option<f64> {
  let curve = model.by_group.get(&(line, age_band(age, &model.age_bands))).or_else(|| model.by_line.get(&line))?;
  (!curve.is_empty()).then(|| read_curve(curve, log_cost(cost)))
}

fn fee_factor(p: &Player, today: GameDate, fee: &FeeParams) -> f64 {
  let Some(end) = p.contract_end else { return 1.0 };
  let days = (game_days(end) - game_days(today)) as f64;
  if days <= 0.0 {
    fee.expired
  } else if days <= fee.short_days {
    fee.short
  } else if days <= fee.year_days {
    fee.year
  } else {
    1.0
  }
}

/// Champs d'une ligne évaluée (`MoneyballRow` sans le joueur ni le poste) ; NaN = null.
const ROW_FIELDS: usize = 17;

/// Évalue les joueurs qui passent les filtres (`evaluateMoneyball`) : `ROW_FIELDS` f64 par ligne (index, âge, poste,
/// note sur le poste, note, niveau du club, championnat, niveau du championnat, gain, surplus, rendement,
/// rendement brut, facteur, contrat, championnat (critère), indemnité, score), dans l'ordre de la base.
#[cfg(test)]
pub fn evaluate(m: &Matrix, req: &EvalRequest) -> Result<Vec<u8>, String> {
  Ok(evaluate_rows(m, req)?.iter().flat_map(|v| v.to_le_bytes()).collect())
}

// --- classement -----------------------------------------------------------------------------------------

/// Dernières évaluations (clé du front, base, lignes à plat), les plus récentes à la fin.
static EVALS: Mutex<Vec<(String, u64, Arc<Vec<f64>>)>> = Mutex::new(Vec::new());
const EVAL_CACHE: usize = 8;

/// Évalue et garde les lignes en mémoire sous la clé du front (voir `rank`) ; renvoie leur nombre.
pub fn evaluate_cached(m: &Matrix, req: &EvalRequest, key: &str) -> Result<u32, String> {
  let rows = Arc::new(evaluate_rows(m, req)?);
  let total = (rows.len() / ROW_FIELDS) as u32;
  let mut evals = EVALS.lock().unwrap_or_else(|e| e.into_inner());
  evals.retain(|(k, base, _)| k != key && *base == m.refreshed_at);
  evals.push((key.to_string(), m.refreshed_at, rows));
  if evals.len() > EVAL_CACHE {
    evals.remove(0);
  }
  Ok(total)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RankRequest {
  key: String,
  weights: Weights,
  sort: String,
  desc: Option<bool>,
  limit: usize,
  /// Tri par texte (nom : par joueur, championnat : par championnat) : classe dans l'ordre alphabétique du front (même
  /// classe = textes jugés égaux, départagés comme des égaux ; -1 = pas de texte).
  text_rank: Option<Vec<i32>>,
}

#[derive(Clone, Copy)]
enum Key {
  Null,
  Num(f64),
  Text(i32),
}

/// Sens d'un premier clic (`moneyballDescending`).
fn descending(sort: &str) -> bool {
  !matches!(sort, "name" | "age" | "fee" | "wage" | "value" | "contractEnd")
}

/// Score d'une ligne selon les poids (`weightedScore`).
fn weighted(r: &[f64], w: &Weights) -> f64 {
  let z = |v: f64| if v.is_nan() { 0.0 } else { v };
  round1(w.gain * r[8] + w.surplus * z(r[9]) + w.perf * z(r[10]) + w.contract * r[13] + w.tier * z(r[14]))
}

/// Classe les lignes gardées par `evaluate_cached` (`rankMoneyball`) : nombre total (f64) puis au plus `limit` lignes
/// (`ROW_FIELDS` f64, score recalculé avec les poids). Erreur si la clé n'est plus en mémoire.
pub fn rank(m: &Matrix, req: &RankRequest) -> Result<Vec<u8>, String> {
  let rows = {
    let evals = EVALS.lock().unwrap_or_else(|e| e.into_inner());
    let found = evals.iter().find(|(k, base, _)| *k == req.key && *base == m.refreshed_at);
    found.map(|e| e.2.clone()).ok_or("évaluation absente")?
  };
  let count = rows.len() / ROW_FIELDS;
  let num = |v: f64| if v.is_nan() { Key::Null } else { Key::Num(v) };
  let opt = |v: Option<f64>| v.map_or(Key::Null, Key::Num);
  let text = |i: usize| match req.text_rank.as_ref().and_then(|r| r.get(i)) {
    Some(&r) if r >= 0 => Key::Text(r),
    _ => Key::Null,
  };
  let mut keyed: Vec<(usize, f64, Key)> = (0..count)
    .map(|k| {
      let r = &rows[k * ROW_FIELDS..(k + 1) * ROW_FIELDS];
      let score = weighted(r, &req.weights);
      let p = &m.players[r[0] as usize];
      let stat = |f: fn(&crate::scout_rating::Stats) -> f64| p.stats.as_ref().map_or(Key::Null, |s| Key::Num(f(s)));
      let key = match req.sort.as_str() {
        "score" => Key::Num(score),
        "gain" => num(r[8]),
        "surplus" => num(r[9]),
        "perf" => num(r[10]),
        "contract" => num(r[13]),
        "tier" => num(r[14]),
        "slotRating" => num(r[3]),
        "fee" => num(r[15]),
        "wage" => opt(p.wage),
        "age" => num(r[1]),
        "name" => text(r[0] as usize),
        "rating" => num(r[4]),
        "value" => opt(known_value(p)),
        "contractEnd" => opt(p.contract_end.map(|d| d.year as f64 * 1000.0 + d.day as f64)),
        "avgRating" => opt(p.avg_rating),
        "ca" => opt(p.ca.map(f64::from)),
        "pa" => opt(p.pa.map(f64::from)),
        "minutes" => stat(|s| s.minutes),
        "goals" => stat(|s| s.goals),
        "assists" => stat(|s| s.assists),
        "xg" => opt(stat_value(p, Stat::Xg)),
        "xa" => opt(stat_value(p, Stat::Xa)),
        "clubLevel" => num(r[5]),
        "league" => if r[6] >= 0.0 { text(r[6] as usize) } else { Key::Null },
        "leagueLevel" => num(r[7]),
        _ => return Err(format!("tri inconnu : {}", req.sort)),
      };
      Ok((k, score, key))
    })
    .collect::<Result<_, String>>()?;
  let dir = if req.desc.unwrap_or_else(|| descending(&req.sort)) { -1.0 } else { 1.0 };
  use std::cmp::Ordering;
  keyed.sort_by(|a, b| {
    let tie = || {
      // à égalité : meilleur score, puis ordre de la base
      b.1.partial_cmp(&a.1).unwrap_or(Ordering::Equal).then((rows[a.0 * ROW_FIELDS] as usize).cmp(&(rows[b.0 * ROW_FIELDS] as usize)))
    };
    match (a.2, b.2) {
      (Key::Null, Key::Null) => tie(),
      (Key::Null, _) => Ordering::Greater,
      (_, Key::Null) => Ordering::Less,
      (Key::Num(x), Key::Num(y)) => {
        if x != y { ((x - y) * dir).partial_cmp(&0.0).unwrap_or(Ordering::Equal) } else { tie() }
      }
      // textes jugés égaux (même classe) : départagés comme des égaux
      (Key::Text(rx), Key::Text(ry)) => {
        if rx != ry { (((rx - ry) as f64) * dir).partial_cmp(&0.0).unwrap_or(Ordering::Equal) } else { tie() }
      }
      _ => Ordering::Equal,
    }
  });
  let mut out = Vec::with_capacity((1 + req.limit.min(count) * ROW_FIELDS) * 8);
  out.extend_from_slice(&(count as f64).to_le_bytes());
  for &(k, score, _) in keyed.iter().take(req.limit) {
    let r = &rows[k * ROW_FIELDS..(k + 1) * ROW_FIELDS];
    for v in &r[..ROW_FIELDS - 1] {
      out.extend_from_slice(&v.to_le_bytes());
    }
    out.extend_from_slice(&score.to_le_bytes());
  }
  Ok(out)
}

fn evaluate_rows(m: &Matrix, req: &EvalRequest) -> Result<Vec<f64>, String> {
  let model = model_for(m, &req.model)?;
  let n = req.slots.len();
  if req.parts.len() != 2 * n {
    return Err("postes invalides".into());
  }
  if n == 0 {
    return Ok(Vec::new());
  }
  let tenths = part_tenths(m, &req.rating, &req.parts)?;
  let f = &req.filters;
  let params = &req.params;
  let today = req.model.today;
  let allowed = f.allowed.as_ref().map(|list| {
    let mut set = vec![false; m.count];
    for &i in list {
      if let Some(v) = set.get_mut(i as usize) {
        *v = true;
      }
    }
    set
  });
  let own_league = league_level_of(m, &model.league_levels, f.own_club);
  let model = &*model;

  let rows: Vec<Vec<f64>> = {
    let threads = std::thread::available_parallelism().map_or(4, |t| t.get()).max(1);
    let chunk = m.count.div_ceil(threads).max(1);
    std::thread::scope(|s| {
      let handles: Vec<_> = (0..m.count)
        .step_by(chunk)
        .map(|first| {
          let (tenths, allowed) = (&tenths, &allowed);
          s.spawn(move || {
            let mut out = Vec::new();
            for i in first..(first + chunk).min(m.count) {
              evaluate_player(m, model, i, &tenths[i * 2 * n..(i + 1) * 2 * n], req, allowed.as_deref(), own_league, today, params, &mut out);
            }
            out
          })
        })
        .collect();
      handles.into_iter().map(|h| h.join().unwrap_or_default()).collect()
    })
  };
  Ok(rows.into_iter().flatten().collect())
}

#[allow(clippy::too_many_arguments)]
fn evaluate_player(
  m: &Matrix, model: &Model, i: usize, tenths: &[u16], req: &EvalRequest, allowed: Option<&[bool]>, own_league: f64, today: GameDate,
  params: &EvalParams, out: &mut Vec<f64>,
) {
  let f = &req.filters;
  let p = &m.players[i];
  if f.hide_loaned && p.owner >= 0 {
    return;
  }
  if f.own_club >= 0 && (if p.owner >= 0 { p.owner } else { p.club }) == f.own_club {
    return;
  }
  if allowed.is_some_and(|a| !a[i]) {
    return;
  }
  if let (Some(max), Some(wage)) = (f.max_wage, p.wage) {
    if wage > max {
      return;
    }
  }
  let score = model.scores[i] as f64;
  if score <= 0.0 {
    return;
  }
  let age = age_at(p.birth, today);
  if f.min_age.is_some_and(|v| age < v) || f.max_age.is_some_and(|v| age > v) {
    return;
  }
  if f.min_ca.is_some_and(|v| p.ca.is_none_or(|ca| (ca as f64) < v)) || f.min_pa.is_some_and(|v| p.pa.is_none_or(|pa| (pa as f64) < v)) {
    return;
  }

  // meilleur poste (`evaluate`)
  let (mut best_slot, mut best_rating, mut best_gain) = (-1.0, 0.0, -1.0);
  for (k, s) in req.slots.iter().enumerate() {
    let rating = (tenths[2 * k] as f64 / 10.0 + tenths[2 * k + 1] as f64 / 10.0) / 2.0;
    let starter = rating.max(s.starter);
    let backup = rating.min(s.starter).max(s.backup);
    let gain = starter - s.starter + params.depth_share * (backup - s.backup);
    if gain > best_gain || (gain == best_gain && rating > best_rating) {
      (best_slot, best_rating, best_gain) = (k as f64, rating, gain);
    }
  }
  let club = if p.club >= 0 { model.club_levels[p.club as usize] as f64 } else { f64::NAN };
  let league = if p.club >= 0 { m.club_league.get(p.club as usize).copied().unwrap_or(-1) } else { -1 };
  let league_level = if league >= 0 { model.league_levels.get(league as usize).map_or(f64::NAN, |&v| v as f64) } else { f64::NAN };
  let pos = primary_position(&m.positions[i * 15..(i + 1) * 15]);
  let value = known_value(p);
  let fee = value.map(|v| v * fee_factor(p, today, &params.fee));
  let mut surplus = None;
  let mut contract = 0.0;
  let mut perf_raw = None;
  let perf_factor = if league_level.is_nan() || own_league.is_nan() {
    1.0
  } else {
    let f = 1.0 + params.league_factor_per_point * (league_level - own_league);
    params.league_factor_min.max(params.league_factor_max.min(f))
  };
  if let Some(pos) = pos {
    let (line, group) = position_info(pos).unwrap();
    // rendement (`outputPoints`)
    let minutes = p.stats.map_or(0.0, |s| s.minutes);
    if let Some(fit) = model.fits[group].filter(|_| minutes >= params.output_min_minutes) {
      if let Some(index) = output_index(&model.norms[group], p, &model.weights[group]) {
        let expected = fit.a + fit.b * score + fit.c * (if club.is_nan() { fit.level } else { club }) + fit.d * league_or_proxy(league_level, club, fit.league);
        let gap = ((index - expected) / fit.sd) * params.output_points_per_sd * (minutes / (minutes + params.output_prior_minutes));
        perf_raw = Some((-params.output_cap).max(params.output_cap.min(gap)));
      }
    }
    if let Some(value) = value {
      if let Some(full) = expected_score(model, line, age, value) {
        surplus = Some(score - full);
        contract = 0.0f64.max(full - expected_score(model, line, age, fee.unwrap()).unwrap());
      }
    }
  }
  let cap = |v: f64| (-params.output_cap).max(params.output_cap.min(v));
  let perf = perf_raw.map(|v| cap(if v >= 0.0 { v * perf_factor } else { v / perf_factor }));
  let tier = if league_level.is_nan() || own_league.is_nan() {
    None
  } else {
    let points = params.tier_per_point * (league_level - own_league);
    Some((-params.tier_cap).max(params.tier_cap.min(points)) + 0.0)
  };
  let gain = round1(0.0f64.max(best_gain));
  let surplus = surplus.map(round1);
  let perf = perf.map(round1);
  let contract = round1(contract);
  let tier = tier.map(round1);
  let w = &params.weights;
  let total = round1(w.gain * gain + w.surplus * surplus.unwrap_or(0.0) + w.perf * perf.unwrap_or(0.0) + w.contract * contract + w.tier * tier.unwrap_or(0.0));
  // filtres sur le résultat
  if let Some(max) = f.max_fee {
    if fee.is_none_or(|v| v > max) {
      return;
    }
  }
  if f.only_gain && gain < params.min_gain {
    return;
  }
  if let Some(r) = &f.reach {
    if r.level.is_some_and(|l| score > l)
      || r.club_level.is_some_and(|l| !club.is_nan() && club > l)
      || matches!((r.fee, fee), (Some(max), Some(v)) if v > max)
      || matches!((r.wage, p.wage), (Some(max), Some(v)) if v > max)
    {
      return;
    }
  }
  let opt = |v: Option<f64>| v.unwrap_or(f64::NAN);
  out.extend_from_slice(&[
    i as f64,
    age,
    best_slot,
    round1(best_rating),
    score,
    if club.is_nan() { f64::NAN } else { round1(club) },
    league as f64,
    if league_level.is_nan() { f64::NAN } else { round1(league_level) },
    gain,
    opt(surplus),
    opt(perf),
    opt(perf_raw.map(round1)),
    perf_factor,
    contract,
    opt(tier),
    opt(fee),
    total,
  ]);
  debug_assert_eq!(ROW_FIELDS, 17);
}

#[cfg(test)]
mod tests {
  use super::*;

  /// Mêmes résultats que le calcul TypeScript : `FM_SCOUT` = base, `FM_RATING_DIR` = dossier des fichiers écrits
  /// par le front (`model.json`, `eval-*.json` : demande et résultats attendus).
  #[test]
  #[ignore]
  fn matches_typescript() {
    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Expected {
      request: ModelRequest,
      by_group: Vec<(String, Curve)>,
      by_line: Vec<(String, Curve)>,
      norms: Vec<(String, Vec<(String, f64, f64)>)>,
      fits: Vec<(String, serde_json::Value)>,
      scores: Vec<f64>,
      club_levels: Vec<Option<f64>>,
      league_levels: Vec<Option<f64>>,
    }
    #[derive(Deserialize)]
    struct EvalFile {
      request: EvalRequest,
      rows: Vec<Option<f64>>,
    }
    let dir = std::path::PathBuf::from(std::env::var("FM_RATING_DIR").expect("FM_RATING_DIR"));
    let m = crate::scout_rating::matrix(&std::fs::read(std::env::var("FM_SCOUT").expect("FM_SCOUT")).unwrap()).unwrap();
    let e: Expected = serde_json::from_slice(&std::fs::read(dir.join("model.json")).unwrap()).unwrap();
    let start = std::time::Instant::now();
    let model = build_model(&m, &e.request).unwrap();
    println!("modèle en {:?}", start.elapsed());
    let v = model.view();
    fn same<T: PartialEq + std::fmt::Debug>(what: &str, got: &[T], expected: &[T]) {
      assert_eq!(got.len(), expected.len(), "{what} : longueur");
      let diffs: Vec<usize> = (0..got.len()).filter(|&i| got[i] != expected[i]).collect();
      if let Some(&i) = diffs.first() {
        panic!("{what} : {} écarts, le premier en {i} : {:?} au lieu de {:?}", diffs.len(), got[i], expected[i]);
      }
    }
    same("notes", &v.scores, &e.scores);
    same("niveaux des clubs", &v.club_levels, &e.club_levels);
    same("niveaux des championnats", &v.league_levels, &e.league_levels);
    let mut by_group = v.by_group.clone();
    by_group.sort_by(|a, b| a.0.cmp(&b.0));
    let mut expected_groups = e.by_group.clone();
    expected_groups.sort_by(|a, b| a.0.cmp(&b.0));
    for ((k, got), (ek, expected)) in by_group.iter().zip(&expected_groups) {
      assert_eq!(k, ek);
      same(&format!("courbe {k}"), got, expected);
    }
    assert_eq!(by_group, expected_groups, "courbes de marché par tranche");
    let mut by_line = v.by_line.clone();
    by_line.sort_by(|a, b| a.0.cmp(&b.0));
    let mut expected_lines = e.by_line.clone();
    expected_lines.sort_by(|a, b| a.0.cmp(&b.0));
    assert_eq!(by_line, expected_lines, "courbes de marché par ligne");
    assert_eq!(v.norms, e.norms, "normes du rendement");
    assert_eq!(serde_json::to_value(&v.fits).unwrap(), serde_json::to_value(&e.fits).unwrap(), "ajustements du rendement");

    for name in ["all", "real"] {
      let file: EvalFile = serde_json::from_slice(&std::fs::read(dir.join(format!("eval-{name}.json"))).unwrap()).unwrap();
      let start = std::time::Instant::now();
      let bytes = evaluate(&m, &file.request).unwrap();
      println!("évaluation « {name} » en {:?} ({} lignes)", start.elapsed(), bytes.len() / 8 / ROW_FIELDS);
      let got: Vec<f64> = bytes.chunks(8).map(|b| f64::from_le_bytes(b.try_into().unwrap())).collect();
      assert_eq!(got.len(), file.rows.len(), "nombre de lignes ({name})");
      for (k, (g, e)) in got.iter().zip(&file.rows).enumerate() {
        let same = match e {
          None => g.is_nan(),
          Some(e) => g == e,
        };
        assert!(same, "{name} : ligne {}, champ {} : {g} au lieu de {e:?}", k / ROW_FIELDS, k % ROW_FIELDS);
      }
    }
  }

  /// Réponses du classement et de la recherche pour les demandes écrites par le front (`rank-*.json`, `search-*.json`
  /// dans `FM_RATING_DIR`) : écrites dans `*.out`, comparées ensuite par le front au calcul TypeScript.
  #[test]
  #[ignore]
  fn answers_front_requests() {
    let dir = std::path::PathBuf::from(std::env::var("FM_RATING_DIR").expect("FM_RATING_DIR"));
    let m = crate::scout_rating::matrix(&std::fs::read(std::env::var("FM_SCOUT").expect("FM_SCOUT")).unwrap()).unwrap();
    let eval: EvalRequest = serde_json::from_slice(&std::fs::read(dir.join("rank-eval.json")).unwrap()).unwrap();
    let start = std::time::Instant::now();
    evaluate_cached(&m, &eval, "k").unwrap();
    println!("évaluation gardée en {:?}", start.elapsed());
    for entry in std::fs::read_dir(&dir).unwrap() {
      let path = entry.unwrap().path();
      let name = path.file_name().unwrap().to_string_lossy().to_string();
      if !name.ends_with(".json") || !(name.starts_with("rank-") || name.starts_with("search-")) || name == "rank-eval.json" {
        continue;
      }
      let bytes = std::fs::read(&path).unwrap();
      let start = std::time::Instant::now();
      let out = if name.starts_with("rank-") {
        rank(&m, &serde_json::from_slice(&bytes).unwrap()).unwrap()
      } else {
        crate::scout_search::search(&m, &serde_json::from_slice(&bytes).unwrap()).unwrap()
      };
      println!("{name} en {:?} ({} octets)", start.elapsed(), out.len());
      std::fs::write(path.with_extension("out"), out).unwrap();
    }
  }

  #[test]
  fn ages_like_javascript_dates() {
    // 29 février 2004 (jour 60) : 18 ans le 1er mars 2022 (jour 60), pas la veille
    let birth = GameDate { day: 60, year: 2004 };
    assert_eq!(age_at(birth, GameDate { day: 59, year: 2022 }), 17.0);
    assert_eq!(age_at(birth, GameDate { day: 60, year: 2022 }), 18.0);
    // jour hors de l'année : déborde sur l'année suivante, comme Date.UTC
    assert_eq!(game_days(GameDate { day: 367, year: 2023 }), game_days(GameDate { day: 2, year: 2024 }));
    assert_eq!(js_round(-2.5), -2.0);
    assert!(js_round(-0.3).is_sign_negative() && js_round(0.3).is_sign_positive());
    assert_eq!(js_round(2.5), 3.0);
    assert_eq!(round1(-0.25), -0.2);
  }

  #[test]
  fn regression_and_curve() {
    let pts: Vec<(Vec<f64>, f64)> = (0..10).map(|i| (vec![i as f64, (i * i) as f64], 1.0 + 2.0 * i as f64 + 0.5 * (i * i) as f64)).collect();
    let c = regress(&pts).unwrap();
    assert!((c[0] - 1.0).abs() < 1e-9 && (c[1] - 2.0).abs() < 1e-9 && (c[2] - 0.5).abs() < 1e-9);
    assert!(regress(&(0..10).map(|i| (vec![i as f64, 2.0 * i as f64], 1.0)).collect::<Vec<_>>()).is_none());
    let curve = fit_curve(&[(1.0, 5.0), (2.0, 3.0), (3.0, 8.0), (4.0, 9.0)], 1.0);
    assert_eq!(curve, vec![(1.5, 4.0), (3.0, 8.0), (4.0, 9.0)]);
  }
}
