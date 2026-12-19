-- Sauvegardes FM27 : plusieurs clubs (transferts en cours de carrière) peuvent être reliés au même fichier .fm.
CREATE TABLE IF NOT EXISTS saves (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  name       TEXT NOT NULL,
  path       TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

ALTER TABLE clubs ADD COLUMN save_id INTEGER REFERENCES saves(id) ON DELETE SET NULL;
ALTER TABLE clubs ADD COLUMN save_club_id INTEGER;
