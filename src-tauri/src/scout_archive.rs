//! Archives de la base de scouting : une copie compressée (zstd) de chaque base `FMS8` / `FMS9` par club de l'appli et par
//! date de jeu, pour suivre la progression de n'importe quel joueur de la partie d'une sauvegarde à l'autre.
//! Fichiers `scouting-history/<club>/<année>-<jour>.fma` dans le dossier de données de l'appli (format : `write`).

use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::Path;

/// Partie fixe d'une fiche joueur `FMS8` / `FMS9`, puis `FMSA` (voir `scouting_snapshot`), avant le nom [u8 + texte].
const RECORD_FIXED: usize = 141;
/// `FMSA` = version 10.
const RECORD_FIXED_ADVANCED: usize = 147;

fn record_fixed(d: &[u8]) -> Option<usize> {
  match d.get(..4)? {
    b"FMS8" | b"FMS9" => Some(RECORD_FIXED),
    b"FMSA" => Some(RECORD_FIXED_ADVANCED),
    _ => None,
  }
}

/// Décalages dans la fiche : naissance (jour, année u16), club et club propriétaire (u32).
const BIRTH_AT: usize = 69;
const CLUB_AT: usize = 75;
const OWNER_AT: usize = 79;
const NONE: u32 = 0xffff_ffff;
/// Niveau 15 : ~1 Mo par semaine de jeu par rapport à l'archive précédente (~2 s), 10 Mo sans référence.
const LEVEL: i32 = 15;

/// Joueur cherché : nom et date de naissance (la nationalité est vérifiée côté TypeScript).
#[derive(Deserialize)]
pub struct Query {
  pub name: String,
  pub day: u16,
  pub year: u16,
}

/// Fiche d'un joueur dans une archive.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ArchivedPlayer {
  /// Index de la requête.
  pub query: usize,
  /// Date du jeu de l'archive.
  pub day: u16,
  pub year: u16,
  pub club: String,
  pub owner: String,
  /// Format de la fiche brute (`FMS8`, `FMS9` ou `FMSA`).
  pub format: String,
  /// Fiche brute (partie fixe, longueur du nom, nom).
  pub record: Vec<u8>,
}

#[derive(Serialize)]
pub struct ArchiveInfo {
  pub count: u32,
  pub bytes: u64,
}

struct Reader<'a> {
  d: &'a [u8],
  p: usize,
}

impl<'a> Reader<'a> {
  fn take(&mut self, n: usize) -> Option<&'a [u8]> {
    let s = self.d.get(self.p..self.p + n)?;
    self.p += n;
    Some(s)
  }
  fn u16(&mut self) -> Option<u16> {
    self.take(2).map(|b| u16::from_le_bytes([b[0], b[1]]))
  }
  fn u32(&mut self) -> Option<u32> {
    self.take(4).map(|b| u32::from_le_bytes([b[0], b[1], b[2], b[3]]))
  }
  fn text16(&mut self) -> Option<&'a [u8]> {
    let n = self.u16()? as usize;
    self.take(n)
  }
}

/// Base `FMS8` à `FMSA`, seuls formats archivés.
fn is_archived_format(d: &[u8]) -> bool {
  record_fixed(d).is_some()
}

/// Position du nombre de clubs dans une base `FMS8` à `FMSA` (après l'en-tête et les championnats).
pub(crate) fn clubs_at(d: &[u8]) -> Option<usize> {
  let names = match d.get(..4)? {
    b"FMS8" => 1,
    b"FMS9" | b"FMSA" => 3,
    _ => return None,
  };
  let mut r = Reader { d, p: 12 };
  r.text16()?;
  r.take(4)?;
  for _ in 0..r.u16()? {
    r.take(2)?;
    for _ in 0..names {
      r.text16()?;
    }
  }
  Some(r.p)
}

/// Position du nombre de joueurs dans une base `FMS8` à `FMSA` (après l'en-tête, les championnats et les clubs).
pub(crate) fn players_at(d: &[u8]) -> Option<usize> {
  let mut r = Reader { d, p: clubs_at(d)? };
  for _ in 0..r.u32()? {
    r.take(4)?;
    r.text16()?;
  }
  Some(r.p)
}

/// Base rangée colonne par colonne : l'en-tête et les clubs tels quels, puis l'octet i de la partie fixe de
/// chaque joueur (taille déduite du format), puis les noms [u8 + texte]. D'une sauvegarde à l'autre, la plupart des
/// colonnes (attributs, naissance, club…) ne changent pas : la compression par rapport à l'archive précédente y gagne.
fn to_columns(d: &[u8]) -> Option<Vec<u8>> {
  let fixed_len = record_fixed(d)?;
  let head = players_at(d)?;
  let mut r = Reader { d, p: head };
  let n = r.u32()? as usize;
  let mut fixed: Vec<&[u8]> = Vec::with_capacity(n);
  let mut names = Vec::new();
  for _ in 0..n {
    fixed.push(r.take(fixed_len)?);
    let len = *r.take(1)?.first()? as usize;
    names.push(len as u8);
    names.extend_from_slice(r.take(len)?);
  }
  let mut out = Vec::with_capacity(d.len());
  out.extend_from_slice(&d[..head + 4]);
  for i in 0..fixed_len {
    out.extend(fixed.iter().map(|f| f[i]));
  }
  out.extend_from_slice(&names);
  Some(out)
}

/// Inverse de `to_columns`.
#[cfg(test)]
fn from_columns(c: &[u8]) -> Option<Vec<u8>> {
  let fixed_len = record_fixed(c)?;
  let head = players_at(c)?;
  let n = u32::from_le_bytes(c.get(head..head + 4)?.try_into().ok()?) as usize;
  let cols = head + 4;
  let mut names = cols + n * fixed_len;
  let mut out = Vec::with_capacity(c.len());
  out.extend_from_slice(&c[..cols]);
  for k in 0..n {
    for i in 0..fixed_len {
      out.push(*c.get(cols + i * n + k)?);
    }
    let len = *c.get(names)? as usize;
    out.extend_from_slice(c.get(names..names + 1 + len)?);
    names += 1 + len;
  }
  Some(out)
}

/// Date du jeu d'une base archivée (None si autre format ou date inconnue).
fn header_date(d: &[u8]) -> Option<(u16, u16)> {
  if !is_archived_format(d) {
    return None;
  }
  let mut r = Reader { d, p: 12 };
  r.text16()?;
  let (day, year) = (r.u16()?, r.u16()?);
  (year > 0).then_some((day, year))
}

/// Fichier d'archive : `FMA1`, nom du fichier de référence [u16 + texte] (vide = aucune), puis une trame zstd de la base
/// en colonnes (`to_columns`), compressée avec la base de référence comme préfixe (comme `zstd --patch-from`).
/// Une archive n'est jamais réécrite : celles qui la prennent pour référence restent lisibles.
const ARCHIVE_MAGIC: &[u8; 4] = b"FMA1";
const WINDOW_LOG: u32 = 27;

fn archive_name(day: u16, year: u16) -> String {
  format!("{year:04}-{day:03}.fma")
}

/// Nom de la référence d'une archive (None si le fichier n'est pas une archive).
fn archive_ref(packed: &[u8]) -> Option<String> {
  if packed.get(..4)? != ARCHIVE_MAGIC {
    return None;
  }
  let mut r = Reader { d: packed, p: 4 };
  Some(String::from_utf8_lossy(r.text16()?).into_owned())
}

fn compress(columns: &[u8], prefix: Option<&[u8]>) -> Result<Vec<u8>, String> {
  use zstd::zstd_safe::{CCtx, CParameter};
  let err = |c: usize| format!("compression zstd ({})", zstd::zstd_safe::get_error_name(c));
  let mut c = CCtx::create();
  c.set_parameter(CParameter::CompressionLevel(LEVEL)).map_err(err)?;
  c.set_parameter(CParameter::WindowLog(WINDOW_LOG)).map_err(err)?;
  c.set_parameter(CParameter::EnableLongDistanceMatching(true)).map_err(err)?;
  if let Some(p) = prefix {
    c.ref_prefix(p).map_err(err)?;
  }
  let mut out: Vec<u8> = Vec::with_capacity(zstd::zstd_safe::compress_bound(columns.len()));
  c.compress2(&mut out, columns).map_err(err)?;
  Ok(out)
}

fn decompress(frame: &[u8], prefix: Option<&[u8]>) -> Option<Vec<u8>> {
  use zstd::zstd_safe::{DCtx, DParameter};
  let size = zstd::zstd_safe::get_frame_content_size(frame).ok()??;
  let mut d = DCtx::create();
  d.set_parameter(DParameter::WindowLogMax(WINDOW_LOG)).ok()?;
  if let Some(p) = prefix {
    d.ref_prefix(p).ok()?;
  }
  let mut out: Vec<u8> = Vec::with_capacity(usize::try_from(size).ok()?);
  d.decompress(&mut out, frame).ok()?;
  Some(out)
}

/// Archives d'un dossier, par date : nom de fichier → nom de la référence.
fn archives(dir: &Path) -> Vec<(String, String)> {
  let mut files: Vec<(String, String)> = std::fs::read_dir(dir)
    .map(|it| {
      it.flatten()
        .filter_map(|e| {
          let name = e.file_name().to_string_lossy().into_owned();
          if !name.ends_with(".fma") {
            return None;
          }
          // l'en-tête suffit : la référence tient dans les premiers octets
          let mut head = [0u8; 64];
          let n = std::io::Read::read(&mut std::fs::File::open(e.path()).ok()?, &mut head).ok()?;
          Some((name, archive_ref(&head[..n])?))
        })
        .collect()
    })
    .unwrap_or_default();
  files.sort();
  files
}

/// Bases décodées (en colonnes) au fil d'une lecture, libérées dès qu'aucune archive restante n'en a besoin.
struct Decoder<'a> {
  dir: &'a Path,
  refs: HashMap<String, String>,
  uses: HashMap<String, usize>,
  cache: HashMap<String, std::rc::Rc<Vec<u8>>>,
}

impl<'a> Decoder<'a> {
  fn new(dir: &'a Path, files: &[(String, String)]) -> Self {
    let mut uses: HashMap<String, usize> = HashMap::new();
    for (name, reference) in files {
      *uses.entry(name.clone()).or_default() += 1;
      if !reference.is_empty() {
        *uses.entry(reference.clone()).or_default() += 1;
      }
    }
    Decoder { dir, refs: files.iter().cloned().collect(), uses, cache: HashMap::new() }
  }

  fn release(&mut self, name: &str) {
    if let Some(n) = self.uses.get_mut(name) {
      *n = n.saturating_sub(1);
      if *n == 0 {
        self.cache.remove(name);
      }
    }
  }

  /// Base en colonnes d'une archive (et de sa chaîne de références).
  fn columns(&mut self, name: &str, depth: usize) -> Option<std::rc::Rc<Vec<u8>>> {
    if let Some(c) = self.cache.get(name) {
      return Some(c.clone());
    }
    let reference = self.refs.get(name)?.clone();
    if depth > self.refs.len() {
      return None;
    }
    let prefix = if reference.is_empty() { None } else { Some(self.columns(&reference, depth + 1)?) };
    let packed = std::fs::read(self.dir.join(name)).ok()?;
    let mut r = Reader { d: &packed, p: 4 };
    r.text16()?;
    let columns = std::rc::Rc::new(decompress(&packed[r.p..], prefix.as_deref().map(|v| v.as_slice()))?);
    if !reference.is_empty() {
      self.release(&reference);
    }
    self.cache.insert(name.to_string(), columns.clone());
    Some(columns)
  }
}

/// Archive la base, compressée par rapport à l'archive de date la plus proche. Une base sans date, ou d'une date
/// déjà archivée, n'est pas archivée.
pub fn write(dir: &Path, snapshot: &[u8]) -> Result<(), String> {
  let Some((day, year)) = header_date(snapshot) else { return Ok(()) };
  let name = archive_name(day, year);
  let file = dir.join(&name);
  if file.exists() {
    return Ok(());
  }
  std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
  let columns = to_columns(snapshot).ok_or("base de scouting illisible")?;
  let files = archives(dir);
  let days = |n: &str| -> i64 {
    let y: i64 = n.get(0..4).and_then(|s| s.parse().ok()).unwrap_or(0);
    let d: i64 = n.get(5..8).and_then(|s| s.parse().ok()).unwrap_or(0);
    y * 366 + d
  };
  let target = days(&name);
  let reference = files.iter().map(|(n, _)| n.clone()).min_by_key(|n| (days(n) - target).abs());
  let prefix = match &reference {
    Some(r) => Decoder::new(dir, &files).columns(r, 0),
    None => None,
  };
  // référence illisible : archive autonome
  let reference = if prefix.is_some() { reference.unwrap_or_default() } else { String::new() };
  let frame = compress(&columns, prefix.as_deref().map(|v| v.as_slice()))?;
  let mut out = ARCHIVE_MAGIC.to_vec();
  out.extend_from_slice(&(reference.len() as u16).to_le_bytes());
  out.extend_from_slice(reference.as_bytes());
  out.extend_from_slice(&frame);
  let tmp = file.with_extension("tmp");
  std::fs::write(&tmp, out).map_err(|e| e.to_string())?;
  std::fs::rename(&tmp, &file).map_err(|e| e.to_string())
}

/// Nombre et taille des archives d'un club.
pub fn info(dir: &Path) -> ArchiveInfo {
  let files = archives(dir);
  let bytes = files.iter().filter_map(|(n, _)| std::fs::metadata(dir.join(n)).ok()).map(|m| m.len()).sum();
  ArchiveInfo { count: files.len() as u32, bytes }
}

/// Supprime les archives d'un club.
pub fn clear(dir: &Path) -> Result<(), String> {
  if dir.exists() {
    std::fs::remove_dir_all(dir).map_err(|e| e.to_string())?;
  }
  Ok(())
}

/// Fiches des joueurs cherchés dans chaque archive, de la plus ancienne à la plus récente.
pub fn find(dir: &Path, queries: &[Query]) -> Vec<ArchivedPlayer> {
  let files = archives(dir);
  let mut decoder = Decoder::new(dir, &files);
  let mut out = Vec::new();
  for (name, _) in &files {
    if let Some(columns) = decoder.columns(name, 0) {
      out.extend(scan(&columns, queries).unwrap_or_default());
    }
    decoder.release(name);
  }
  out
}

/// Recherche dans une base en colonnes ; renvoie les fiches trouvées au format ligne, avec leur format.
fn scan(c: &[u8], queries: &[Query]) -> Option<Vec<ArchivedPlayer>> {
  let fixed_len = record_fixed(c)?;
  let (day, year) = header_date(c)?;
  let head = players_at(c)?;
  let mut r = Reader { d: c, p: head };
  let n = r.u32()? as usize;
  let cols = r.p;
  c.get(cols..cols + n * fixed_len)?;
  let byte = |i: usize, k: usize| c[cols + i * n + k];
  let u16_at = |i: usize, k: usize| u16::from_le_bytes([byte(i, k), byte(i + 1, k)]);
  let u32_at = |i: usize, k: usize| u32::from_le_bytes([byte(i, k), byte(i + 1, k), byte(i + 2, k), byte(i + 3, k)]);
  // noms des clubs, pour le club actuel et le club propriétaire
  let mut clubs: Vec<&[u8]> = Vec::new();
  let mut h = Reader { d: c, p: clubs_at(c)? };
  for _ in 0..h.u32()? {
    h.take(4)?;
    clubs.push(h.text16()?);
  }
  let club_name = |i: u32| -> String {
    if i == NONE { String::new() } else { clubs.get(i as usize).map_or(String::new(), |b| String::from_utf8_lossy(b).into_owned()) }
  };
  let mut found = Vec::new();
  let mut names = Reader { d: c, p: cols + n * fixed_len };
  for k in 0..n {
    let len = *names.take(1)?.first()? as usize;
    let name = names.take(len)?;
    let (birth_day, birth_year) = (u16_at(BIRTH_AT, k), u16_at(BIRTH_AT + 2, k));
    for (q, query) in queries.iter().enumerate() {
      if query.day == birth_day && query.year == birth_year && query.name.as_bytes() == name {
        let mut record: Vec<u8> = (0..fixed_len).map(|i| byte(i, k)).collect();
        record.push(len as u8);
        record.extend_from_slice(name);
        found.push(ArchivedPlayer {
          query: q,
          day,
          year,
          club: club_name(u32_at(CLUB_AT, k)),
          owner: club_name(u32_at(OWNER_AT, k)),
          format: String::from_utf8_lossy(&c[..4]).into_owned(),
          record,
        });
      }
    }
  }
  Some(found)
}

#[cfg(test)]
mod tests {
  use super::*;

  fn snapshot(day: u16, year: u16, players: &[(&str, u16, u16, u32)]) -> Vec<u8> {
    snapshot_as(b"FMS8", day, year, players)
  }

  /// `FMS9` et suivant : le championnat a en plus un nom complet et un nom court ; `FMSA` : fiche de 147 octets.
  fn snapshot_as(magic: &[u8; 4], day: u16, year: u16, players: &[(&str, u16, u16, u32)]) -> Vec<u8> {
    let fixed_len = if magic == b"FMSA" { RECORD_FIXED_ADVANCED } else { RECORD_FIXED };
    let mut d = magic.to_vec();
    d.extend_from_slice(&0u64.to_le_bytes());
    d.extend_from_slice(&4u16.to_le_bytes());
    d.extend_from_slice(b"a.fm");
    d.extend_from_slice(&day.to_le_bytes());
    d.extend_from_slice(&year.to_le_bytes());
    // un championnat, deux clubs
    d.extend_from_slice(&1u16.to_le_bytes());
    d.extend_from_slice(&7u16.to_le_bytes());
    d.extend_from_slice(&8u16.to_le_bytes());
    d.extend_from_slice(b"eng_prem");
    if magic != b"FMS8" {
      for name in ["Premier League", "PL"] {
        d.extend_from_slice(&(name.len() as u16).to_le_bytes());
        d.extend_from_slice(name.as_bytes());
      }
    }
    d.extend_from_slice(&2u32.to_le_bytes());
    for name in ["Club A", "Club B"] {
      d.extend_from_slice(&[0, 0, 0, 0]);
      d.extend_from_slice(&(name.len() as u16).to_le_bytes());
      d.extend_from_slice(name.as_bytes());
    }
    d.extend_from_slice(&(players.len() as u32).to_le_bytes());
    for &(name, bday, byear, club) in players {
      let mut rec = vec![0u8; fixed_len];
      rec[BIRTH_AT..BIRTH_AT + 2].copy_from_slice(&bday.to_le_bytes());
      rec[BIRTH_AT + 2..BIRTH_AT + 4].copy_from_slice(&byear.to_le_bytes());
      rec[CLUB_AT..CLUB_AT + 4].copy_from_slice(&club.to_le_bytes());
      rec[OWNER_AT..OWNER_AT + 4].copy_from_slice(&NONE.to_le_bytes());
      d.extend_from_slice(&rec);
      d.push(name.len() as u8);
      d.extend_from_slice(name.as_bytes());
    }
    d
  }

  #[test]
  fn columns_roundtrip() {
    let s = snapshot(1, 2027, &[("Jean", 10, 2004, 1), ("Paul", 5, 2001, 0), ("", 1, 1990, NONE)]);
    assert_eq!(from_columns(&to_columns(&s).unwrap()).unwrap(), s);
    let s = snapshot_as(b"FMS9", 1, 2027, &[("Jean", 10, 2004, 1)]);
    assert_eq!(from_columns(&to_columns(&s).unwrap()).unwrap(), s);
    let s = snapshot_as(b"FMSA", 1, 2027, &[("Jean", 10, 2004, 1)]);
    assert_eq!(from_columns(&to_columns(&s).unwrap()).unwrap(), s);
  }

  #[test]
  fn finds_advanced_format() {
    let s = snapshot_as(b"FMSA", 1, 2027, &[("Jean", 10, 2004, 1)]);
    let columns = to_columns(&s).unwrap();
    let q = [Query { name: "Jean".into(), day: 10, year: 2004 }];
    let found = scan(&columns, &q).unwrap();
    assert_eq!(found[0].format, "FMSA");
    assert_eq!(found[0].record.len(), RECORD_FIXED_ADVANCED + 1 + 4);
  }

  /// Sur de vraies bases (`FM_SCOUTS` = fichiers .bin séparés par `;`, dans l'ordre des dates) : taille et lecture.
  #[test]
  #[ignore]
  fn real_archives() {
    let dir = std::env::temp_dir().join(format!("fm27-archive-real-{}", std::process::id()));
    clear(&dir).unwrap();
    for f in std::env::var("FM_SCOUTS").unwrap().split(';') {
      let t = std::time::Instant::now();
      write(&dir, &std::fs::read(f).unwrap()).unwrap();
      println!("{f} : {:?}, total {} octets", t.elapsed(), info(&dir).bytes);
    }
    let t = std::time::Instant::now();
    let q = [Query { name: "Kylian Mbappé".into(), day: 354, year: 1998 }];
    let found = find(&dir, &q);
    println!("recherche {:?} : {:?}", t.elapsed(), found.iter().map(|a| (a.year, a.day, a.club.clone())).collect::<Vec<_>>());
    clear(&dir).unwrap();
  }

  #[test]
  fn archives_and_finds_players() {
    let dir = std::env::temp_dir().join(format!("fm27-archive-test-{}", std::process::id()));
    clear(&dir).unwrap();
    write(&dir, &snapshot(200, 2027, &[("Jean", 10, 2004, 1), ("Paul", 5, 2001, 0)])).unwrap();
    // compressée par rapport à la précédente (au format suivant, avec les noms des championnats)
    write(&dir, &snapshot_as(b"FMS9", 30, 2028, &[("Paul", 5, 2001, NONE), ("Jean", 10, 2004, 0)])).unwrap();
    // même date : gardée telle quelle (une autre archive peut s'y référer)
    write(&dir, &snapshot(30, 2028, &[("Jean", 10, 2004, 1)])).unwrap();
    // plus ancienne, ajoutée après coup
    write(&dir, &snapshot(100, 2027, &[("Jean", 10, 2004, 0)])).unwrap();
    assert_eq!(info(&dir).count, 3);
    let files = archives(&dir);
    assert_eq!(files[0], ("2027-100.fma".to_string(), "2027-200.fma".to_string()));
    assert_eq!(files[2].1, "2027-200.fma");
    let q = [Query { name: "Jean".into(), day: 10, year: 2004 }, Query { name: "Paul".into(), day: 5, year: 2001 }];
    let got: Vec<(usize, u16, u16, String)> = find(&dir, &q).into_iter().map(|a| (a.query, a.year, a.day, a.club)).collect();
    assert_eq!(got, [
      (0, 2027, 100, "Club A".into()),
      (0, 2027, 200, "Club B".into()),
      (1, 2027, 200, "Club A".into()),
      (1, 2028, 30, String::new()),
      (0, 2028, 30, "Club A".into()),
    ]);
    // la fiche renvoyée est au format ligne
    let rec = &find(&dir, &q[..1])[0].record;
    assert_eq!((rec.len(), &rec[RECORD_FIXED + 1..]), (RECORD_FIXED + 5, &b"Jean"[..]));
    clear(&dir).unwrap();
    assert_eq!(info(&dir).count, 0);
  }
}
