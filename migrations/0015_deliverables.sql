CREATE TABLE deliverables (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  category TEXT NOT NULL CHECK (category IN ('课程', '旅行', '投资', '创作', '其他')),
  executor TEXT NOT NULL CHECK (executor IN ('Muse', 'ChatGPT', 'Gemini', 'DeepSeek')),
  status TEXT NOT NULL CHECK (status IN ('进行中', '已交付', '待拍板')),
  summary TEXT NOT NULL,
  content_md TEXT NOT NULL DEFAULT '',
  external_url TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX deliverables_updated_at ON deliverables (updated_at DESC);
