-- Linkvault initial schema. Timestamps are Unix epoch milliseconds.

CREATE TABLE users (
  id            TEXT PRIMARY KEY,
  email         TEXT NOT NULL UNIQUE COLLATE NOCASE,
  name          TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  role          TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('admin', 'user')),
  created_at    INTEGER NOT NULL
);

-- Bearer tokens. Only a SHA-256 hash of each token is stored.
CREATE TABLE api_tokens (
  id           TEXT PRIMARY KEY,
  user_id      TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash   TEXT NOT NULL UNIQUE,
  name         TEXT NOT NULL,
  created_at   INTEGER NOT NULL,
  last_used_at INTEGER
);
CREATE INDEX api_tokens_user_idx ON api_tokens(user_id);

CREATE TABLE bookmarks (
  id              TEXT PRIMARY KEY,
  user_id         TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  url             TEXT NOT NULL,
  final_url       TEXT,
  title           TEXT,
  description     TEXT,
  site_name       TEXT,
  author          TEXT,
  published_at    TEXT,
  image_asset_id  TEXT,
  favicon_asset_id TEXT,
  content_text    TEXT,
  word_count      INTEGER,
  summary         TEXT,
  key_points      TEXT,            -- JSON array of strings
  summary_model   TEXT,
  note            TEXT,
  favourited      INTEGER NOT NULL DEFAULT 0,
  archived        INTEGER NOT NULL DEFAULT 0,
  crawl_status    TEXT NOT NULL DEFAULT 'pending' CHECK (crawl_status IN ('pending', 'success', 'failed')),
  summary_status  TEXT NOT NULL DEFAULT 'pending' CHECK (summary_status IN ('pending', 'success', 'failed', 'skipped')),
  error           TEXT,
  created_at      INTEGER NOT NULL,
  updated_at      INTEGER NOT NULL,
  UNIQUE (user_id, url)
);
CREATE INDEX bookmarks_user_created_idx ON bookmarks(user_id, created_at DESC, id DESC);

CREATE TABLE tags (
  id         TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name       TEXT NOT NULL COLLATE NOCASE,
  created_at INTEGER NOT NULL,
  UNIQUE (user_id, name)
);

CREATE TABLE bookmark_tags (
  bookmark_id TEXT NOT NULL REFERENCES bookmarks(id) ON DELETE CASCADE,
  tag_id      TEXT NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
  attached_by TEXT NOT NULL DEFAULT 'human' CHECK (attached_by IN ('ai', 'human')),
  PRIMARY KEY (bookmark_id, tag_id)
);
CREATE INDEX bookmark_tags_tag_idx ON bookmark_tags(tag_id);

CREATE TABLE lists (
  id         TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name       TEXT NOT NULL,
  icon       TEXT NOT NULL DEFAULT '📁',
  created_at INTEGER NOT NULL
);
CREATE INDEX lists_user_idx ON lists(user_id);

CREATE TABLE bookmark_lists (
  list_id     TEXT NOT NULL REFERENCES lists(id) ON DELETE CASCADE,
  bookmark_id TEXT NOT NULL REFERENCES bookmarks(id) ON DELETE CASCADE,
  added_at    INTEGER NOT NULL,
  PRIMARY KEY (list_id, bookmark_id)
);
CREATE INDEX bookmark_lists_bookmark_idx ON bookmark_lists(bookmark_id);

-- Downloaded images (banner, favicon). Files live in DATA_DIR/assets/<id>.
CREATE TABLE assets (
  id           TEXT PRIMARY KEY,
  user_id      TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  bookmark_id  TEXT REFERENCES bookmarks(id) ON DELETE CASCADE,
  kind         TEXT NOT NULL,
  content_type TEXT NOT NULL,
  size         INTEGER NOT NULL,
  created_at   INTEGER NOT NULL
);
CREATE INDEX assets_bookmark_idx ON assets(bookmark_id);

-- Durable background jobs (crawl, summarize).
CREATE TABLE jobs (
  id           TEXT PRIMARY KEY,
  type         TEXT NOT NULL,
  payload      TEXT NOT NULL,
  status       TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'running', 'done', 'failed')),
  priority     INTEGER NOT NULL DEFAULT 0,
  attempts     INTEGER NOT NULL DEFAULT 0,
  max_attempts INTEGER NOT NULL DEFAULT 3,
  run_at       INTEGER NOT NULL,
  locked_at    INTEGER,
  last_error   TEXT,
  created_at   INTEGER NOT NULL,
  updated_at   INTEGER NOT NULL
);
CREATE INDEX jobs_pick_idx ON jobs(status, priority DESC, run_at);

-- Full-text search over bookmarks (external-content FTS5 table kept in sync by triggers).
CREATE VIRTUAL TABLE bookmarks_fts USING fts5(
  title, description, summary, note, content_text, url,
  content='bookmarks', content_rowid='rowid',
  tokenize='porter unicode61 remove_diacritics 2'
);

CREATE TRIGGER bookmarks_fts_ai AFTER INSERT ON bookmarks BEGIN
  INSERT INTO bookmarks_fts(rowid, title, description, summary, note, content_text, url)
  VALUES (new.rowid, new.title, new.description, new.summary, new.note, new.content_text, new.url);
END;

CREATE TRIGGER bookmarks_fts_ad AFTER DELETE ON bookmarks BEGIN
  INSERT INTO bookmarks_fts(bookmarks_fts, rowid, title, description, summary, note, content_text, url)
  VALUES ('delete', old.rowid, old.title, old.description, old.summary, old.note, old.content_text, old.url);
END;

CREATE TRIGGER bookmarks_fts_au AFTER UPDATE OF title, description, summary, note, content_text, url ON bookmarks BEGIN
  INSERT INTO bookmarks_fts(bookmarks_fts, rowid, title, description, summary, note, content_text, url)
  VALUES ('delete', old.rowid, old.title, old.description, old.summary, old.note, old.content_text, old.url);
  INSERT INTO bookmarks_fts(rowid, title, description, summary, note, content_text, url)
  VALUES (new.rowid, new.title, new.description, new.summary, new.note, new.content_text, new.url);
END;
