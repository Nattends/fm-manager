//! Écrit une tactique dans une archive `.fmf` que FM27 sait charger (Tactics › Load). Le contenu tactique (`.tac`) est
//! préparé par `src/domain/fmTactic.ts` ; ici : en-tête, nom, archive et fichier. Format : docs/tactic-format.md.

use aes::cipher::{KeyIvInit, StreamCipher};
use std::io::Write;
use std::path::{Path, PathBuf};

/// En-tête du `.tac` : format 0x44, écrit par FM 27.2, tactique au nom choisi par l'utilisateur.
const TAC_HEADER: &[u8; 16] = b"\x03\x01cat.\x22\0\x22\x44\0\x1b\x02\0\x01\x02";
/// Auteur affiché par le jeu.
const AUTHOR: &str = "FM27 Manager";
/// Fin de la fiche d'une archive : deux identifiants de compte (4 et 10 octets) que le jeu écrit après l'auteur. Ceux-ci
/// sont inventés : tous les fichiers du jeu en ont.
const AUTHOR_IDS: &[u8; 22] = b"\x02\0\x01\0\x02\x4d\x46\x37\x11\x01\0\x10\x01\x0b\x46\x4d\x32\x37\x4d\x47\x52\x01";
/// Date vide (01/01/0001 en secondes Unix), comme dans les fichiers du jeu.
const NO_DATE: i64 = -62_135_596_800;
/// Début des données dans l'archive (signature, position du catalogue, 17, puis 3).
const DATA_START: usize = 26;
/// Dossier des tactiques de FM27 dans Documents.
const FM_FOLDER: [&str; 2] = ["Sports Interactive", "Football Manager 27"];
const MAX_NAME: usize = 100;

fn put_str(out: &mut Vec<u8>, s: &str) {
  out.extend((s.len() as u32).to_le_bytes());
  out.extend(s.as_bytes());
}

fn compress(data: &[u8]) -> Result<Vec<u8>, String> {
  let run = || -> std::io::Result<Vec<u8>> {
    let mut enc = zstd::Encoder::new(Vec::new(), 3)?;
    enc.include_checksum(true)?;
    enc.write_all(data)?;
    enc.finish()
  };
  run().map_err(|e| e.to_string())
}

type Cipher = ctr::Ctr128BE<aes::Aes128>;

/// Ajoute un fichier aux données (clé et vecteur tirés au hasard, écrits en clair devant lui comme le fait le jeu)
/// et renvoie sa ligne de catalogue.
fn add_file(data: &mut Vec<u8>, name: &str, ext: &str, plain: &[u8]) -> Result<Vec<u8>, String> {
  let mut key = [0u8; 32];
  getrandom::fill(&mut key).map_err(|e| e.to_string())?;
  let mut packed = compress(plain)?;
  Cipher::new_from_slices(&key[..16], &key[16..]).map_err(|e| e.to_string())?.apply_keystream(&mut packed);
  let offset = data.len();
  data.extend(16u32.to_le_bytes());
  data.extend(16u32.to_le_bytes());
  data.extend(key);
  data.extend(packed);
  let mut entry = Vec::new();
  put_str(&mut entry, name);
  put_str(&mut entry, ext);
  for n in [offset, data.len() - offset, plain.len()] {
    entry.extend((n as u64).to_le_bytes());
  }
  entry.extend(NO_DATE.to_le_bytes());
  entry.extend(NO_DATE.to_le_bytes());
  Ok(entry)
}

/// Archive complète d'une tactique ; `body` = contenu du `.tac` après le nom.
fn archive(name: &str, body: &[u8]) -> Result<Vec<u8>, String> {
  let mut details = b"\x03\x01moa.\x04\0".to_vec();
  put_str(&mut details, "TACTICS_TYPE_HANDLER");
  put_str(&mut details, name);
  details.extend([0; 10]);
  details.extend([0xff; 16]);
  put_str(&mut details, AUTHOR);
  details.extend(AUTHOR_IDS);

  let mut tac = TAC_HEADER.to_vec();
  put_str(&mut tac, name);
  tac.extend(body);

  let mut data = Vec::new();
  let details = add_file(&mut data, "details", ".aom", &details)?;
  let image = add_file(&mut data, "image", ".img", &[1, 0, 0, 0, 0, 0, 0, 0, 0, 0])?;
  let tac = add_file(&mut data, name, ".tac", &tac)?;

  let mut catalog = Vec::new();
  put_str(&mut catalog, name);
  catalog.extend(2u32.to_le_bytes());
  catalog.extend(image);
  catalog.extend(tac);
  catalog.extend(1u32.to_le_bytes());
  put_str(&mut catalog, "_data");
  catalog.extend(1u32.to_le_bytes());
  catalog.extend(details);
  catalog.extend(0u32.to_le_bytes());

  let mut out = b"\x02\x01afe.\x08\0\0".to_vec();
  out.extend((17 + data.len() as u64).to_le_bytes());
  out.extend(17u64.to_le_bytes());
  out.push(3);
  debug_assert_eq!(out.len(), DATA_START);
  out.extend(data);
  out.extend(b"\x02\x01fmf.\x08\0\0");
  out.extend(compress(&catalog)?);
  Ok(out)
}

/// Nom utilisable comme nom de fichier Windows : le jeu affiche le nom du fichier, le même est écrit dedans.
fn safe_name(name: &str) -> String {
  let clean: String = name.chars().map(|c| if c.is_control() || r#"\/:*?"<>|"#.contains(c) { '-' } else { c }).collect();
  let mut out = String::new();
  for c in clean.trim().trim_end_matches('.').chars() {
    if out.len() + c.len_utf8() > MAX_NAME {
      break;
    }
    out.push(c);
  }
  let out = out.trim().to_string();
  if out.is_empty() { "Tactic".to_string() } else { out }
}

/// Écrit la tactique à l'endroit choisi ; le nom interne est celui du fichier.
fn write(path: &Path, body: &[u8]) -> Result<PathBuf, String> {
  let path = if path.extension().is_some_and(|e| e.eq_ignore_ascii_case("fmf")) {
    path.to_path_buf()
  } else {
    let mut name = path.file_name().ok_or("nom de fichier manquant")?.to_os_string();
    name.push(".fmf");
    path.with_file_name(name)
  };
  let name = path.file_stem().and_then(|s| s.to_str()).ok_or("nom de fichier illisible")?;
  crate::write_atomic(&path, &archive(name, body)?)?;
  Ok(path)
}

/// Demande où enregistrer la tactique (dossier des tactiques de FM27 s'il existe) puis l'écrit.
/// Renvoie le chemin, ou null si l'utilisateur annule. Le chemin vient toujours de la boîte de dialogue, jamais du front.
#[tauri::command]
pub async fn fm_tactic_export(window: tauri::Window, name: String, body: Vec<u8>) -> Result<Option<String>, String> {
  use tauri::Manager;
  use tauri_plugin_dialog::DialogExt;
  let mut dialog = window
    .dialog()
    .file()
    .set_parent(&window)
    .add_filter("Football Manager tactic", &["fmf"])
    .set_file_name(format!("{}.fmf", safe_name(&name)));
  if let Ok(docs) = window.path().document_dir() {
    // un dossier par "join" : avec des « / » dans le chemin, Windows ignore le dossier demandé
    let fm = FM_FOLDER.iter().fold(docs, |dir, name| dir.join(name));
    if fm.is_dir() {
      let tactics = fm.join("tactics");
      let _ = std::fs::create_dir_all(&tactics);
      dialog = dialog.set_directory(tactics);
    }
  }
  tauri::async_runtime::spawn_blocking(move || {
    let Some(path) = dialog.blocking_save_file() else { return Ok(None) };
    let path = path.into_path().map_err(|e| e.to_string())?;
    write(&path, &body).map(|p| Some(p.to_string_lossy().into_owned()))
  })
  .await
  .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
  use super::*;

  struct Reader<'a>(&'a [u8]);
  impl<'a> Reader<'a> {
    fn take(&mut self, n: usize) -> &'a [u8] {
      let (a, b) = self.0.split_at(n);
      self.0 = b;
      a
    }
    fn u32(&mut self) -> usize {
      u32::from_le_bytes(self.take(4).try_into().unwrap()) as usize
    }
    fn u64(&mut self) -> usize {
      u64::from_le_bytes(self.take(8).try_into().unwrap()) as usize
    }
    fn str(&mut self) -> String {
      let n = self.u32();
      String::from_utf8(self.take(n).to_vec()).unwrap()
    }
    /// Une ligne du catalogue et le contenu déchiffré de son fichier.
    fn file(&mut self, archive: &[u8]) -> (String, Vec<u8>) {
      let name = self.str() + &self.str();
      let (offset, stored, raw) = (self.u64(), self.u64(), self.u64());
      for _ in 0..2 {
        assert_eq!(self.u64() as i64, NO_DATE);
      }
      let rec = &archive[DATA_START + offset..DATA_START + offset + stored];
      assert_eq!(&rec[..8], &[16, 0, 0, 0, 16, 0, 0, 0]);
      let mut data = rec[40..].to_vec();
      Cipher::new_from_slices(&rec[8..24], &rec[24..40]).unwrap().apply_keystream(&mut data);
      let plain = zstd::decode_all(&data[..]).unwrap();
      assert_eq!(plain.len(), raw);
      (name, plain)
    }
  }

  #[test]
  fn archive_can_be_read_back() {
    let body = [7u8; 1300];
    let bytes = archive("4-2-3-1 Été", &body).unwrap();
    assert_eq!(&bytes[..9], b"\x02\x01afe.\x08\0\0");
    let catalog = 9 + u64::from_le_bytes(bytes[9..17].try_into().unwrap()) as usize;
    assert_eq!(&bytes[catalog..catalog + 9], b"\x02\x01fmf.\x08\0\0");
    let catalog = zstd::decode_all(&bytes[catalog + 9..]).unwrap();
    let mut r = Reader(&catalog);
    assert_eq!(r.str(), "4-2-3-1 Été");
    assert_eq!(r.u32(), 2);
    assert_eq!(r.file(&bytes), ("image.img".to_string(), vec![1, 0, 0, 0, 0, 0, 0, 0, 0, 0]));
    let (name, tac) = r.file(&bytes);
    assert_eq!(name, "4-2-3-1 Été.tac");
    assert!(tac.starts_with(TAC_HEADER) && tac.ends_with(&body));
    let mut t = Reader(&tac[16..]);
    assert_eq!(t.str(), "4-2-3-1 Été");
    assert_eq!(r.u32(), 1);
    assert_eq!(r.str(), "_data");
    assert_eq!(r.u32(), 1);
    let (name, details) = r.file(&bytes);
    assert_eq!(name, "details.aom");
    assert!(details.ends_with(AUTHOR_IDS));
    assert_eq!(r.u32(), 0);
    assert!(r.0.is_empty());
  }

  #[test]
  fn names_are_valid_file_names() {
    assert_eq!(safe_name("Optimal 4-2-3-1 / 4-4-2"), "Optimal 4-2-3-1 - 4-4-2");
    assert_eq!(safe_name("  a:b?. "), "a-b-");
    assert_eq!(safe_name(" . "), "Tactic");
    assert!(safe_name(&"é".repeat(200)).len() <= MAX_NAME);
  }

  #[test]
  fn file_name_is_the_tactic_name() {
    let dir = std::env::temp_dir().join(format!("fm27-tactic-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    // un nom avec un point garde sa fin
    let path = write(&dir.join("Plan 4.3"), &[0; 10]).unwrap();
    assert_eq!(path.file_name().unwrap(), "Plan 4.3.fmf");
    let bytes = std::fs::read(&path).unwrap();
    let catalog = 9 + u64::from_le_bytes(bytes[9..17].try_into().unwrap()) as usize;
    assert_eq!(Reader(&zstd::decode_all(&bytes[catalog + 9..]).unwrap()).str(), "Plan 4.3");
    std::fs::remove_dir_all(&dir).unwrap();
  }

  /// Écrit un vrai fichier à partir d'un contenu préparé : `TAC_BODY=… FMF_OUT=…`.
  #[test]
  #[ignore]
  fn write_from_env() {
    let body = std::fs::read(std::env::var("TAC_BODY").unwrap()).unwrap();
    println!("{:?}", write(Path::new(&std::env::var("FMF_OUT").unwrap()), &body).unwrap());
  }
}
