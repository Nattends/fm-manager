-- Capacité actuelle et potentielle (CA / PA, 1-200) lues dans la sauvegarde FM.
ALTER TABLE players ADD COLUMN ca INTEGER;
ALTER TABLE players ADD COLUMN pa INTEGER;
