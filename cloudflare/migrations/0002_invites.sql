-- Liens personnels de disponibilités : usage unique, seul le hash du jeton est stocké
CREATE TABLE invites (
  id TEXT PRIMARY KEY,
  h TEXT NOT NULL UNIQUE,
  nom TEXT NOT NULL,
  dates TEXT NOT NULL,
  by TEXT NOT NULL,
  created INTEGER NOT NULL,
  exp INTEGER NOT NULL,
  used INTEGER,
  revoked INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX invites_created ON invites(created);
