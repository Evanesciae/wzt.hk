-- Inferred from the study and runner queries. Requires 0016_ntu.sql.
-- Reapplying must preserve configuration, files, notes, and outstanding leases.
CREATE TABLE IF NOT EXISTS study_settings (
  id INTEGER PRIMARY KEY CHECK (id=1),
  enabled INTEGER NOT NULL DEFAULT 0,
  auto_analyze INTEGER NOT NULL DEFAULT 0,
  interval_minutes INTEGER NOT NULL DEFAULT 60,
  model TEXT NOT NULL DEFAULT '',
  sync_requested INTEGER NOT NULL DEFAULT 0
);
INSERT OR IGNORE INTO study_settings(id) VALUES(1);

CREATE TABLE IF NOT EXISTS study_course_state (
  course_id TEXT PRIMARY KEY REFERENCES ntu_courses(id),
  baseline_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS study_folders (
  id TEXT PRIMARY KEY,
  course_id TEXT NOT NULL REFERENCES ntu_courses(id),
  parent_id TEXT REFERENCES study_folders(id),
  name TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS study_folders_course ON study_folders(course_id, parent_id, name);

CREATE TABLE IF NOT EXISTS study_sources (
  id TEXT PRIMARY KEY,
  course_id TEXT NOT NULL REFERENCES ntu_courses(id),
  folder_id TEXT REFERENCES study_folders(id),
  kind TEXT NOT NULL,
  title TEXT NOT NULL,
  source_url TEXT,
  description TEXT,
  due_at TEXT,
  filename TEXT,
  remote_id TEXT,
  remote_modified TEXT,
  version_id TEXT,
  status TEXT NOT NULL DEFAULT 'pending',
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS study_sources_folder ON study_sources(course_id, folder_id, title, id);

CREATE TABLE IF NOT EXISTS study_versions (
  id TEXT PRIMARY KEY,
  source_id TEXT NOT NULL REFERENCES study_sources(id),
  filename TEXT NOT NULL,
  size INTEGER NOT NULL,
  sha256 TEXT NOT NULL,
  r2_key TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS study_versions_source ON study_versions(source_id, created_at DESC);

CREATE TABLE IF NOT EXISTS study_notes (
  id TEXT PRIMARY KEY,
  source_id TEXT NOT NULL REFERENCES study_sources(id),
  version_id TEXT NOT NULL REFERENCES study_versions(id),
  model TEXT NOT NULL,
  processor_version TEXT NOT NULL,
  content TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS study_notes_source ON study_notes(source_id, created_at DESC);

CREATE TABLE IF NOT EXISTS automation_runs (
  id TEXT PRIMARY KEY,
  workflow TEXT NOT NULL,
  status TEXT NOT NULL,
  started_at TEXT NOT NULL,
  finished_at TEXT,
  lease_until INTEGER NOT NULL DEFAULT 0,
  summary TEXT,
  error TEXT
);
CREATE INDEX IF NOT EXISTS automation_runs_workflow ON automation_runs(workflow, started_at DESC);

CREATE TABLE IF NOT EXISTS automation_jobs (
  id TEXT PRIMARY KEY,
  source_id TEXT NOT NULL REFERENCES study_sources(id),
  version_id TEXT NOT NULL REFERENCES study_versions(id),
  processor_version TEXT NOT NULL,
  model TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  available_at INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  lease_until INTEGER NOT NULL DEFAULT 0,
  lease_token TEXT,
  attempts INTEGER NOT NULL DEFAULT 0,
  error TEXT,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS automation_jobs_pending ON automation_jobs(status, available_at, created_at);

CREATE TABLE IF NOT EXISTS study_attempts (
  id TEXT PRIMARY KEY,
  source_id TEXT NOT NULL REFERENCES study_sources(id),
  job_id TEXT NOT NULL REFERENCES automation_jobs(id),
  status TEXT NOT NULL,
  error TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS study_attempts_source ON study_attempts(source_id, created_at DESC);
