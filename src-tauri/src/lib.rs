mod db;
mod db_copies;
mod fm_save;
mod fm_screen;
mod fm_tactic;
mod scout_archive;
mod scout_moneyball;
mod scout_rating;
mod scout_search;
mod scout_stats;

use tauri_plugin_sql::{Migration, MigrationKind};

/// SQL d'une migration en fins de ligne LF. L'empreinte enregistrée dans la base dépend des octets exacts :
/// une copie de travail en CRLF donnerait une empreinte différente de celle des builds GitHub Actions.
fn lf(sql: &'static str) -> &'static str {
  if sql.contains('\r') {
    Box::leak(sql.replace("\r\n", "\n").into_boxed_str())
  } else {
    sql
  }
}

/// Dernière version du schéma connue de cette appli.
fn last_migration() -> i64 {
  migrations().iter().map(|m| m.version).max().unwrap_or(0)
}

fn migrations() -> Vec<Migration> {
  let list = vec![
    Migration {
      version: 1,
      description: "schema initial",
      sql: include_str!("../migrations/001_init.sql"),
      kind: MigrationKind::Up,
    },
    Migration {
      version: 2,
      description: "joueurs ecartes par tactique",
      sql: include_str!("../migrations/002_tactic_excluded.sql"),
      kind: MigrationKind::Up,
    },
    Migration {
      version: 3,
      description: "photo des joueurs",
      sql: include_str!("../migrations/003_player_photo.sql"),
      kind: MigrationKind::Up,
    },
    Migration {
      version: 4,
      description: "cache des photos",
      sql: include_str!("../migrations/004_photo_cache.sql"),
      kind: MigrationKind::Up,
    },
    Migration {
      version: 5,
      description: "club et pret des joueurs",
      sql: include_str!("../migrations/005_player_club_loan.sql"),
      kind: MigrationKind::Up,
    },
    Migration {
      version: 6,
      description: "clubs geres et logos",
      sql: include_str!("../migrations/006_clubs.sql"),
      kind: MigrationKind::Up,
    },
    Migration {
      version: 7,
      description: "grille avec demi-espaces",
      sql: include_str!("../migrations/007_tactic_grid.sql"),
      kind: MigrationKind::Up,
    },
    Migration {
      version: 8,
      description: "note moyenne des joueurs",
      sql: include_str!("../migrations/008_player_avg_rating.sql"),
      kind: MigrationKind::Up,
    },
    Migration {
      version: 9,
      description: "capacite actuelle et potentielle",
      sql: include_str!("../migrations/009_player_ability.sql"),
      kind: MigrationKind::Up,
    },
    Migration {
      version: 10,
      description: "historique des joueurs et shortlist",
      sql: include_str!("../migrations/010_history_shortlist.sql"),
      kind: MigrationKind::Up,
    },
    Migration {
      version: 11,
      description: "nouvelle recherche des logos introuvables",
      sql: include_str!("../migrations/011_club_logo_retry.sql"),
      kind: MigrationKind::Up,
    },
    Migration {
      version: 12,
      description: "consignes tactiques structurees",
      sql: include_str!("../migrations/012_tactic_instructions.sql"),
      kind: MigrationKind::Up,
    },
    Migration {
      version: 13,
      description: "sauvegardes reliees aux clubs",
      sql: include_str!("../migrations/013_saves.sql"),
      kind: MigrationKind::Up,
    },
    Migration {
      version: 14,
      description: "proprietaire du contrat des prets entrants",
      sql: include_str!("../migrations/014_player_contract_owner.sql"),
      kind: MigrationKind::Up,
    },
  ];
  list.into_iter().map(|m| Migration { sql: lf(m.sql), ..m }).collect()
}

/// Seuls ces hôtes peuvent être interrogés (recherche Transfermarkt et photos).
const ALLOWED_PREFIXES: [&str; 2] = [
  "https://www.transfermarkt.com/",
  "https://img.a.transfermarkt.technology/",
];

/// Télécharge une page ou une image Transfermarkt (le webview ne peut pas, à cause du CORS).
#[tauri::command]
async fn transfermarkt_get(url: String) -> Result<tauri::ipc::Response, String> {
  if !ALLOWED_PREFIXES.iter().any(|p| url.starts_with(p)) {
    return Err(format!("URL non autorisée : {url}"));
  }
  let client = reqwest::Client::builder()
    .user_agent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36")
    .timeout(std::time::Duration::from_secs(15))
    .build()
    .map_err(|e| e.to_string())?;
  let res = client
    .get(&url)
    .header("Accept-Language", "en-US,en;q=0.9")
    .send()
    .await
    .map_err(|e| e.to_string())?;
  if !res.status().is_success() {
    return Err(format!("HTTP {}", res.status()));
  }
  let bytes = res.bytes().await.map_err(|e| e.to_string())?;
  Ok(tauri::ipc::Response::new(bytes.to_vec()))
}

/// Raccourci global qui capture la fenêtre de FM27 (actif seulement pendant l'import).
const CAPTURE_SHORTCUT: &str = "ctrl+shift+f";

/// OCR d'une image PNG (donnée en base64) : mots et rectangles en pixels.
#[tauri::command]
async fn fm_ocr(png_base64: String) -> Result<Vec<fm_screen::OcrWord>, String> {
  use base64::Engine;
  let png = base64::engine::general_purpose::STANDARD.decode(png_base64).map_err(|e| e.to_string())?;
  tauri::async_runtime::spawn_blocking(move || fm_screen::ocr_png(&png)).await.map_err(|e| e.to_string())?
}

/// Capture la fenêtre de FM27 tout de suite (sans raccourci) et lit les textes.
#[tauri::command]
async fn fm_capture_now() -> Result<fm_screen::Capture, String> {
  tauri::async_runtime::spawn_blocking(fm_screen::capture_fm).await.map_err(|e| e.to_string())?
}

/// Active ou désactive le raccourci global de capture.
#[tauri::command]
fn fm_hotkey(app: tauri::AppHandle, enabled: bool) -> Result<(), String> {
  use tauri_plugin_global_shortcut::GlobalShortcutExt;
  let shortcuts = app.global_shortcut();
  if enabled {
    if !shortcuts.is_registered(CAPTURE_SHORTCUT) {
      shortcuts.register(CAPTURE_SHORTCUT).map_err(|e| e.to_string())?;
    }
  } else if shortcuts.is_registered(CAPTURE_SHORTCUT) {
    shortcuts.unregister(CAPTURE_SHORTCUT).map_err(|e| e.to_string())?;
  }
  Ok(())
}

/// Lit une sauvegarde FM27 : manager, club géré, date du jeu et clubs (gardée en mémoire pour la suite).
#[tauri::command]
async fn fm_save_scan(path: String) -> Result<fm_save::SaveSummary, String> {
  tauri::async_runtime::spawn_blocking(move || fm_save::load(&path).map(|s| s.summary()))
    .await
    .map_err(|e| e.to_string())?
}

/// Joueurs d'un club de la sauvegarde : équipe première et joueurs prêtés.
#[tauri::command]
async fn fm_save_players(path: String, club_id: u32) -> Result<Vec<fm_save::SavePlayer>, String> {
  tauri::async_runtime::spawn_blocking(move || fm_save::load(&path)?.club_players(club_id))
    .await
    .map_err(|e| e.to_string())?
}

/// Joueurs des équipes de jeunes et affiliées (U19, B, C…) d'un club de la sauvegarde.
#[tauri::command]
async fn fm_save_youth(path: String, club_id: u32) -> Result<Vec<fm_save::YouthPlayer>, String> {
  tauri::async_runtime::spawn_blocking(move || fm_save::load(&path)?.club_youth(club_id))
    .await
    .map_err(|e| e.to_string())?
}

/// Taille et date de modification (ms) d'un fichier, pour voir qu'une sauvegarde a été réécrite ; None s'il n'existe pas.
#[derive(serde::Serialize)]
struct FileStamp {
  size: u64,
  modified: u64,
}

/// Empreinte d'un fichier (taille + date de modification en ms) pour détecter qu'une sauvegarde FM a été réécrite.
/// Utilisé par le watcher de sauvegarde (`useSaveWatch`) qui polling périodiquement ; `None` si le fichier n'existe pas.
#[tauri::command]
fn fm_save_stamp(path: String) -> Option<FileStamp> {
  let meta = std::fs::metadata(&path).ok()?;
  let modified = meta.modified().ok()?.duration_since(std::time::UNIX_EPOCH).ok()?.as_millis() as u64;
  Some(FileStamp { size: meta.len(), modified })
}

// ---------------------------------------------------------------------------
// File watcher natif (notify) : événement immédiat quand FM réécrit la save,
// au lieu de pollen toutes les 3 secondes.
// ---------------------------------------------------------------------------

/// Watcher actif (un seul fichier surveillé à la fois : la save du club actif).
static SAVE_WATCHER: std::sync::Mutex<Option<notify::RecommendedWatcher>> = std::sync::Mutex::new(None);

/// Chemin actuellement surveillé (pour éviter les doublons).
static WATCHED_PATH: std::sync::Mutex<Option<String>> = std::sync::Mutex::new(None);

/// Surveille un fichier de sauvegarde : émet l'événement `fm-save-changed` à chaque modification.
/// Remplace le précédent watcher s'il y en a un. Le frontend garde le polling en repli.
#[tauri::command]
fn fm_watch_save(app: tauri::AppHandle, path: String) -> Result<(), String> {
  use notify::{RecursiveMode, Watcher};
  use tauri::Emitter;

  // Évite de recréer le watcher si le chemin n'a pas changé
  {
    let watched = WATCHED_PATH.lock().map_err(|e| e.to_string())?;
    if watched.as_deref() == Some(path.as_str()) {
      return Ok(());
    }
  }

  // Arrête l'ancien watcher
  {
    let mut w = SAVE_WATCHER.lock().map_err(|e| e.to_string())?;
    *w = None;
  }

  let app_clone = app.clone();
  let path_clone = path.clone();
  let mut watcher = notify::recommended_watcher(move |res: Result<notify::Event, notify::Error>| {
    if let Ok(event) = res {
      // N'émet que sur les modifications de contenu (pas les simples accès)
      if matches!(event.kind, notify::EventKind::Modify(_) | notify::EventKind::Create(_)) {
        let _ = app_clone.emit("fm-save-changed", &path_clone);
      }
    }
  }).map_err(|e| e.to_string())?;

  watcher.watch(std::path::Path::new(&path), RecursiveMode::NonRecursive)
    .map_err(|e| e.to_string())?;

  {
    let mut w = SAVE_WATCHER.lock().map_err(|e| e.to_string())?;
    *w = Some(watcher);
  }
  {
    let mut wp = WATCHED_PATH.lock().map_err(|e| e.to_string())?;
    *wp = Some(path);
  }
  Ok(())
}

/// Arrête la surveillance du fichier de sauvegarde.
#[tauri::command]
fn fm_unwatch_save() -> Result<(), String> {
  {
    let mut w = SAVE_WATCHER.lock().map_err(|e| e.to_string())?;
    *w = None;
  }
  {
    let mut wp = WATCHED_PATH.lock().map_err(|e| e.to_string())?;
    *wp = None;
  }
  Ok(())
}

/// Dernier fichier de base de scouting chargé ou écrit (repli de `rating_matrix` si le cache est vidé).
static ACTIVE_SCOUT_FILE: std::sync::Mutex<Option<std::path::PathBuf>> = std::sync::Mutex::new(None);

fn remember_scout_file(path: &std::path::Path) {
  *ACTIVE_SCOUT_FILE.lock().unwrap_or_else(|e| e.into_inner()) = Some(path.to_path_buf());
}

/// Fichier de la base de scouting : un par sauvegarde (`scouting/save-<id>.bin`), sinon le fichier historique `scouting.bin`.
fn scouting_file(app: &tauri::AppHandle, save_id: Option<u32>) -> Result<std::path::PathBuf, String> {
  use tauri::Manager;
  let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
  if let Some(id) = save_id {
    let sub = dir.join("scouting");
    std::fs::create_dir_all(&sub).map_err(|e| e.to_string())?;
    Ok(sub.join(format!("save-{id}.bin")))
  } else {
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir.join("scouting.bin"))
  }
}

/// Dossier des archives de la base de scouting : partagé par sauvegarde (`save-<id>`), sinon par club (`<clubId>`).
fn archive_dir(app: &tauri::AppHandle, save_id: Option<u32>, club_id: Option<u32>) -> Result<Option<std::path::PathBuf>, String> {
  use tauri::Manager;
  let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
  let sub = match (save_id, club_id) {
    (Some(id), _) => format!("save-{id}"),
    (None, Some(id)) => id.to_string(),
    (None, None) => return Ok(None),
  };
  Ok(Some(dir.join("scouting-history").join(sub)))
}

/// Chemin de sauvegarde enregistré dans l'en-tête d'une base `FMS2`..`FMS9`.
fn scouting_header_path(bytes: &[u8]) -> Option<String> {
  let magic = bytes.get(..4)?;
  if !magic.starts_with(b"FMS") {
    return None;
  }
  let len = u16::from_le_bytes(bytes.get(12..14)?.try_into().ok()?) as usize;
  let raw = bytes.get(14..14 + len)?;
  Some(String::from_utf8_lossy(raw).into_owned())
}

fn normalize_path(path: &str) -> String {
  path.trim().replace('\\', "/").to_lowercase()
}

fn now_millis() -> u64 {
  std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_millis() as u64)
}

/// Écrit par fichier temporaire puis renommage : une écriture interrompue laisse l'ancien fichier intact.
fn write_atomic(file: &std::path::Path, data: &[u8]) -> Result<(), String> {
  static COUNTER: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(0);
  let n = COUNTER.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
  let tmp = file.with_extension(format!("{n}.tmp"));
  let result = std::fs::write(&tmp, data).and_then(|()| std::fs::rename(&tmp, file));
  if result.is_err() {
    let _ = std::fs::remove_file(&tmp);
  }
  result.map_err(|e| e.to_string())
}

/// Archive la base en arrière-plan (plusieurs secondes) puis signale la fin par `fm-archive-done`
/// (avec le message d'erreur, ou null), et raccourcit les chaînes d'archives s'il le faut.
fn archive_in_background(app: tauri::AppHandle, dir: std::path::PathBuf, snapshot: Vec<u8>, generation: u64) {
  use tauri::Emitter;
  std::thread::spawn(move || {
    let error = scout_archive::write(&dir, &snapshot, generation).err();
    if let Some(e) = &error {
      log::error!("archive de scouting : {e}");
    }
    let _ = app.emit("fm-archive-done", error);
    drop(snapshot);
    scout_archive::compact_in_background(vec![dir]);
  });
}

/// Relit la sauvegarde et enregistre tous ses joueurs comme base de scouting (par sauvegarde si `save_id` est donné) ;
/// ils sont ensuite archivés en arrière-plan pour l'historique. Renvoie leur nombre.
#[tauri::command]
async fn fm_scout_refresh(app: tauri::AppHandle, path: String, save_id: Option<u32>, club_id: Option<u32>) -> Result<u32, String> {
  let file = scouting_file(&app, save_id)?;
  // génération relevée avant la lecture : des archives vidées entre-temps ne sont pas recréées
  let archive = archive_dir(&app, save_id, club_id)?.map(|dir| (scout_archive::generation(&dir), dir));
  tauri::async_runtime::spawn_blocking(move || {
    let save = fm_save::load(&path)?;
    let snapshot = save.scouting_snapshot(&path, now_millis());
    write_atomic(&file, &snapshot)?;
    remember_scout_file(&file);
    if let Some((generation, dir)) = archive {
      archive_in_background(app, dir, snapshot, generation);
    }
    Ok(save.summary().total_players)
  })
  .await
  .map_err(|e| e.to_string())?
}

/// Archive tous les joueurs d'une sauvegarde (ancienne) pour l'historique, sans toucher à la base de scouting.
#[tauri::command]
async fn fm_scout_archive(app: tauri::AppHandle, path: String, save_id: Option<u32>, club_id: Option<u32>) -> Result<u32, String> {
  let Some(dir) = archive_dir(&app, save_id, club_id)? else {
    return Err("sauvegarde ou club manquant".to_string());
  };
  let generation = scout_archive::generation(&dir);
  tauri::async_runtime::spawn_blocking(move || {
    let save = fm_save::load(&path)?;
    scout_archive::write(&dir, &save.scouting_snapshot(&path, now_millis()), generation)?;
    scout_archive::compact_in_background(vec![dir]);
    Ok(save.summary().total_players)
  })
  .await
  .map_err(|e| e.to_string())?
}

/// Fiches archivées des joueurs cherchés (toutes les dates).
#[tauri::command]
async fn fm_scout_history(
  app: tauri::AppHandle,
  save_id: Option<u32>,
  club_id: Option<u32>,
  players: Vec<scout_archive::Query>,
) -> Result<Vec<scout_archive::ArchivedPlayer>, String> {
  let Some(dir) = archive_dir(&app, save_id, club_id)? else {
    return Ok(Vec::new());
  };
  tauri::async_runtime::spawn_blocking(move || scout_archive::find(&dir, &players)).await.map_err(|e| e.to_string())
}

/// Nombre et taille des archives de la sauvegarde ou du club.
#[tauri::command]
fn fm_scout_archive_info(app: tauri::AppHandle, save_id: Option<u32>, club_id: Option<u32>) -> Result<scout_archive::ArchiveInfo, String> {
  let Some(dir) = archive_dir(&app, save_id, club_id)? else {
    return Ok(scout_archive::ArchiveInfo { count: 0, bytes: 0 });
  };
  Ok(scout_archive::info(&dir))
}

/// Supprime les archives de la sauvegarde ou du club.
#[tauri::command]
async fn fm_scout_archive_clear(app: tauri::AppHandle, save_id: Option<u32>, club_id: Option<u32>) -> Result<(), String> {
  let Some(dir) = archive_dir(&app, save_id, club_id)? else { return Ok(()) };
  // hors du fil de l'interface : une écriture d'archive en cours fait attendre
  tauri::async_runtime::spawn_blocking(move || scout_archive::clear(&dir)).await.map_err(|e| e.to_string())?
}

/// Migre la base `scouting.bin` historique (si son chemin correspond) et les archives par club vers une sauvegarde.
#[tauri::command]
async fn fm_scout_migrate(app: tauri::AppHandle, save_id: u32, save_path: String, club_ids: Vec<u32>) -> Result<(), String> {
  tauri::async_runtime::spawn_blocking(move || migrate_scouting(&app, save_id, &save_path, club_ids))
    .await
    .map_err(|e| e.to_string())?
}

fn migrate_scouting(app: &tauri::AppHandle, save_id: u32, save_path: &str, club_ids: Vec<u32>) -> Result<(), String> {
  let _lock = scout_archive::lock();
  let target_db = scouting_file(app, Some(save_id))?;
  let legacy_db = scouting_file(app, None)?;
  if !target_db.exists() && legacy_db.exists() {
    if let Ok(bytes) = std::fs::read(&legacy_db) {
      if scouting_header_path(&bytes).is_some_and(|p| normalize_path(&p) == normalize_path(save_path)) {
        let _ = std::fs::copy(&legacy_db, &target_db);
      }
    }
  }
  if let Some(target_arch) = archive_dir(app, Some(save_id), None)? {
    if !target_arch.exists() {
      // S'il existe des archives historiques pour l'un des clubs migrés, on déplace le dossier le plus rempli.
      let mut best: Option<(u32, std::path::PathBuf)> = None;
      for cid in club_ids {
        if let Ok(Some(old_dir)) = archive_dir(app, None, Some(cid)) {
          let info = scout_archive::info(&old_dir);
          if info.count > 0 && best.as_ref().is_none_or(|(c, _)| info.count > *c) {
            best = Some((info.count, old_dir));
          }
        }
      }
      if let Some((_, old_dir)) = best {
        if let Some(parent) = target_arch.parent() {
          let _ = std::fs::create_dir_all(parent);
        }
        scout_archive::invalidate(&old_dir);
        let _ = std::fs::rename(&old_dir, &target_arch);
      }
    }
  }
  Ok(())
}

/// Supprime la base de scouting et les archives associées à une sauvegarde supprimée.
#[tauri::command]
async fn fm_save_delete_data(app: tauri::AppHandle, save_id: u32) -> Result<(), String> {
  let db = scouting_file(&app, Some(save_id))?;
  let dir = archive_dir(&app, Some(save_id), None)?;
  tauri::async_runtime::spawn_blocking(move || {
    if db.exists() {
      let _ = std::fs::remove_file(&db);
    }
    if let Some(dir) = dir {
      let _ = scout_archive::clear(&dir);
    }
  })
  .await
  .map_err(|e| e.to_string())
}

/// Base de scouting enregistrée pour la sauvegarde (vide si jamais créée).
#[tauri::command]
async fn fm_scout_data(app: tauri::AppHandle, save_id: Option<u32>) -> Result<tauri::ipc::Response, String> {
  let file = scouting_file(&app, save_id)?;
  let bytes = tauri::async_runtime::spawn_blocking(move || {
    remember_scout_file(&file);
    let bytes = std::fs::read(file).unwrap_or_default();
    // gardée prête pour les notes calculées en Rust
    scout_rating::remember(&bytes);
    bytes
  })
  .await
  .map_err(|e| e.to_string())?;
  Ok(tauri::ipc::Response::new(bytes))
}

/// Base de scouting du front (en mémoire, sinon relue) ; erreur si le fichier ne correspond plus.
fn rating_matrix(app: &tauri::AppHandle, req: &scout_rating::Request) -> Result<std::sync::Arc<scout_rating::Matrix>, String> {
  let file = ACTIVE_SCOUT_FILE
    .lock()
    .unwrap_or_else(|e| e.into_inner())
    .clone()
    .unwrap_or(scouting_file(app, None)?);
  scout_rating::current(req.refreshed_at(), req.count(), || std::fs::read(file).ok()).ok_or_else(|| "base de scouting différente".to_string())
}

/// Meilleure note de chaque joueur de la base sur une liste de rôles (voir `scout_rating::best`).
#[tauri::command]
async fn fm_scout_best(app: tauri::AppHandle, request: scout_rating::Request) -> Result<tauri::ipc::Response, String> {
  tauri::async_runtime::spawn_blocking(move || {
    let m = rating_matrix(&app, &request)?;
    scout_rating::best(&m, &request).map(tauri::ipc::Response::new)
  })
  .await
  .map_err(|e| e.to_string())?
}

/// Modèle Moneyball appris sur la base (voir `scout_moneyball::build_model`), gardé en mémoire pour l'évaluation.
#[tauri::command]
async fn fm_moneyball_model(app: tauri::AppHandle, request: scout_moneyball::ModelRequest) -> Result<scout_moneyball::ModelView, String> {
  tauri::async_runtime::spawn_blocking(move || {
    let m = rating_matrix(&app, request.rating())?;
    Ok(scout_moneyball::model_for(&m, &request)?.view())
  })
  .await
  .map_err(|e| e.to_string())?
}

/// Évalue la base pour le Moneyball et garde les lignes sous la clé `key` (voir `scout_moneyball::evaluate_cached`) ;
/// renvoie leur nombre.
#[tauri::command]
async fn fm_moneyball_eval(app: tauri::AppHandle, request: scout_moneyball::EvalRequest, key: String) -> Result<u32, String> {
  tauri::async_runtime::spawn_blocking(move || {
    let m = rating_matrix(&app, request.rating())?;
    scout_moneyball::evaluate_cached(&m, &request, &key)
  })
  .await
  .map_err(|e| e.to_string())?
}

/// Lignes Moneyball affichées, classées (voir `scout_moneyball::rank`).
#[tauri::command]
async fn fm_moneyball_rank(request: scout_moneyball::RankRequest) -> Result<tauri::ipc::Response, String> {
  tauri::async_runtime::spawn_blocking(move || {
    let m = scout_rating::cached().ok_or("base de scouting absente")?;
    scout_moneyball::rank(&m, &request).map(tauri::ipc::Response::new)
  })
  .await
  .map_err(|e| e.to_string())?
}

/// Recherche dans la base de scouting (voir `scout_search::search`).
#[tauri::command]
async fn fm_scout_search(app: tauri::AppHandle, request: scout_search::SearchRequest) -> Result<tauri::ipc::Response, String> {
  tauri::async_runtime::spawn_blocking(move || {
    let m = rating_matrix(&app, request.rating())?;
    scout_search::search(&m, &request).map(tauri::ipc::Response::new)
  })
  .await
  .map_err(|e| e.to_string())?
}

/// Note de chaque joueur de la base sur des couples rôle / postes (voir `scout_rating::parts`).
#[tauri::command]
async fn fm_scout_rate(app: tauri::AppHandle, request: scout_rating::Request, parts: Vec<scout_rating::Part>) -> Result<tauri::ipc::Response, String> {
  tauri::async_runtime::spawn_blocking(move || {
    let m = rating_matrix(&app, &request)?;
    scout_rating::parts(&m, &request, &parts).map(tauri::ipc::Response::new)
  })
  .await
  .map_err(|e| e.to_string())?
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
  use tauri::Emitter;
  tauri::Builder::default()
    .invoke_handler(tauri::generate_handler![
      transfermarkt_get,
      fm_ocr,
      fm_capture_now,
      fm_hotkey,
      fm_save_scan,
      fm_save_players,
      fm_save_youth,
      fm_save_stamp,
      fm_scout_refresh,
      fm_scout_data,
      fm_scout_best,
      fm_scout_rate,
      fm_moneyball_model,
      fm_moneyball_eval,
      fm_moneyball_rank,
      fm_scout_search,
      fm_scout_archive,
      fm_scout_history,
      fm_scout_archive_info,
      fm_scout_archive_clear,
      fm_scout_migrate,
      fm_save_delete_data,
      fm_watch_save,
      fm_unwatch_save,
      fm_tactic::fm_tactic_export,
      db::db_transaction,
      db_copies::db_copies,
      db_copies::db_copy_before_import,
      db_copies::db_copy_restore
    ])
    .plugin(
      tauri_plugin_global_shortcut::Builder::new()
        .with_handler(|app, _shortcut, event| {
          if event.state() != tauri_plugin_global_shortcut::ShortcutState::Pressed {
            return;
          }
          let app = app.clone();
          // La capture et l'OCR prennent un moment : hors du fil de l'interface.
          std::thread::spawn(move || match fm_screen::capture_fm() {
            Ok(capture) => {
              let _ = app.emit("fm-capture", capture);
            }
            Err(e) => {
              let _ = app.emit("fm-capture-error", e);
            }
          });
        })
        .build(),
    )
    // Mises à jour depuis les releases GitHub (signées), puis redémarrage de l'appli.
    .plugin(tauri_plugin_updater::Builder::new().build())
    .plugin(tauri_plugin_process::init())
    // Copie de la base, avant que tauri-plugin-sql ne l'ouvre et ne la migre.
    .plugin(db_copies::init())
    .plugin(
      tauri_plugin_sql::Builder::default()
        .add_migrations("sqlite:fm27.db", migrations())
        .build(),
    )
    .plugin(tauri_plugin_dialog::init())
    .plugin(tauri_plugin_fs::init())
    .setup(|app| {
      use tauri::Manager;
      // Ménage et compaction des archives en arrière-plan : ne bloque ni ne fait échouer le démarrage.
      if let Ok(dir) = app.path().app_data_dir() {
        std::thread::spawn(move || {
          // reste de l'ancien cache disque des frames décompressées (~2 Go)
          let _ = std::fs::remove_dir_all(dir.join("frame-cache"));
          // laisse d'abord l'appli démarrer
          std::thread::sleep(std::time::Duration::from_secs(20));
          let folders = std::fs::read_dir(dir.join("scouting-history"))
            .map(|it| it.flatten().map(|e| e.path()).filter(|p| p.is_dir()).collect())
            .unwrap_or_default();
          scout_archive::compact_in_background(folders);
        });
      }
      if cfg!(debug_assertions) {
        app.handle().plugin(
          tauri_plugin_log::Builder::default()
            .level(log::LevelFilter::Info)
            .build(),
        )?;
      }
      Ok(())
    })
    .run(tauri::generate_context!())
    .expect("error while building tauri application");
}
