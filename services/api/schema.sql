CREATE TABLE IF NOT EXISTS member (
  team TEXT NOT NULL,
  token_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('read', 'write')),
  PRIMARY KEY (team, token_hash)
);

CREATE TABLE IF NOT EXISTS shared_project (
  team TEXT NOT NULL,
  id TEXT NOT NULL,
  revision INTEGER NOT NULL CHECK (revision > 0),
  data TEXT NOT NULL CHECK (json_valid(data)),
  PRIMARY KEY (team, id)
);

CREATE TABLE IF NOT EXISTS shared_document (
  team TEXT NOT NULL,
  hash TEXT NOT NULL,
  name TEXT NOT NULL,
  size INTEGER NOT NULL,
  addedAt TEXT NOT NULL,
  PRIMARY KEY (team, hash)
);
