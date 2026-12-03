-- Historique : état d'un joueur (effectif ou shortlist) à chaque date de jeu lue dans une sauvegarde.
-- subject = identité du joueur d'une sauvegarde à l'autre (nom|naissance|nationalité, voir scoutKey),
-- player_id = joueur de l'effectif au moment de l'instantané (null pour un joueur de la shortlist),
-- data = JSON (attributs 1-20, CA / PA, valeur, salaire, note moyenne, stats de la saison…).
CREATE TABLE IF NOT EXISTS player_history (
  club_id   INTEGER NOT NULL,
  subject   TEXT NOT NULL,
  game_date TEXT NOT NULL,
  player_id INTEGER,
  data      TEXT NOT NULL,
  taken_at  TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (club_id, subject, game_date)
);
CREATE INDEX IF NOT EXISTS player_history_player ON player_history (player_id);

-- Shortlist du scouting, par club de l'application (auparavant dans localStorage).
CREATE TABLE IF NOT EXISTS shortlist (
  club_id   INTEGER NOT NULL,
  scout_key TEXT NOT NULL,
  added_at  TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (club_id, scout_key)
);
