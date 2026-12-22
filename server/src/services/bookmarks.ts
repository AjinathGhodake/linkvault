import { and, desc, eq, inArray, lt, or, sql } from "drizzle-orm";
import type { DB } from "../db/index.js";
import { bookmarkLists, bookmarks, bookmarkTags, lists, tags, type Bookmark } from "../db/schema.js";
import type { JobQueue } from "../queue.js";
import { badRequest, cleanTagName, newId, normaliseUrl, notFound, now } from "../util.js";

export interface BookmarkTagDto {
  id: string;
  name: string;
  attachedBy: "ai" | "human";
}

const assetUrl = (id: string | null) => (id ? `/api/v1/assets/${id}` : null);

function parseKeyPoints(raw: string | null): string[] {
  if (!raw) return [];
  try {
    const v = JSON.parse(raw);
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

export function serializeBookmark(
  b: Bookmark,
  bTags: BookmarkTagDto[],
  listIds: string[],
  opts: { includeContent?: boolean } = {},
) {
  const words = b.wordCount ?? 0;
  return {
    id: b.id,
    url: b.url,
    finalUrl: b.finalUrl,
    title: b.title,
    description: b.description,
    siteName: b.siteName ?? safeHost(b.finalUrl ?? b.url),
    author: b.author,
    publishedAt: b.publishedAt,
    imageUrl: assetUrl(b.imageAssetId),
    faviconUrl: assetUrl(b.faviconAssetId),
    summary: b.summary,
    keyPoints: parseKeyPoints(b.keyPoints),
    summaryModel: b.summaryModel,
    note: b.note,
    favourited: b.favourited,
    archived: b.archived,
    crawlStatus: b.crawlStatus,
    summaryStatus: b.summaryStatus,
    error: b.error,
    wordCount: words,
    readingMinutes: words ? Math.max(1, Math.round(words / 230)) : null,
    tags: bTags,
    listIds,
    createdAt: new Date(b.createdAt).toISOString(),
    updatedAt: new Date(b.updatedAt).toISOString(),
    lastReadAt: b.lastReadAt ? new Date(b.lastReadAt).toISOString() : null,
    ...(opts.includeContent ? { contentText: b.contentText } : {}),
  };
}
export type BookmarkDto = ReturnType<typeof serializeBookmark>;

function safeHost(url: string) {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return null;
  }
}

/** Loads tags and list memberships for many bookmarks in two queries. */
export function hydrate(db: DB, rows: Bookmark[], opts: { includeContent?: boolean } = {}): BookmarkDto[] {
  if (!rows.length) return [];
  const ids = rows.map((r) => r.id);
  const tagRows = db
    .select({ bookmarkId: bookmarkTags.bookmarkId, id: tags.id, name: tags.name, attachedBy: bookmarkTags.attachedBy })
    .from(bookmarkTags)
    .innerJoin(tags, eq(tags.id, bookmarkTags.tagId))
    .where(inArray(bookmarkTags.bookmarkId, ids))
    .orderBy(tags.name)
    .all();
  const listRows = db
    .select({ bookmarkId: bookmarkLists.bookmarkId, listId: bookmarkLists.listId })
    .from(bookmarkLists)
    .where(inArray(bookmarkLists.bookmarkId, ids))
    .all();
  const tagMap = new Map<string, BookmarkTagDto[]>();
  for (const t of tagRows) {
    const arr = tagMap.get(t.bookmarkId) ?? [];
    arr.push({ id: t.id, name: t.name, attachedBy: t.attachedBy });
    tagMap.set(t.bookmarkId, arr);
  }
  const listMap = new Map<string, string[]>();
  for (const l of listRows) {
    const arr = listMap.get(l.bookmarkId) ?? [];
    arr.push(l.listId);
    listMap.set(l.bookmarkId, arr);
  }
  return rows.map((r) => serializeBookmark(r, tagMap.get(r.id) ?? [], listMap.get(r.id) ?? [], opts));
}

export function getOwnedBookmark(db: DB, userId: string, id: string): Bookmark {
  const b = db
    .select()
    .from(bookmarks)
    .where(and(eq(bookmarks.id, id), eq(bookmarks.userId, userId)))
    .get();
  if (!b) notFound("Bookmark");
  return b;
}

export function getOwnedList(db: DB, userId: string, id: string) {
  const l = db
    .select()
    .from(lists)
    .where(and(eq(lists.id, id), eq(lists.userId, userId)))
    .get();
  if (!l) notFound("List");
  return l;
}

/** Finds or creates tags by name for the user. Returns tag ids in input order (deduplicated). */
export function ensureTags(db: DB, userId: string, names: string[]): string[] {
  const cleaned = [...new Set(names.map(cleanTagName).filter((n): n is string => !!n))];
  const ids: string[] = [];
  for (const name of cleaned) {
    const existing = db
      .select({ id: tags.id })
      .from(tags)
      .where(and(eq(tags.userId, userId), sql`${tags.name} = ${name} COLLATE NOCASE`))
      .get();
    if (existing) {
      ids.push(existing.id);
    } else {
      const id = newId();
      db.insert(tags).values({ id, userId, name, createdAt: now() }).run();
      ids.push(id);
    }
  }
  return ids;
}

export function attachTags(db: DB, bookmarkId: string, tagIds: string[], attachedBy: "ai" | "human") {
  for (const tagId of tagIds) {
    db.insert(bookmarkTags)
      .values({ bookmarkId, tagId, attachedBy })
      .onConflictDoUpdate({
        target: [bookmarkTags.bookmarkId, bookmarkTags.tagId],
        // A human confirming an AI tag promotes it; AI never demotes a human tag.
        set: attachedBy === "human" ? { attachedBy: "human" } : { attachedBy: sql`${bookmarkTags.attachedBy}` },
      })
      .run();
  }
}

export function touch(db: DB, bookmarkId: string) {
  db.update(bookmarks).set({ updatedAt: now() }).where(eq(bookmarks.id, bookmarkId)).run();
}

export interface CreateBookmarkInput {
  url: string;
  title?: string;
  note?: string;
  tags?: string[];
  listId?: string;
  favourited?: boolean;
  archived?: boolean;
  createdAt?: number;
}

/**
 * Saves a link and queues it for crawling. If the user already saved the same URL, returns the
 * existing bookmark with created=false instead of making a duplicate.
 */
export function createBookmark(
  db: DB,
  queue: JobQueue | null,
  userId: string,
  input: CreateBookmarkInput,
  opts: { priority?: number } = {},
): { bookmark: Bookmark; created: boolean } {
  const url = normaliseUrl(input.url);
  if (input.listId) getOwnedList(db, userId, input.listId);
  const existing = db
    .select()
    .from(bookmarks)
    .where(and(eq(bookmarks.userId, userId), eq(bookmarks.url, url)))
    .get();
  if (existing) return { bookmark: existing, created: false };

  const ts = input.createdAt ?? now();
  const id = newId();
  // better-sqlite3 has a single connection, so statements through `db` run inside this transaction.
  db.transaction(() => {
    db.insert(bookmarks)
      .values({
        id,
        userId,
        url,
        title: input.title?.trim() || null,
        note: input.note?.trim() || null,
        favourited: input.favourited ?? false,
        archived: input.archived ?? false,
        createdAt: ts,
        updatedAt: now(),
      })
      .run();
    if (input.tags?.length) attachTags(db, id, ensureTags(db, userId, input.tags), "human");
    if (input.listId) db.insert(bookmarkLists).values({ listId: input.listId, bookmarkId: id, addedAt: now() }).run();
  });
  queue?.enqueue("crawl", { bookmarkId: id }, { priority: opts.priority ?? 10 });
  return { bookmark: getOwnedBookmark(db, userId, id), created: true };
}

export interface ListFilters {
  userId: string;
  tagId?: string;
  listId?: string;
  favourited?: boolean;
  archived?: boolean;
  limit: number;
  cursor?: string;
}

/** Keyset pagination over (created_at DESC, id DESC). The cursor is "<createdAt>:<id>". */
export function listBookmarks(db: DB, f: ListFilters) {
  const conds = [eq(bookmarks.userId, f.userId)];
  if (f.favourited !== undefined) conds.push(eq(bookmarks.favourited, f.favourited));
  if (f.archived !== undefined) conds.push(eq(bookmarks.archived, f.archived));
  if (f.tagId)
    conds.push(
      sql`${bookmarks.id} IN (SELECT ${bookmarkTags.bookmarkId} FROM ${bookmarkTags} WHERE ${bookmarkTags.tagId} = ${f.tagId})`,
    );
  if (f.listId)
    conds.push(
      sql`${bookmarks.id} IN (SELECT ${bookmarkLists.bookmarkId} FROM ${bookmarkLists} WHERE ${bookmarkLists.listId} = ${f.listId})`,
    );
  if (f.cursor) {
    const sep = f.cursor.indexOf(":");
    const ts = Number(f.cursor.slice(0, sep));
    const id = f.cursor.slice(sep + 1);
    if (sep < 1 || !Number.isFinite(ts) || !id) badRequest("Invalid cursor");
    conds.push(or(lt(bookmarks.createdAt, ts), and(eq(bookmarks.createdAt, ts), lt(bookmarks.id, id)))!);
  }
  const rows = db
    .select()
    .from(bookmarks)
    .where(and(...conds))
    .orderBy(desc(bookmarks.createdAt), desc(bookmarks.id))
    .limit(f.limit + 1)
    .all();
  const page = rows.slice(0, f.limit);
  const last = page[page.length - 1];
  return {
    items: hydrate(db, page),
    nextCursor: rows.length > f.limit && last ? `${last.createdAt}:${last.id}` : null,
  };
}

/** Turns free text into a safe FTS5 query: every word must match, last word as a prefix. */
export function toFtsQuery(q: string): string | null {
  const words = q
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean)
    .slice(0, 12);
  if (!words.length) return null;
  return words.map((w, i) => `"${w}"${i === words.length - 1 ? "*" : ""}`).join(" ");
}

/** Full-text search, best matches first. The cursor is a plain offset. */
export function searchBookmarks(
  db: DB,
  sqlite: import("better-sqlite3").Database,
  f: ListFilters & { q: string },
) {
  const fts = toFtsQuery(f.q);
  if (!fts) return { items: [], nextCursor: null };
  const offset = f.cursor ? Number.parseInt(f.cursor, 10) || 0 : 0;
  const where: string[] = ["bookmarks_fts MATCH @fts", "b.user_id = @userId"];
  const params: Record<string, unknown> = { fts, userId: f.userId, limit: f.limit + 1, offset };
  if (f.favourited !== undefined) {
    where.push("b.favourited = @fav");
    params.fav = f.favourited ? 1 : 0;
  }
  if (f.archived !== undefined) {
    where.push("b.archived = @arch");
    params.arch = f.archived ? 1 : 0;
  }
  if (f.tagId) {
    where.push("b.id IN (SELECT bookmark_id FROM bookmark_tags WHERE tag_id = @tagId)");
    params.tagId = f.tagId;
  }
  if (f.listId) {
    where.push("b.id IN (SELECT bookmark_id FROM bookmark_lists WHERE list_id = @listId)");
    params.listId = f.listId;
  }
  // Weights: title 10, description 4, summary 6, note 6, content 1, url 2.
  const ids = sqlite
    .prepare(
      `SELECT b.id FROM bookmarks_fts JOIN bookmarks b ON b.rowid = bookmarks_fts.rowid
       WHERE ${where.join(" AND ")}
       ORDER BY bm25(bookmarks_fts, 10.0, 4.0, 6.0, 6.0, 1.0, 2.0)
       LIMIT @limit OFFSET @offset`,
    )
    .all(params)
    .map((r) => (r as { id: string }).id);
  const pageIds = ids.slice(0, f.limit);
  const rows = pageIds.length ? db.select().from(bookmarks).where(inArray(bookmarks.id, pageIds)).all() : [];
  const byId = new Map(rows.map((r) => [r.id, r]));
  const ordered = pageIds.map((id) => byId.get(id)).filter((r): r is Bookmark => !!r);
  return {
    items: hydrate(db, ordered),
    nextCursor: ids.length > f.limit ? String(offset + f.limit) : null,
  };
}
