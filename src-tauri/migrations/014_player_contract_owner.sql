-- Propriétaire du contrat pour un prêt entrant : NULL = inconnu, '' = club géré, sinon autre club.
ALTER TABLE players ADD COLUMN contract_owner TEXT;
