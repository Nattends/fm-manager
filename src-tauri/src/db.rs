//! Écritures groupées dans la base de l'application : une liste d'instructions dans UNE transaction,
//! tout ou rien. tauri-plugin-sql travaille avec un pool de connexions : un BEGIN / COMMIT envoyé
//! depuis le JavaScript peut tomber sur des connexions différentes. La commande réutilise ce pool
//! (mêmes réglages : clés étrangères, délai d'attente) et garde une seule connexion du début à la fin.

use serde::{Deserialize, Serialize};
use serde_json::Value;
use sqlx::{Pool, Sqlite};
use tauri_plugin_sql::{DbInstances, DbPool};

/// Même identifiant que côté front (`manualSource.ts`) et que les migrations.
pub(crate) const DB_URL: &str = "sqlite:fm27.db";

#[derive(Deserialize)]
pub struct Statement {
  sql: String,
  #[serde(default)]
  params: Vec<Value>,
}

#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct StatementResult {
  last_insert_id: i64,
  rows_affected: u64,
}

/// Paramètre `{ "$ref": n }` : l'identifiant inséré par l'instruction n° n de la même transaction.
fn reference(value: &Value) -> Option<u64> {
  let object = value.as_object()?;
  if object.len() != 1 {
    return None;
  }
  object.get("$ref")?.as_u64()
}

/// Exécute les instructions dans une transaction ; à la première erreur, rien n'est écrit.
async fn run(pool: &Pool<Sqlite>, statements: Vec<Statement>) -> Result<Vec<StatementResult>, String> {
  // IMMEDIATE : le verrou d'écriture est pris dès le début (avec le délai d'attente habituel).
  let mut tx = pool.begin_with("BEGIN IMMEDIATE").await.map_err(|e| e.to_string())?;
  let mut results: Vec<StatementResult> = Vec::with_capacity(statements.len());
  for (index, statement) in statements.iter().enumerate() {
    let mut query = sqlx::query(&statement.sql);
    for value in &statement.params {
      // Comme le plugin, sauf les nombres entiers, liés en entiers et non en flottants.
      query = if let Some(n) = reference(value) {
        let previous = results.get(n as usize).ok_or_else(|| format!("instruction {index} : référence {n} invalide"))?;
        query.bind(previous.last_insert_id)
      } else {
        match value {
          Value::Null => query.bind(None::<Value>),
          Value::String(s) => query.bind(s.as_str()),
          Value::Number(n) => match n.as_i64() {
            Some(i) => query.bind(i),
            None => query.bind(n.as_f64().unwrap_or_default()),
          },
          other => query.bind(other),
        }
      };
    }
    // Une erreur quitte la fonction : la transaction abandonnée est annulée.
    let done = query.execute(&mut *tx).await.map_err(|e| format!("instruction {index} : {e}"))?;
    results.push(StatementResult { last_insert_id: done.last_insert_rowid(), rows_affected: done.rows_affected() });
  }
  tx.commit().await.map_err(|e| e.to_string())?;
  Ok(results)
}

#[tauri::command]
pub async fn db_transaction(
  instances: tauri::State<'_, DbInstances>,
  statements: Vec<Statement>,
) -> Result<Vec<StatementResult>, String> {
  let pool = {
    let pools = instances.0.read().await;
    let DbPool::Sqlite(pool) = pools.get(DB_URL).ok_or("base de données non ouverte")?;
    pool.clone()
  };
  run(&pool, statements).await
}

#[cfg(test)]
mod tests {
  use super::*;
  use serde_json::json;
  use sqlx::Row;
  use sqlx::sqlite::{SqliteConnectOptions, SqlitePoolOptions};

  fn statement(sql: &str, params: Value) -> Statement {
    serde_json::from_value(json!({ "sql": sql, "params": params })).unwrap()
  }

  /// Base temporaire (sur disque, pour avoir un vrai pool), supprimée à la fin du test.
  fn with_db<F: AsyncFnOnce(Pool<Sqlite>)>(name: &str, test: F) {
    let path = std::env::temp_dir().join(format!("fm27-db-{name}-{}.db", std::process::id()));
    let _ = std::fs::remove_file(&path);
    tauri::async_runtime::block_on(async {
      let options = SqliteConnectOptions::new().filename(&path).create_if_missing(true).foreign_keys(true);
      let pool = SqlitePoolOptions::new().connect_with(options).await.unwrap();
      for sql in [
        "CREATE TABLE p (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, x)",
        "CREATE TABLE a (player_id INTEGER NOT NULL REFERENCES p(id), v INTEGER NOT NULL)",
      ] {
        sqlx::query(sql).execute(&pool).await.unwrap();
      }
      test(pool.clone()).await;
      pool.close().await;
    });
    let _ = std::fs::remove_file(&path);
  }

  async fn count(pool: &Pool<Sqlite>, table: &str) -> i64 {
    sqlx::query(&format!("SELECT COUNT(*) FROM {table}")).fetch_one(pool).await.unwrap().get(0)
  }

  #[test]
  fn commits_and_resolves_references() {
    with_db("commit", async |pool| {
      let results = run(
        &pool,
        vec![
          statement("INSERT INTO p (name) VALUES ($1)", json!(["a"])),
          statement("INSERT INTO a (player_id, v) VALUES ($1, $2), ($1, $3)", json!([{ "$ref": 0 }, 4, 5])),
        ],
      )
      .await
      .unwrap();
      assert_eq!(results[0], StatementResult { last_insert_id: 1, rows_affected: 1 });
      assert_eq!(results[1].rows_affected, 2);
      let sum: i64 = sqlx::query("SELECT SUM(v) FROM a WHERE player_id = 1").fetch_one(&pool).await.unwrap().get(0);
      assert_eq!(sum, 9);
    });
  }

  #[test]
  fn rolls_back_everything_on_failure() {
    with_db("rollback", async |pool| {
      run(&pool, vec![statement("INSERT INTO p (name) VALUES ($1)", json!(["kept"]))]).await.unwrap();
      for failing in [
        statement("INSERT INTO p (name) VALUES ($1)", json!([null])),
        statement("INSERT INTO a (player_id, v) VALUES (99, 1)", json!([])),
        statement("INSERT INTO a (player_id, v) VALUES ($1, 1)", json!([{ "$ref": 5 }])),
      ] {
        let res = run(&pool, vec![statement("DELETE FROM p", json!([])), failing]).await;
        assert!(res.is_err());
        assert_eq!(count(&pool, "p").await, 1);
      }
    });
  }

  /// Rejoue les écritures réelles du front (`src/data/manualSource.test.ts`) sur les vraies migrations, et compare tout
  /// le contenu de la base à celui obtenu en TypeScript.
  #[test]
  fn replays_the_app_writes() {
    #[derive(Deserialize)]
    struct Fixture {
      writes: Vec<Vec<Statement>>,
      expected: std::collections::BTreeMap<String, Vec<String>>,
    }
    let file = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/db/writes.json");
    let fixture: Fixture = serde_json::from_slice(&std::fs::read(file).expect("npm run parity:update")).unwrap();
    with_db("app-writes", async |pool| {
      for table in ["a", "p"] {
        sqlx::query(&format!("DROP TABLE {table}")).execute(&pool).await.unwrap();
      }
      for migration in crate::migrations() {
        sqlx::raw_sql(migration.sql).execute(&pool).await.unwrap();
      }
      for (i, statements) in fixture.writes.into_iter().enumerate() {
        run(&pool, statements).await.unwrap_or_else(|e| panic!("écriture {i} : {e}"));
      }
      let names: Vec<String> = sqlx::query("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name")
        .fetch_all(&pool)
        .await
        .unwrap()
        .iter()
        .map(|r| r.get(0))
        .collect();
      assert_eq!(names, fixture.expected.keys().cloned().collect::<Vec<_>>());
      for (table, expected) in &fixture.expected {
        let columns: Vec<String> =
          sqlx::query(&format!("SELECT name FROM pragma_table_info('{table}') WHERE name NOT LIKE '%\\_at' ESCAPE '\\'"))
            .fetch_all(&pool)
            .await
            .unwrap()
            .iter()
            .map(|r| r.get(0))
            .collect();
        let rows: Vec<String> = sqlx::query(&format!("SELECT json_array({}) FROM {table} ORDER BY 1", columns.join(", ")))
          .fetch_all(&pool)
          .await
          .unwrap()
          .iter()
          .map(|r| r.get(0))
          .collect();
        assert_eq!(&rows, expected, "table {table}");
      }
    });
  }

  #[test]
  fn keeps_parameter_types() {
    with_db("types", async |pool| {
      // colonne sans affinité : le type lié est le type enregistré
      let statements = [json!(null), json!(3), json!(2.5), json!("12"), json!(true)]
        .map(|v| statement("INSERT INTO p (name, x) VALUES ('t', $1)", json!([v])));
      run(&pool, statements.into()).await.unwrap();
      let types: Vec<String> = sqlx::query("SELECT typeof(x) FROM p ORDER BY id")
        .fetch_all(&pool)
        .await
        .unwrap()
        .iter()
        .map(|r| r.get(0))
        .collect();
      assert_eq!(&types[..4], ["null", "integer", "real", "text"]);
    });
  }
}
