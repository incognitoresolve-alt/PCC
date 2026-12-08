-- Liens « rejoindre l'équipe » : même table, type distinct ; uid = compte créé avec le lien
ALTER TABLE invites ADD COLUMN kind TEXT NOT NULL DEFAULT 'dispo';
ALTER TABLE invites ADD COLUMN poste TEXT;
ALTER TABLE invites ADD COLUMN uid TEXT;
CREATE INDEX invites_kind ON invites(kind, created);
