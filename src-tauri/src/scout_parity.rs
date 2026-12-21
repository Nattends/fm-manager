//! Parité TS / Rust sur une base synthétique : les demandes et résultats attendus de tests/fixtures/parity sont écrits
//! par le calcul TypeScript (la référence, voir src/domain/parity) et comparés ici exactement. Module de tests de
//! `scout_moneyball` (accès à ses types internes).

use super::*;
use crate::scout_rating::matrix;
use crate::scout_stats::season_stat;
use serde::de::DeserializeOwned;
use serde_json::Value;

fn read(name: &str) -> Vec<u8> {
  let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/parity").join(name);
  std::fs::read(&path).unwrap_or_else(|e| panic!("{} : {e} (npm run parity:update)", path.display()))
}

fn database() -> Matrix {
  matrix(&read("db.bin")).expect("base synthétique illisible")
}

/// Remplace les « @n » par le bloc partagé n (les blocs partagés en contiennent eux-mêmes).
fn resolve(v: &Value, shared: &[Value]) -> Value {
  match v {
    Value::String(s) => match s.strip_prefix('@').and_then(|n| n.parse::<usize>().ok()) {
      Some(i) => resolve(&shared[i], shared),
      None => v.clone(),
    },
    Value::Array(list) => Value::Array(list.iter().map(|x| resolve(x, shared)).collect()),
    Value::Object(map) => Value::Object(map.iter().map(|(k, x)| (k.clone(), resolve(x, shared))).collect()),
    _ => v.clone(),
  }
}

fn parse<T: DeserializeOwned>(v: &Value) -> T {
  serde_json::from_value(v.clone()).expect("demande illisible")
}

fn name(case: &Value) -> &str {
  case["name"].as_str().expect("nom de cas")
}

/// `cases.json`, blocs partagés remis en place.
fn cases() -> Value {
  let file: Value = serde_json::from_slice(&read("cases.json")).unwrap();
  resolve(&file["cases"], file["shared"].as_array().unwrap())
}

/// Mêmes nombres au bit près (« -0 » compris), NaN = NaN ; `width` nombres par ligne après `skip` nombres d'en-tête.
fn same_numbers(what: &str, got: &[u8], expected: &[u8], skip: usize, width: usize) {
  assert_eq!(got.len(), expected.len(), "{what} : longueur ({} lignes au lieu de {})", got.len() / 8 / width, expected.len() / 8 / width);
  let number = |b: &[u8]| f64::from_le_bytes(b.try_into().unwrap());
  for (k, (g, e)) in got.chunks(8).zip(expected.chunks(8)).enumerate() {
    let (g, e) = (number(g), number(e));
    let at = k.saturating_sub(skip);
    assert!((g.is_nan() && e.is_nan()) || g.to_bits() == e.to_bits(), "{what} : ligne {}, champ {} : {g} au lieu de {e}", at / width, at % width);
  }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct ExpectedModel {
  by_group: Vec<(String, Curve)>,
  by_line: Vec<(String, Curve)>,
  norms: Vec<(String, Vec<(String, f64, f64)>)>,
  fits: Vec<(String, HashMap<String, f64>)>,
  /// Absentes des fichiers synthétiques : vérifiées avec `best.bin`.
  scores: Option<Vec<f64>>,
  club_levels: Vec<Option<f64>>,
  league_levels: Vec<Option<f64>>,
}

fn same<T: PartialEq + std::fmt::Debug>(what: &str, got: &[T], expected: &[T]) {
  assert_eq!(got.len(), expected.len(), "{what} : longueur");
  let diffs: Vec<usize> = (0..got.len()).filter(|&i| got[i] != expected[i]).collect();
  if let Some(&i) = diffs.first() {
    panic!("{what} : {} écarts, le premier en {i} : {:?} au lieu de {:?}", diffs.len(), got[i], expected[i]);
  }
}

/// Compare un modèle appris à celui du front (aussi utilisé par le test sur une base réelle).
pub(super) fn assert_model(model: &Model, e: &ExpectedModel) {
  let v = model.view();
  if let Some(scores) = &e.scores {
    same("notes", &v.scores, scores);
  }
  same("niveaux des clubs", &v.club_levels, &e.club_levels);
  same("niveaux des championnats", &v.league_levels, &e.league_levels);
  for (what, mut got, mut expected) in [("courbe", v.by_group.clone(), e.by_group.clone()), ("courbe de ligne", v.by_line.clone(), e.by_line.clone())] {
    got.sort_by(|a, b| a.0.cmp(&b.0));
    expected.sort_by(|a, b| a.0.cmp(&b.0));
    for ((k, got), (ek, expected)) in got.iter().zip(&expected) {
      assert_eq!(k, ek, "{what}");
      same(&format!("{what} {k}"), got, expected);
    }
    assert_eq!(got.len(), expected.len(), "nombre de {what}s");
  }
  assert_eq!(v.norms, e.norms, "normes du rendement");
  let fits: Vec<(String, HashMap<String, f64>)> =
    v.fits.iter().map(|(g, f)| (g.clone(), serde_json::from_value(serde_json::to_value(f).unwrap()).unwrap())).collect();
  assert_eq!(fits, e.fits, "ajustements du rendement");
}

/// Champs décodés de chaque joueur et toutes ses stats.
#[test]
fn players_and_season_stats() {
  let m = database();
  let cases = cases();
  let stats: Vec<String> = parse(&cases["stats"]);
  let today: GameDate = parse(&cases["today"]);
  let count = cases["detailedPlayers"].as_u64().unwrap() as usize;
  let width = 14 + stats.len();
  let mut got = Vec::new();
  for p in &m.players[..count] {
    let num = |v: Option<f64>| v.unwrap_or(f64::NAN);
    let row = [
      p.birth.day as f64,
      p.birth.year as f64,
      p.club as f64,
      p.owner as f64,
      num(p.contract_end.map(|d| d.day as f64)),
      num(p.contract_end.map(|d| d.year as f64)),
      num(p.wage),
      num(p.value),
      num(p.avg_rating),
      p.foot as f64,
      num(p.ca.map(f64::from)),
      num(p.pa.map(f64::from)),
      num(p.stats.map(|s| s.minutes)),
      age_at(p.birth, today),
    ];
    let values = row.into_iter().chain(stats.iter().map(|s| num(season_stat(p, s))));
    got.extend(values.flat_map(f64::to_le_bytes));
  }
  same_numbers("joueurs", &got, &read("players.bin"), 0, width);
}

#[test]
fn ratings() {
  let m = database();
  for case in cases()["rating"].as_array().unwrap() {
    let name = name(case);
    let request: Request = parse(&case["request"]);
    let got = match case["kind"].as_str().unwrap() {
      "best" => crate::scout_rating::best(&m, &request),
      _ => crate::scout_rating::parts(&m, &request, &parse::<Vec<Part>>(&case["parts"])),
    }
    .unwrap();
    let expected = read(&format!("{name}.bin"));
    assert_eq!(got.len(), expected.len(), "{name} : longueur");
    if let Some(at) = got.iter().zip(&expected).position(|(a, b)| a != b) {
      panic!("{name} : premier octet différent en {at} (sur {})", got.len());
    }
  }
}

#[test]
fn search() {
  let m = database();
  let mut wrong = Vec::new();
  for case in cases()["search"].as_array().unwrap() {
    let name = name(case);
    let got = crate::scout_search::search(&m, &parse(&case["request"])).unwrap();
    if got != read(&format!("search-{name}.bin")) {
      wrong.push(name.to_string());
    }
  }
  assert!(wrong.is_empty(), "recherches différentes : {wrong:?}");
}

#[test]
fn moneyball() {
  let m = database();
  // les modèles d'abord : un écart y est plus facile à lire que dans les lignes
  let cases = cases();
  let mut checked = 0;
  for case in cases["eval"].as_array().unwrap() {
    let request: EvalRequest = parse(&case["request"]);
    if let Some(model_name) = request.model.key.strip_prefix("parité-") {
      let file: Value = serde_json::from_slice(&read(&format!("model-{model_name}.json"))).unwrap();
      let expected: ExpectedModel = parse(&file);
      let model = build_model(&m, &request.model).unwrap();
      assert_model(&model, &expected);
      // les notes du modèle sont les meilleures notes (mêmes rôles et réglages)
      let best = read("best.bin");
      let scores: Vec<u8> = model.scores.iter().flat_map(|v| v.to_le_bytes()).collect();
      assert!(scores[..] == best[..scores.len()], "notes du modèle {model_name}");
      checked += 1;
    }
  }
  assert!(checked > 0, "aucun modèle vérifié");

  for case in cases["eval"].as_array().unwrap() {
    let name = name(case);
    let request: EvalRequest = parse(&case["request"]);
    let got = evaluate(&m, &request).unwrap();
    same_numbers(&format!("évaluation {name}"), &got, &read(&format!("eval-{name}.bin")), 0, ROW_FIELDS);
    evaluate_cached(&m, &request, name).unwrap();
    for ranking in case["ranks"].as_array().unwrap() {
      let rank_name = self::name(ranking);
      let got = rank(&m, &parse(&ranking["request"])).unwrap();
      same_numbers(rank_name, &got, &read(&format!("{rank_name}.bin")), 1, ROW_FIELDS);
    }
  }
}
