import { integer, primaryKey, sqliteTable, text } from "drizzle-orm/sqlite-core";

// Mirrors migrations/*.sql. Add a new numbered migration whenever you change this file.

export const users = sqliteTable("users", {
  id: text("id").primaryKey(),
  email: text("email").notNull(),
  name: text("name").notNull(),
  passwordHash: text("password_hash").notNull(),
  role: text("role", { enum: ["admin", "user"] }).notNull().default("user"),
  createdAt: integer("created_at").notNull(),
});

export const apiTokens = sqliteTable("api_tokens", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull(),
  tokenHash: text("token_hash").notNull(),
  name: text("name").notNull(),
  createdAt: integer("created_at").notNull(),
  lastUsedAt: integer("last_used_at"),
});

export const bookmarks = sqliteTable("bookmarks", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull(),
  url: text("url").notNull(),
  finalUrl: text("final_url"),
  title: text("title"),
  description: text("description"),
  siteName: text("site_name"),
  author: text("author"),
  publishedAt: text("published_at"),
  imageAssetId: text("image_asset_id"),
  faviconAssetId: text("favicon_asset_id"),
  contentText: text("content_text"),
  wordCount: integer("word_count"),
  summary: text("summary"),
  keyPoints: text("key_points"),
  summaryModel: text("summary_model"),
  note: text("note"),
  favourited: integer("favourited", { mode: "boolean" }).notNull().default(false),
  archived: integer("archived", { mode: "boolean" }).notNull().default(false),
  crawlStatus: text("crawl_status", { enum: ["pending", "success", "failed"] }).notNull().default("pending"),
  summaryStatus: text("summary_status", { enum: ["pending", "success", "failed", "skipped"] })
    .notNull()
    .default("pending"),
  error: text("error"),
  lastReadAt: integer("last_read_at"),
  createdAt: integer("created_at").notNull(),
  updatedAt: integer("updated_at").notNull(),
});

export const tags = sqliteTable("tags", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull(),
  name: text("name").notNull(),
  createdAt: integer("created_at").notNull(),
});

export const bookmarkTags = sqliteTable(
  "bookmark_tags",
  {
    bookmarkId: text("bookmark_id").notNull(),
    tagId: text("tag_id").notNull(),
    attachedBy: text("attached_by", { enum: ["ai", "human"] }).notNull().default("human"),
  },
  (t) => [primaryKey({ columns: [t.bookmarkId, t.tagId] })],
);

export const lists = sqliteTable("lists", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull(),
  name: text("name").notNull(),
  icon: text("icon").notNull().default("📁"),
  createdAt: integer("created_at").notNull(),
});

export const bookmarkLists = sqliteTable(
  "bookmark_lists",
  {
    listId: text("list_id").notNull(),
    bookmarkId: text("bookmark_id").notNull(),
    addedAt: integer("added_at").notNull(),
  },
  (t) => [primaryKey({ columns: [t.listId, t.bookmarkId] })],
);

export const assets = sqliteTable("assets", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull(),
  bookmarkId: text("bookmark_id"),
  kind: text("kind").notNull(),
  contentType: text("content_type").notNull(),
  size: integer("size").notNull(),
  createdAt: integer("created_at").notNull(),
});

export const jobs = sqliteTable("jobs", {
  id: text("id").primaryKey(),
  type: text("type").notNull(),
  payload: text("payload").notNull(),
  status: text("status", { enum: ["queued", "running", "done", "failed"] }).notNull().default("queued"),
  priority: integer("priority").notNull().default(0),
  attempts: integer("attempts").notNull().default(0),
  maxAttempts: integer("max_attempts").notNull().default(3),
  runAt: integer("run_at").notNull(),
  lockedAt: integer("locked_at"),
  lastError: text("last_error"),
  createdAt: integer("created_at").notNull(),
  updatedAt: integer("updated_at").notNull(),
});

export type User = typeof users.$inferSelect;
export type Bookmark = typeof bookmarks.$inferSelect;
export type Tag = typeof tags.$inferSelect;
export type List = typeof lists.$inferSelect;
export type Job = typeof jobs.$inferSelect;
