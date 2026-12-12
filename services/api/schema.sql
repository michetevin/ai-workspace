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

CREATE TABLE IF NOT EXISTS team_identity (
 team TEXT NOT NULL, token_hash TEXT NOT NULL, email TEXT NOT NULL, admin INTEGER NOT NULL,
 project TEXT NOT NULL, role TEXT NOT NULL CHECK(role IN ('read','write')), PRIMARY KEY(team,token_hash), UNIQUE(team,email)
);
CREATE TRIGGER IF NOT EXISTS identity_member AFTER INSERT ON team_identity BEGIN
 INSERT INTO member VALUES(NEW.team,NEW.token_hash,NEW.role);
 DELETE FROM team_invite WHERE team=NEW.team AND email=NEW.email;
END;
CREATE TRIGGER IF NOT EXISTS identity_removed AFTER DELETE ON team_identity BEGIN
 DELETE FROM member WHERE team=OLD.team AND token_hash=OLD.token_hash;
END;
CREATE TABLE IF NOT EXISTS team_invite (
 team TEXT NOT NULL, code_hash TEXT NOT NULL, email TEXT NOT NULL, role TEXT NOT NULL,
 project TEXT NOT NULL, expires INTEGER NOT NULL, PRIMARY KEY(team,code_hash)
);
CREATE TABLE IF NOT EXISTS team_provider(team TEXT PRIMARY KEY,model TEXT NOT NULL,secret TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS ai_usage(team TEXT NOT NULL,day TEXT NOT NULL,used INTEGER NOT NULL,PRIMARY KEY(team,day));
CREATE TABLE IF NOT EXISTS activity_record (
 team TEXT NOT NULL,project TEXT NOT NULL,id TEXT NOT NULL,revision INTEGER NOT NULL,data TEXT NOT NULL,
 PRIMARY KEY(team,project,id),FOREIGN KEY(team,project) REFERENCES shared_project(team,id)
);
CREATE TABLE IF NOT EXISTS activity_reply (
 team TEXT NOT NULL,project TEXT NOT NULL,activity TEXT NOT NULL,id TEXT NOT NULL,author TEXT NOT NULL,text TEXT NOT NULL,at TEXT NOT NULL,
 PRIMARY KEY(team,project,activity,id),FOREIGN KEY(team,project,activity) REFERENCES activity_record(team,project,id)
);
CREATE TABLE IF NOT EXISTS activity_version (
 team TEXT NOT NULL,project TEXT NOT NULL,activity TEXT NOT NULL,revision INTEGER NOT NULL,hash TEXT NOT NULL,
 saved_at TEXT NOT NULL,saved_by TEXT NOT NULL,PRIMARY KEY(team,project,activity,revision)
);
CREATE TABLE IF NOT EXISTS live_edit (
 seq INTEGER PRIMARY KEY AUTOINCREMENT,team TEXT NOT NULL,project TEXT NOT NULL,activity TEXT NOT NULL,
 operation TEXT NOT NULL,data TEXT NOT NULL,author TEXT NOT NULL,UNIQUE(team,project,activity,operation)
);
CREATE INDEX IF NOT EXISTS live_activity ON live_edit(team,project,activity,seq);

CREATE TABLE IF NOT EXISTS live_epoch(team TEXT NOT NULL, project TEXT NOT NULL,activity TEXT NOT NULL,epoch INTEGER NOT NULL,PRIMARY KEY(team,project,activity));
CREATE TABLE IF NOT EXISTS restored_version(team TEXT NOT NULL,project TEXT NOT NULL,activity TEXT NOT NULL,revision INTEGER NOT NULL,PRIMARY KEY(team,project,activity,revision));
CREATE TRIGGER IF NOT EXISTS restore_activity AFTER INSERT ON restored_version BEGIN
 INSERT INTO live_epoch VALUES(NEW.team,NEW.project,NEW.activity,NEW.revision)
 ON CONFLICT(team,project,activity) DO UPDATE SET epoch=excluded.epoch;
 DELETE FROM live_edit WHERE team=NEW.team AND project=NEW.project AND activity=NEW.activity;
END;
