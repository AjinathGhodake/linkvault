import fs from "node:fs/promises";
import path from "node:path";
import { and, eq, inArray, sql } from "drizzle-orm";
import { Hono } from "hono";
import { z } from "zod";
import type { AuthVars } from "../auth.js";
import type { AppContext } from "../context.js";
import { assets, bookmarkLists, bookmarks, bookmarkTags, tags } from "../db/schema.js";
import {
  attachTags,
  createBookmark,
  ensureTags,
  getOwnedBookmark,
  getOwnedList,
  hydrate,
  listBookmarks,
  searchBookmarks,
  touch,
} from "../services/bookmarks.js";
import { now } from "../util.js";
import { parseBody, parseQuery } from "./validate.js";

const boolParam = z
  .enum(["true", "false", "1", "0"])
  .optional()
  .transform((v) => (v === undefined ? undefined : v === "true" || v === "1"));

const listQuery = z.object({
  q: z.string().max(500).optional(),
  tagId: z.string().optional(),
  listId: z.string().optional(),
  favourited: boolParam,
  archived: boolParam,
  limit: z.coerce.number().int().min(1).max(100).default(30),
  cursor: z.string().optional(),
});

const createSchema = z.object({
  url: z.string().min(1).max(4000),
  title: z.string().max(500).optional(),
  note: z.string().max(20000).optional(),
  tags: z.array(z.string().max(60)).max(30).optional(),
  listId: z.string().optional(),
});

const updateSchema = z.object({
  title: z.string().max(500).nullable().optional(),
  note: z.string().max(20000).nullable().optional(),
  favourited: z.boolean().optional(),
  archived: z.boolean().optional(),
});

const tagsSchema = z.object({
  add: z.array(z.string().max(60)).max(30).default([]),
  remove: z.array(z.string()).max(30).default([]),
});

export function bookmarkRoutes(ctx: AppContext) {
  const r = new Hono<{ Variables: AuthVars }>();
  const { db, sqlite, queue } = ctx;
  const one = (id: string) => hydrate(db, [db.select().from(bookmarks).where(eq(bookmarks.id, id)).get()!], { includeContent: true })[0]!;

  r.get("/", (c) => {
    const q = parseQuery(c, listQuery);
    const filters = { ...q, userId: c.get("user").id };
    return c.json(q.q?.trim() ? searchBookmarks(db, sqlite, { ...filters, q: q.q }) : listBookmarks(db, filters));
  });

  r.post("/", async (c) => {
    const body = await parseBody(c, createSchema);
    const { bookmark, created } = createBookmark(db, queue, c.get("user").id, body);
    if (created) ctx.worker?.nudge();
    return c.json({ bookmark: one(bookmark.id), alreadyExists: !created }, created ? 201 : 200);
  });

  r.get("/:id", (c) => {
    const b = getOwnedBookmark(db, c.get("user").id, c.req.param("id"));
    return c.json({ bookmark: one(b.id) });
  });

  r.patch("/:id", async (c) => {
    const b = getOwnedBookmark(db, c.get("user").id, c.req.param("id"));
    const body = await parseBody(c, updateSchema);
    const set: Partial<typeof bookmarks.$inferInsert> = { updatedAt: now() };
    if (body.title !== undefined) set.title = body.title?.trim() || null;
    if (body.note !== undefined) set.note = body.note?.trim() || null;
    if (body.favourited !== undefined) set.favourited = body.favourited;
    if (body.archived !== undefined) set.archived = body.archived;
    db.update(bookmarks).set(set).where(eq(bookmarks.id, b.id)).run();
    return c.json({ bookmark: one(b.id) });
  });

  r.delete("/:id", async (c) => {
    const b = getOwnedBookmark(db, c.get("user").id, c.req.param("id"));
    const files = db.select({ id: assets.id }).from(assets).where(eq(assets.bookmarkId, b.id)).all();
    db.delete(bookmarks).where(eq(bookmarks.id, b.id)).run();
    await Promise.all(files.map((f) => fs.rm(path.join(ctx.config.assetsDir, f.id), { force: true })));
    return c.json({ ok: true });
  });

  /** The user opened the link. Reading is not an edit, so updatedAt stays as it is. */
  r.post("/:id/read", (c) => {
    const b = getOwnedBookmark(db, c.get("user").id, c.req.param("id"));
    db.update(bookmarks).set({ lastReadAt: now() }).where(eq(bookmarks.id, b.id)).run();
    return c.json({ bookmark: one(b.id) });
  });

  /** Re-crawl the page and regenerate the summary. */
  r.post("/:id/refresh", (c) => {
    const b = getOwnedBookmark(db, c.get("user").id, c.req.param("id"));
    db.update(bookmarks)
      .set({ crawlStatus: "pending", summaryStatus: "pending", error: null, updatedAt: now() })
      .where(eq(bookmarks.id, b.id))
      .run();
    queue.enqueue("crawl", { bookmarkId: b.id }, { priority: 10 });
    ctx.worker?.nudge();
    return c.json({ bookmark: one(b.id) });
  });

  /** Regenerate only the summary and AI tags (e.g. after switching AI provider). */
  r.post("/:id/summarize", (c) => {
    const b = getOwnedBookmark(db, c.get("user").id, c.req.param("id"));
    db.update(bookmarks).set({ summaryStatus: "pending", updatedAt: now() }).where(eq(bookmarks.id, b.id)).run();
    queue.enqueue("summarize", { bookmarkId: b.id }, { priority: 10 });
    ctx.worker?.nudge();
    return c.json({ bookmark: one(b.id) });
  });

  /** Add tags by name and/or remove tags by id or name. */
  r.post("/:id/tags", async (c) => {
    const userId = c.get("user").id;
    const b = getOwnedBookmark(db, userId, c.req.param("id"));
    const body = await parseBody(c, tagsSchema);
    db.transaction(() => {
      if (body.add.length) attachTags(db, b.id, ensureTags(db, userId, body.add), "human");
      if (body.remove.length) {
        const ids = db
          .select({ id: tags.id })
          .from(tags)
          .where(
            and(
              eq(tags.userId, userId),
              sql`(${inArray(tags.id, body.remove)} OR ${inArray(sql`lower(${tags.name})`, body.remove.map((x) => x.toLowerCase()))})`,
            ),
          )
          .all()
          .map((t) => t.id);
        if (ids.length)
          db.delete(bookmarkTags)
            .where(and(eq(bookmarkTags.bookmarkId, b.id), inArray(bookmarkTags.tagId, ids)))
            .run();
      }
      touch(db, b.id);
    });
    return c.json({ bookmark: one(b.id) });
  });

  /** Replace the set of lists this bookmark belongs to. */
  r.put("/:id/lists", async (c) => {
    const userId = c.get("user").id;
    const b = getOwnedBookmark(db, userId, c.req.param("id"));
    const body = await parseBody(c, z.object({ listIds: z.array(z.string()).max(100) }));
    body.listIds.forEach((id) => getOwnedList(db, userId, id));
    db.transaction(() => {
      db.delete(bookmarkLists).where(eq(bookmarkLists.bookmarkId, b.id)).run();
      for (const listId of new Set(body.listIds)) {
        db.insert(bookmarkLists).values({ listId, bookmarkId: b.id, addedAt: now() }).run();
      }
      touch(db, b.id);
    });
    return c.json({ bookmark: one(b.id) });
  });

  return r;
}
