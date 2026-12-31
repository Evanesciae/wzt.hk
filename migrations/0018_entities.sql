-- Independent review data for the main site. No writes to the source tables.
CREATE TABLE IF NOT EXISTS entities (
  id TEXT PRIMARY KEY NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('trip','event','place','media','article','device')),
  name TEXT NOT NULL,
  visibility TEXT NOT NULL DEFAULT 'private' CHECK (visibility IN ('private','public')),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS entity_sources (
  source_table TEXT NOT NULL,
  source_id TEXT NOT NULL,
  entity_id TEXT NOT NULL REFERENCES entities(id),
  fingerprint TEXT NOT NULL,
  visibility TEXT NOT NULL DEFAULT 'private' CHECK (visibility IN ('private','public')),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (source_table, source_id)
);

CREATE TABLE IF NOT EXISTS entity_links (
  from_id TEXT NOT NULL REFERENCES entities(id),
  relation TEXT NOT NULL,
  to_id TEXT NOT NULL REFERENCES entities(id),
  evidence TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','confirmed','rejected')),
  visibility TEXT NOT NULL DEFAULT 'private' CHECK (visibility IN ('private','public')),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (from_id, relation, to_id)
);
