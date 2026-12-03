-- Comptes membres (mot de passe PBKDF2, 2FA TOTP optionnelle, obligatoire pour les responsables)
CREATE TABLE users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  pw TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('member','admin')),
  totp TEXT,
  totp_pending TEXT,
  totp_last INTEGER NOT NULL DEFAULT 0,
  disabled INTEGER NOT NULL DEFAULT 0,
  created INTEGER NOT NULL
);

-- Sessions : seul le hash SHA-256 du jeton est stocké
CREATE TABLE sessions (
  h TEXT PRIMARY KEY,
  uid TEXT NOT NULL,
  exp INTEGER NOT NULL
);
CREATE INDEX sessions_uid ON sessions(uid);
CREATE INDEX sessions_exp ON sessions(exp);

-- Documents applicatifs ; data NULL = suppression (tombstone pour la synchro)
CREATE TABLE docs (
  path TEXT PRIMARY KEY,
  data TEXT,
  seq INTEGER NOT NULL
);
CREATE UNIQUE INDEX docs_seq ON docs(seq);

-- Limitation de débit (clés hachées, sans IP en clair)
CREATE TABLE rl (
  k TEXT PRIMARY KEY,
  n INTEGER NOT NULL,
  exp INTEGER NOT NULL
);
CREATE INDEX rl_exp ON rl(exp);
