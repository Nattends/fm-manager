//! Stats de la saison d'un joueur de la base : portage exact de `STAT_DEFS` / `seasonStat` (src/domain/seasonStats.ts),
//! pour trier en Rust. Les bases lues ici (FMS8 à FMSA) ont toujours les stats étendues ; les trois stats FMSA sont optionnelles.

use crate::scout_rating::{Player, Stats};

/// Tirs, passes, tacles… minimum pour un pourcentage (`MIN_SHOTS`, `MIN_PASSES`…).
const MIN_COUNT: f64 = 10.0;
const MIN_PASSES: f64 = 20.0;

/// Valeur d'une stat (`seasonStat`) ; None si elle est inconnue ou si le nom n'existe pas.
pub fn season_stat(p: &Player, stat: &str) -> Option<f64> {
  let s: &Stats = p.stats.as_ref()?;
  let per90 = |n: f64| (n * 90.0) / s.minutes;
  let pct = |n: f64, d: f64, min: f64| (d >= min).then(|| (n / d) * 100.0);
  // (stat détaillée, stat de gardien)
  let (detailed, keeper) = match stat {
    "apps" | "minutes" | "goals" | "assists" | "pom" | "goals90" | "assists90" => (false, false),
    "saves90" | "savePct" | "conceded90" => (true, true),
    _ => (true, false),
  };
  if detailed && s.passes == 0.0 && s.shots == 0.0 {
    return None;
  }
  if keeper && s.saves == 0.0 && s.conceded == 0.0 {
    return None;
  }
  match stat {
    "apps" => Some(s.starts + s.subs),
    "minutes" => Some(s.minutes),
    "goals" => Some(s.goals),
    "assists" => Some(s.assists),
    "pom" => Some(s.pom),
    "goals90" => Some(per90(s.goals)),
    "xg90" => Some(per90(s.xg)),
    "npXg90" => s.np_xg.map(|v| per90(v)),
    "xgDiff" => Some(s.goals - s.xg),
    "shots90" => Some(per90(s.shots)),
    "shotsOnTarget90" => Some(per90(s.shots_on_target)),
    "shotAccuracy" => pct(s.shots_on_target, s.shots, MIN_COUNT),
    "conversion" => pct(s.goals, s.shots, MIN_COUNT),
    "xgPerShot" => (s.shots >= MIN_COUNT).then(|| s.xg / s.shots),
    "assists90" => Some(per90(s.assists)),
    "xa90" => Some(per90(s.xa)),
    "keyPasses90" => s.key_passes.map(|v| per90(v)),
    "passes90" => Some(per90(s.passes)),
    "passPct" => pct(s.passes_done, s.passes, MIN_PASSES),
    "dribbles90" => Some(per90(s.dribbles)),
    "tacklesWon90" => Some(per90(s.tackles_won)),
    "tackleWinPct" => pct(s.tackles_won, s.tackles, MIN_COUNT),
    "pressuresCompleted90" => s.pressures_completed.map(|v| per90(v)),
    "crosses90" => Some(per90(s.crosses)),
    "crossPct" => pct(s.crosses_done, s.crosses, MIN_COUNT),
    "aerialsWon90" => Some(per90(s.aerials_won)),
    "aerialWinPct" => pct(s.aerials_won, s.aerials, MIN_COUNT),
    "fouls90" => Some(per90(s.fouls)),
    "fouled90" => Some(per90(s.fouled)),
    "offsides90" => Some(per90(s.offsides)),
    "saves90" => Some(per90(s.saves)),
    "savePct" => pct(s.saves, s.saves + s.conceded, MIN_COUNT),
    "conceded90" => Some(per90(s.conceded)),
    _ => None,
  }
}

/// Le nom est-il une stat de la saison (`isSeasonStat`) ?
pub fn is_season_stat(stat: &str) -> bool {
  matches!(
    stat,
    "apps" | "minutes" | "goals" | "assists" | "pom" | "goals90" | "xg90" | "npXg90" | "xgDiff" | "shots90" | "shotsOnTarget90" | "shotAccuracy"
      | "conversion" | "xgPerShot" | "assists90" | "xa90" | "keyPasses90" | "passes90" | "passPct" | "dribbles90" | "tacklesWon90" | "tackleWinPct"
      | "pressuresCompleted90" | "crosses90" | "crossPct" | "aerialsWon90" | "aerialWinPct" | "fouls90" | "fouled90" | "offsides90" | "saves90" | "savePct"
      | "conceded90"
  )
}

#[cfg(test)]
mod tests {
  use super::*;
  use crate::scout_rating::GameDate;

  fn player(stats: Stats) -> Player {
    Player {
      birth: GameDate { day: 1, year: 2000 }, club: -1, owner: -1, contract_end: None,
      wage: None, value: None, avg_rating: None, foot: 0, stats: Some(stats), ca: None, pa: None,
    }
  }

  #[test]
  fn computes_advanced_stats_only_when_present() {
    let p = player(Stats {
      minutes: 900.0, passes: 100.0, shots: 20.0,
      key_passes: Some(29.0), pressures_completed: Some(58.0), np_xg: Some(29.0), ..Default::default()
    });
    assert!((season_stat(&p, "keyPasses90").unwrap() - 2.9).abs() < 1e-9);
    assert!((season_stat(&p, "pressuresCompleted90").unwrap() - 5.8).abs() < 1e-9);
    assert!((season_stat(&p, "npXg90").unwrap() - 2.9).abs() < 1e-9);

    let old = player(Stats { minutes: 900.0, passes: 100.0, shots: 20.0, ..Default::default() });
    assert_eq!(season_stat(&old, "keyPasses90"), None);
    assert_eq!(season_stat(&old, "pressuresCompleted90"), None);
    assert_eq!(season_stat(&old, "npXg90"), None);
  }
}
