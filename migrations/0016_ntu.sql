-- Recovered from the NTU Worker's queries. Never replace existing settings,
-- synchronization state or browser sessions when applying to an existing DB.
CREATE TABLE IF NOT EXISTS ntu_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  config TEXT NOT NULL DEFAULT '{}',
  secrets TEXT NOT NULL DEFAULT '{}',
  revision INTEGER NOT NULL DEFAULT 0
);
INSERT OR IGNORE INTO ntu_settings (id, config, secrets, revision) VALUES (1, '{}', '{}', 0);

CREATE TABLE IF NOT EXISTS ntu_state (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  last_attempt TEXT,
  last_success TEXT,
  error TEXT,
  warning TEXT,
  lock_token TEXT,
  lock_until INTEGER NOT NULL DEFAULT 0
);
INSERT OR IGNORE INTO ntu_state (id, lock_until) VALUES (1, 0);

CREATE TABLE IF NOT EXISTS ntu_courses (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  code TEXT NOT NULL,
  baseline INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS ntu_items (
  id TEXT PRIMARY KEY,
  course_id TEXT NOT NULL REFERENCES ntu_courses(id),
  kind TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  source_url TEXT NOT NULL,
  source_date TEXT,
  due_at TEXT,
  fingerprint TEXT NOT NULL,
  summary TEXT,
  important INTEGER NOT NULL DEFAULT 0,
  ai_status TEXT NOT NULL DEFAULT 'pending',
  read_at TEXT,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS ntu_items_updated ON ntu_items(updated_at DESC);
CREATE INDEX IF NOT EXISTS ntu_items_due ON ntu_items(due_at);
CREATE INDEX IF NOT EXISTS ntu_items_course ON ntu_items(course_id, kind, due_at);
CREATE INDEX IF NOT EXISTS ntu_items_ai ON ntu_items(ai_status, important DESC, updated_at DESC);

CREATE TABLE IF NOT EXISTS ntu_delivery (
  id TEXT PRIMARY KEY,
  item_id TEXT REFERENCES ntu_items(id),
  fingerprint TEXT,
  category TEXT NOT NULL,
  text TEXT NOT NULL,
  created_at TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  attempts INTEGER NOT NULL DEFAULT 0,
  next_attempt INTEGER NOT NULL DEFAULT 0,
  sent_at TEXT,
  error TEXT
);
CREATE INDEX IF NOT EXISTS ntu_delivery_pending ON ntu_delivery(status, next_attempt);
CREATE INDEX IF NOT EXISTS ntu_delivery_item ON ntu_delivery(item_id, status);

CREATE TABLE IF NOT EXISTS ntu_browser (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  enabled INTEGER NOT NULL DEFAULT 0,
  session_id TEXT NOT NULL DEFAULT '',
  session_expires INTEGER NOT NULL DEFAULT 0,
  frame_at INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'paused',
  host TEXT NOT NULL DEFAULT '',
  heartbeat INTEGER NOT NULL DEFAULT 0,
  last_connected INTEGER NOT NULL DEFAULT 0,
  user_agent TEXT NOT NULL DEFAULT ''
);
INSERT OR IGNORE INTO ntu_browser (id, enabled, status) VALUES (1, 0, 'paused');

CREATE TABLE IF NOT EXISTS ntu_browser_commands (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL,
  payload TEXT NOT NULL,
  expires INTEGER NOT NULL,
  created INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS ntu_browser_commands_queue ON ntu_browser_commands(session_id, created, id);
