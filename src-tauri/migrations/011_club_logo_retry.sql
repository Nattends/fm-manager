-- La recherche des logos essaie désormais plusieurs écritures du nom : les clubs « introuvables » sont cherchés à nouveau.
DELETE FROM club_logo_cache WHERE logo IS NULL;
