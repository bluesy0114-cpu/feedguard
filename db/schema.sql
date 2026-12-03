-- FeedGuard D1 schema (free tier: 5GB, 5M row reads/day)
CREATE TABLE IF NOT EXISTS leads (
  email       TEXT PRIMARY KEY,
  store       TEXT,
  source      TEXT,
  created_at  TEXT NOT NULL,
  user_agent  TEXT
);

CREATE TABLE IF NOT EXISTS scans (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  store           TEXT,
  input           TEXT,
  products_checked INTEGER,
  issues_high     INTEGER,
  issues_medium   INTEGER,
  score           INTEGER,
  created_at      TEXT NOT NULL,
  user_agent      TEXT
);

CREATE INDEX IF NOT EXISTS idx_scans_created ON scans (created_at);
CREATE INDEX IF NOT EXISTS idx_leads_created ON leads (created_at);
