mod fm_save;
mod fm_screen;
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

#[tauri::command]
fn fm_save_stamp(path: String) -> Option<FileStamp> {
  let meta = std::fs::metadata(&path).ok()?;
  let modified = meta.modified().ok()?.duration_since(std::time::UNIX_EPOCH).ok()?.as_millis() as u64;
  Some(FileStamp { size: meta.len(), modified })
}

/// Fichier de la base de scouting, dans le dossier de données de l'appli.
fn scouting_file(app: &tauri::AppHandle) -> Result<std::path::PathBuf, String> {
  use tauri::Manager;
  let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
  std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
  Ok(dir.join("scouting.bin"))
}

/// Dossier des archives de la base de scouting d'un club de l'appli (voir `scout_archive`).
fn archive_dir(app: &tauri::AppHandle, club_id: u32) -> Result<std::path::PathBuf, String> {
  use tauri::Manager;
  let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
  Ok(dir.join("scouting-history").join(club_id.to_string()))
}

fn now_millis() -> u64 {
  std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_millis() as u64)
}

/// Relit la sauvegarde et enregistre tous ses joueurs comme base de scouting (archivée pour l'historique du club
/// `club_id` s'il est donné). Renvoie leur nombre.
#[tauri::command]
async fn fm_scout_refresh(app: tauri::AppHandle, path: String, club_id: Option<u32>) -> Result<u32, String> {
  let file = scouting_file(&app)?;
  let archive = club_id.map(|id| archive_dir(&app, id)).transpose()?;
  tauri::async_runtime::spawn_blocking(move || {
    let save = fm_save::load(&path)?;
    let snapshot = save.scouting_snapshot(&path, now_millis());
    std::fs::write(&file, &snapshot).map_err(|e| e.to_string())?;
    if let Some(dir) = archive {
      scout_archive::write(&dir, &snapshot)?;
    }
    Ok(save.summary().total_players)
  })
  .await
  .map_err(|e| e.to_string())?
}

/// Archive tous les joueurs d'une sauvegarde (ancienne) pour l'historique du club, sans toucher à la base de scouting.
#[tauri::command]
async fn fm_scout_archive(app: tauri::AppHandle, path: String, club_id: u32) -> Result<u32, String> {
  let dir = archive_dir(&app, club_id)?;
  tauri::async_runtime::spawn_blocking(move || {
    let save = fm_save::load(&path)?;
    scout_archive::write(&dir, &save.scouting_snapshot(&path, now_millis()))?;
    Ok(save.summary().total_players)
  })
  .await
  .map_err(|e| e.to_string())?
}

/// Fiches archivées des joueurs cherchés (toutes les dates).
#[tauri::command]
async fn fm_scout_history(app: tauri::AppHandle, club_id: u32, players: Vec<scout_archive::Query>) -> Result<Vec<scout_archive::ArchivedPlayer>, String> {
  let dir = archive_dir(&app, club_id)?;
  tauri::async_runtime::spawn_blocking(move || scout_archive::find(&dir, &players)).await.map_err(|e| e.to_string())
}

/// Nombre et taille des archives du club.
#[tauri::command]
fn fm_scout_archive_info(app: tauri::AppHandle, club_id: u32) -> Result<scout_archive::ArchiveInfo, String> {
  Ok(scout_archive::info(&archive_dir(&app, club_id)?))
}

/// Supprime les archives du club.
#[tauri::command]
fn fm_scout_archive_clear(app: tauri::AppHandle, club_id: u32) -> Result<(), String> {
  scout_archive::clear(&archive_dir(&app, club_id)?)
}

/// Base de scouting enregistrée (vide si elle n'a jamais été créée).
#[tauri::command]
async fn fm_scout_data(app: tauri::AppHandle) -> Result<tauri::ipc::Response, String> {
  let file = scouting_file(&app)?;
  let bytes = tauri::async_runtime::spawn_blocking(move || {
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
  let file = scouting_file(app)?;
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
      fm_scout_archive_clear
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
    .plugin(
      tauri_plugin_sql::Builder::default()
        .add_migrations("sqlite:fm27.db", migrations())
        .build(),
    )
    .plugin(tauri_plugin_dialog::init())
    .plugin(tauri_plugin_fs::init())
    .setup(|app| {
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
