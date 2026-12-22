-- When the user last opened the link (Unix epoch milliseconds). NULL until then.
ALTER TABLE bookmarks ADD COLUMN last_read_at INTEGER;
