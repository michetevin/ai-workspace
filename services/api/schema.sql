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

CREATE TABLE IF NOT EXISTS project_document (
  id TEXT PRIMARY KEY,
  team TEXT NOT NULL,
  project TEXT NOT NULL,
  name TEXT NOT NULL,
  revision INTEGER NOT NULL CHECK (revision > 0),
  hash TEXT NOT NULL,
  size INTEGER NOT NULL,
  saved_at TEXT NOT NULL,
  saved_by TEXT NOT NULL,
  FOREIGN KEY (team, project) REFERENCES shared_project (team, id)
);

CREATE INDEX IF NOT EXISTS project_document_project ON project_document (team, project, name);

CREATE TABLE IF NOT EXISTS project_document_version (
  document TEXT NOT NULL REFERENCES project_document (id),
  revision INTEGER NOT NULL,
  hash TEXT NOT NULL,
  size INTEGER NOT NULL,
  saved_at TEXT NOT NULL,
  saved_by TEXT NOT NULL,
  PRIMARY KEY (document, revision)
);

CREATE TRIGGER IF NOT EXISTS document_created AFTER INSERT ON project_document
BEGIN
  INSERT INTO project_document_version VALUES (NEW.id, NEW.revision, NEW.hash, NEW.size, NEW.saved_at, NEW.saved_by);
END;

CREATE TRIGGER IF NOT EXISTS document_versioned AFTER UPDATE OF revision ON project_document
BEGIN
  INSERT INTO project_document_version VALUES (NEW.id, NEW.revision, NEW.hash, NEW.size, NEW.saved_at, NEW.saved_by);
END;

CREATE TABLE IF NOT EXISTS office_session (
  token_hash TEXT PRIMARY KEY,
  document TEXT NOT NULL REFERENCES project_document (id),
  member_hash TEXT NOT NULL,
  expires INTEGER NOT NULL,
  base_revision INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS office_session_expiry ON office_session (expires);
