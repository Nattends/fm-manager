//! Copies automatiques de la base de l'application (`db-backups/`), faites au démarrage avant toute migration : une par
//! jour d'utilisation, et une au premier lancement de chaque version. Une copie est aussi faite avant chaque
//! restauration et chaque import JSON. `VACUUM INTO` donne un fichier cohérent, même si la base est ouverte ailleurs.

use serde::Serialize;
use sqlx::sqlite::SqliteConnectOptions;
use sqlx::{ConnectOptions, Connection, Row};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tauri::plugin::TauriPlugin;
use tauri::{Manager, Runtime};
use tauri_plugin_sql::{DbInstances, DbPool};

use crate::db::DB_URL;

const DB_FILE: &str = "fm27.db";
/// Copies de démarrage et de mise à jour gardées.
const KEEP_AUTO: usize = 5;
/// Copies faites avant une restauration ou un import, gardées à part : elles ne chassent pas les précédentes.
const KEEP_SAFETY: usize = 2;
/// Délai entre deux copies de démarrage : relancer l'appli plusieurs fois ne chasse pas les anciennes copies.
const START_DELAY_MS: u64 = 12 * 3600 * 1000;

/// Échec de la copie de démarrage, affiché dans les réglages.
static LAST_ERROR: Mutex<Option<String>> = Mutex::new(None);

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct DbCopy {
  /// Nom du fichier : `<date en ms>_<version>_<motif>.db`.
  name: String,
  at: u64,
  /// Version de l'appli qui a fait la copie.
  version: String,
  /// `start`, `update`, `restore` ou `import`.
  reason: String,
  bytes: u64,
}

impl DbCopy {
  fn automatic(&self) -> bool {
    self.reason == "start" || self.reason == "update"
  }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DbCopies {
  /// De la plus récente à la plus ancienne.
  copies: Vec<DbCopy>,
  error: Option<String>,
}

fn millis(t: SystemTime) -> u64 {
  t.duration_since(UNIX_EPOCH).map_or(0, |d| d.as_millis() as u64)
}

/// Copies du dossier, de la plus récente à la plus ancienne ; les autres fichiers sont ignorés.
fn list(dir: &Path) -> Vec<DbCopy> {
  let mut copies: Vec<DbCopy> = std::fs::read_dir(dir)
    .into_iter()
    .flatten()
    .flatten()
    .filter_map(|e| {
      let name = e.file_name().into_string().ok()?;
      let mut parts = name.strip_suffix(".db")?.splitn(3, '_');
      let at = parts.next()?.parse().ok()?;
      let (version, reason) = (parts.next()?.to_string(), parts.next()?.to_string());
      Some(DbCopy { at, version, reason, bytes: e.metadata().ok()?.len(), name })
    })
    .collect();
  copies.sort_by(|a, b| b.at.cmp(&a.at));
  copies
}

fn options(db: &Path) -> SqliteConnectOptions {
  SqliteConnectOptions::new().filename(db).create_if_missing(false).disable_statement_logging()
}

/// Copie la base, puis supprime les copies en trop. Rien n'est supprimé si la copie échoue.
async fn create(db: &Path, dir: &Path, version: &str, reason: &str, now: u64) -> Result<(), String> {
  std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
  let tmp = dir.join("copy.tmp");
  let _ = std::fs::remove_file(&tmp);
  let written = async {
    let mut conn = options(db).connect().await.map_err(|e| e.to_string())?;
    let done = sqlx::query("VACUUM INTO $1").bind(tmp.to_string_lossy().into_owned()).execute(&mut conn).await;
    let _ = conn.close().await;
    done.map_err(|e| e.to_string())?;
    std::fs::rename(&tmp, dir.join(format!("{now}_{version}_{reason}.db"))).map_err(|e| e.to_string())
  }
  .await;
  if written.is_err() {
    let _ = std::fs::remove_file(&tmp);
    return written;
  }
  let (auto, safety): (Vec<_>, Vec<_>) = list(dir).into_iter().partition(DbCopy::automatic);
  for old in auto.iter().skip(KEEP_AUTO).chain(safety.iter().skip(KEEP_SAFETY)) {
    let _ = std::fs::remove_file(dir.join(&old.name));
  }
  Ok(())
}

/// Fichier annexe de SQLite (`-wal`…) à côté de la base.
fn beside(db: &Path, suffix: &str) -> PathBuf {
  PathBuf::from(format!("{}{suffix}", db.to_string_lossy()))
}

/// Dernière écriture : en mode WAL, elle peut n'être que dans le fichier `-wal` si l'appli a été fermée brutalement.
fn last_write(db: &Path) -> Option<u64> {
  [db.to_path_buf(), beside(db, "-wal")]
    .iter()
    .filter_map(|f| std::fs::metadata(f).ok().filter(|m| m.len() > 0)?.modified().ok())
    .map(millis)
    .max()
}

/// Copie de démarrage, si la base a changé depuis la dernière copie et qu'elle est due (voir l'en-tête).
async fn at_startup(db: &Path, dir: &Path, version: &str, now: u64) -> Result<(), String> {
  let Some(written) = last_write(db) else { return Ok(()) };
  let copies = list(dir);
  let new_version = copies.iter().all(|c| c.version != version);
  if let Some(last) = copies.iter().find(|c| c.automatic()) {
    if written <= last.at || (!new_version && now < last.at.saturating_add(START_DELAY_MS)) {
      return Ok(());
    }
  }
  create(db, dir, version, if new_version { "update" } else { "start" }, now).await
}

/// Vérifie qu'un fichier est une base saine de l'appli, d'un schéma que cette version sait lire.
async fn check(file: &Path, last_migration: i64) -> Result<(), String> {
  let mut conn = options(file).connect().await.map_err(|e| e.to_string())?;
  let result = async {
    let state: String = sqlx::query("PRAGMA quick_check(1)").fetch_one(&mut conn).await.map_err(|e| e.to_string())?.get(0);
    if state != "ok" {
      return Err(format!("damaged copy: {state}"));
    }
    let version: i64 =
      sqlx::query("SELECT MAX(version) FROM _sqlx_migrations").fetch_one(&mut conn).await.map_err(|e| e.to_string())?.get(0);
    if version > last_migration {
      return Err("this copy was made by a newer version of the app".into());
    }
    Ok(())
  }
  .await;
  let _ = conn.close().await;
  result
}

/// Copie la base actuelle avant de la remplacer. Abîmée, elle est gardée telle quelle à côté, sous un nom qui ne la
/// propose pas à la restauration : c'est justement là qu'il faut pouvoir restaurer.
async fn copy_current(db: &Path, dir: &Path, version: &str, now: u64) -> Result<(), String> {
  if !db.exists() || create(db, dir, version, "restore", now).await.is_ok() {
    return Ok(());
  }
  let _ = std::fs::copy(beside(db, "-wal"), dir.join(format!("damaged-{now}.db-wal")));
  std::fs::copy(db, dir.join(format!("damaged-{now}.db"))).map(|_| ()).map_err(|e| e.to_string())
}

/// Met `staged` à la place de la base, fermée. Le renommage est retenté : un antivirus peut tenir le fichier un instant.
fn swap(staged: &Path, db: &Path) -> Result<(), String> {
  let mut attempt = 0;
  loop {
    match std::fs::rename(staged, db) {
      Ok(()) => break,
      Err(e) if attempt == 10 => return Err(e.to_string()),
      Err(_) => std::thread::sleep(Duration::from_millis(200)),
    }
    attempt += 1;
  }
  // un journal de l'ancienne base ne doit pas être appliqué à la nouvelle
  for suffix in ["-journal", "-wal", "-shm"] {
    let _ = std::fs::remove_file(beside(db, suffix));
  }
  Ok(())
}

fn paths<R: Runtime>(app: &tauri::AppHandle<R>) -> Result<(PathBuf, PathBuf), String> {
  // même dossier que tauri-plugin-sql
  let base = app.path().app_config_dir().map_err(|e| e.to_string())?;
  Ok((base.join(DB_FILE), base.join("db-backups")))
}

/// Copie de démarrage. Sous forme de plugin : son initialisation précède la création de la fenêtre, donc l'ouverture de
/// la base et ses migrations. Un échec n'empêche pas l'appli de démarrer.
pub fn init<R: Runtime>() -> TauriPlugin<R> {
  tauri::plugin::Builder::new("db-copies")
    .setup(|app, _| {
      let version = app.package_info().version.to_string();
      let done = paths(app).and_then(|(db, dir)| {
        tauri::async_runtime::block_on(at_startup(&db, &dir, &version, millis(SystemTime::now())))
      });
      if let Err(e) = done {
        log::error!("copie de la base : {e}");
        *LAST_ERROR.lock().unwrap_or_else(|p| p.into_inner()) = Some(e);
      }
      Ok(())
    })
    .build()
}

#[tauri::command]
pub fn db_copies(app: tauri::AppHandle) -> Result<DbCopies, String> {
  let (_, dir) = paths(&app)?;
  Ok(DbCopies { copies: list(&dir), error: LAST_ERROR.lock().unwrap_or_else(|p| p.into_inner()).clone() })
}

/// Copie de sécurité avant un import JSON, qui remplace toutes les données.
#[tauri::command]
pub async fn db_copy_before_import(app: tauri::AppHandle) -> Result<(), String> {
  let (db, dir) = paths(&app)?;
  create(&db, &dir, &app.package_info().version.to_string(), "import", millis(SystemTime::now())).await
}

/// Remplace la base par une copie, après avoir copié la base actuelle. L'appli doit être relancée ensuite : les
/// migrations éventuelles ne sont appliquées qu'au démarrage. En cas d'échec, la base actuelle reste en place et ouverte.
#[tauri::command]
pub async fn db_copy_restore(app: tauri::AppHandle, instances: tauri::State<'_, DbInstances>, name: String) -> Result<(), String> {
  let (db, dir) = paths(&app)?;
  if !list(&dir).iter().any(|c| c.name == name) {
    return Err("this copy no longer exists".into());
  }
  let staged = dir.join("restore.tmp");
  let prepared = async {
    std::fs::copy(dir.join(&name), &staged).map_err(|e| e.to_string())?;
    check(&staged, crate::last_migration()).await?;
    copy_current(&db, &dir, &app.package_info().version.to_string(), millis(SystemTime::now())).await
  }
  .await;
  if prepared.is_err() {
    let _ = std::fs::remove_file(&staged);
    return prepared;
  }
  // verrou gardé jusqu'au bout : personne n'utilise la base pendant l'échange
  let mut pools = instances.0.write().await;
  if let Some(DbPool::Sqlite(pool)) = pools.get(DB_URL) {
    pool.close().await;
  }
  let swapped = swap(&staged, &db);
  if swapped.is_err() {
    let _ = std::fs::remove_file(&staged);
    let pool = sqlx::Pool::connect_with(options(&db)).await.map_err(|e| e.to_string())?;
    pools.insert(DB_URL.to_string(), DbPool::Sqlite(pool));
  }
  swapped
}

#[cfg(test)]
mod tests {
  use super::*;
  use tauri::async_runtime::block_on;

  const HOUR: u64 = 3600 * 1000;

  /// Dossier temporaire avec une base d'une ligne et une table de migrations.
  fn setup(name: &str) -> (PathBuf, PathBuf, PathBuf) {
    let root = std::env::temp_dir().join(format!("fm27-copies-{name}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&root);
    std::fs::create_dir_all(&root).unwrap();
    let db = root.join(DB_FILE);
    write(&db, "CREATE TABLE p (name TEXT); INSERT INTO p VALUES ('first'); CREATE TABLE _sqlx_migrations (version INTEGER); INSERT INTO _sqlx_migrations VALUES (14)");
    (root.clone(), db, root.join("db-backups"))
  }

  fn write(db: &Path, sql: &str) {
    block_on(async {
      let mut conn = options(db).create_if_missing(true).connect().await.unwrap();
      sqlx::raw_sql(sql).execute(&mut conn).await.unwrap();
      conn.close().await.unwrap();
    });
  }

  fn name_in(db: &Path) -> String {
    block_on(async {
      let mut conn = options(db).connect().await.unwrap();
      let name = sqlx::query("SELECT name FROM p").fetch_one(&mut conn).await.unwrap().get(0);
      conn.close().await.unwrap();
      name
    })
  }

  fn reasons(dir: &Path) -> Vec<String> {
    list(dir).into_iter().map(|c| c.reason).collect()
  }

  #[test]
  fn copies_once_per_period_and_per_version() {
    let (root, db, dir) = setup("period");
    // la base vient d'être écrite : les dates simulées partent de maintenant
    let now = millis(SystemTime::now()) + HOUR;
    let start = |version: &str, at: u64| block_on(at_startup(&db, &dir, version, at)).unwrap();
    start("1.0.0", now);
    assert_eq!(reasons(&dir), ["update"]);
    // rien n'a changé depuis : pas de nouvelle copie, même longtemps après ou avec une nouvelle version
    start("1.0.0", now + 48 * HOUR);
    start("1.1.0", now + 48 * HOUR);
    assert_eq!(list(&dir).len(), 1);
    let _ = std::fs::remove_dir_all(&root);
  }

  #[test]
  fn waits_between_startup_copies() {
    let (root, db, dir) = setup("delay");
    let modified = millis(std::fs::metadata(&db).unwrap().modified().unwrap());
    let start = |version: &str, at: u64| block_on(at_startup(&db, &dir, version, at)).unwrap();
    // copie plus ancienne que la dernière écriture de la base
    let first = modified - HOUR;
    start("1.0.0", first);
    start("1.0.0", first + 2 * HOUR);
    assert_eq!(reasons(&dir), ["update"]);
    start("1.1.0", first + HOUR / 2);
    assert_eq!(reasons(&dir), ["update", "update"]);
    let _ = std::fs::remove_dir_all(&dir);
    start("1.0.0", first);
    start("1.0.0", first + 13 * HOUR);
    assert_eq!(reasons(&dir), ["start", "update"]);
    let _ = std::fs::remove_dir_all(&root);
  }

  #[test]
  fn keeps_recent_copies_only() {
    let (root, db, dir) = setup("prune");
    for i in 0..8 {
      block_on(create(&db, &dir, "1.0.0", "start", i)).unwrap();
    }
    for i in 10..14 {
      block_on(create(&db, &dir, "1.0.0", "restore", i)).unwrap();
    }
    let at: Vec<u64> = list(&dir).iter().map(|c| c.at).collect();
    assert_eq!(at, [13, 12, 7, 6, 5, 4, 3]);
    let _ = std::fs::remove_dir_all(&root);
  }

  #[test]
  fn damaged_database_keeps_previous_copies() {
    let (root, db, dir) = setup("damaged");
    block_on(create(&db, &dir, "1.0.0", "start", 1)).unwrap();
    std::fs::write(&db, b"not a database, not a database, not a database").unwrap();
    assert!(block_on(create(&db, &dir, "1.0.0", "start", 2)).is_err());
    assert_eq!(list(&dir).len(), 1);
    assert_eq!(std::fs::read_dir(&dir).unwrap().count(), 1);
    assert!(block_on(check(&db, 14)).is_err());
    // restaurer reste possible : la base abîmée est gardée à part
    block_on(copy_current(&db, &dir, "1.0.0", 3)).unwrap();
    assert!(dir.join("damaged-3.db").exists());
    assert_eq!(list(&dir).len(), 1);
    let _ = std::fs::remove_dir_all(&root);
  }

  /// Base en mode WAL, comme celle de l'appli, avec des écritures encore dans le fichier `-wal` et une connexion ouverte.
  #[test]
  fn copies_pending_wal_writes() {
    let (root, db, dir) = setup("wal");
    block_on(async {
      let mut open = options(&db).connect().await.unwrap();
      sqlx::raw_sql("PRAGMA journal_mode = WAL; UPDATE p SET name = 'in wal'").execute(&mut open).await.unwrap();
      assert!(std::fs::metadata(beside(&db, "-wal")).unwrap().len() > 0);
      create(&db, &dir, "1.0.0", "start", 1).await.unwrap();
      open.close().await.unwrap();
    });
    assert_eq!(name_in(&dir.join(&list(&dir)[0].name)), "in wal");
    // seule écriture récente dans le fichier -wal
    std::fs::write(beside(&db, "-wal"), b"x").unwrap();
    assert_eq!(last_write(&db), Some(millis(std::fs::metadata(beside(&db, "-wal")).unwrap().modified().unwrap())));
    let _ = std::fs::remove_dir_all(&root);
  }

  #[test]
  fn restores_a_copy() {
    let (root, db, dir) = setup("restore");
    block_on(create(&db, &dir, "1.0.0", "start", 1)).unwrap();
    write(&db, "UPDATE p SET name = 'second'");
    let copy = dir.join(&list(&dir)[0].name);
    assert!(block_on(check(&copy, 13)).is_err(), "schéma plus récent que l'appli");
    block_on(check(&copy, 14)).unwrap();
    let staged = dir.join("restore.tmp");
    std::fs::copy(&copy, &staged).unwrap();
    swap(&staged, &db).unwrap();
    assert_eq!(name_in(&db), "first");
    assert!(!staged.exists());
    let _ = std::fs::remove_dir_all(&root);
  }
}
