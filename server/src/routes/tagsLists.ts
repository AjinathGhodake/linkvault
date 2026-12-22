import { and, asc, eq, sql } from "drizzle-orm";
import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { z } from "zod";
import type { AuthVars } from "../auth.js";
import type { AppContext } from "../context.js";
import { bookmarkLists, bookmarkTags, lists, tags } from "../db/schema.js";
import { getOwnedBookmark, getOwnedList } from "../services/bookmarks.js";
import { cleanTagName, newId, notFound, now } from "../util.js";
import { parseBody } from "./validate.js";

export function tagRoutes(ctx: AppContext) {
  const r = new Hono<{ Variables: AuthVars }>();
  const { db } = ctx;

  r.get("/", (c) => {
    const rows = db
      .select({
        id: tags.id,
        name: tags.name,
        count: sql<number>`(SELECT COUNT(*) FROM ${bookmarkTags} WHERE ${bookmarkTags.tagId} = ${tags.id})`,
        aiCount: sql<number>`(SELECT COUNT(*) FROM ${bookmarkTags} WHERE ${bookmarkTags.tagId} = ${tags.id} AND ${bookmarkTags.attachedBy} = 'ai')`,
      })
      .from(tags)
      .where(eq(tags.userId, c.get("user").id))
      .orderBy(asc(tags.name))
      .all();
    return c.json({ items: rows });
  });

  /** Rename a tag. Renaming onto an existing tag merges the two. */
  r.patch("/:id", async (c) => {
    const userId = c.get("user").id;
    const tag = db.select().from(tags).where(and(eq(tags.id, c.req.param("id")), eq(tags.userId, userId))).get();
    if (!tag) notFound("Tag");
    const body = await parseBody(c, z.object({ name: z.string().max(60) }));
    const name = cleanTagName(body.name);
    if (!name) throw new HTTPException(400, { message: "Tag name is empty" });
    const target = db
      .select()
      .from(tags)
      .where(and(eq(tags.userId, userId), sql`${tags.name} = ${name} COLLATE NOCASE`))
      .get();
    db.transaction(() => {
      if (target && target.id !== tag.id) {
        db.run(sql`INSERT OR IGNORE INTO bookmark_tags (bookmark_id, tag_id, attached_by)
                   SELECT bookmark_id, ${target.id}, attached_by FROM bookmark_tags WHERE tag_id = ${tag.id}`);
        db.delete(tags).where(eq(tags.id, tag.id)).run();
      } else {
        db.update(tags).set({ name }).where(eq(tags.id, tag.id)).run();
      }
    });
    return c.json({ tag: { id: target?.id ?? tag.id, name } });
  });

  r.delete("/:id", (c) => {
    const res = db
      .delete(tags)
      .where(and(eq(tags.id, c.req.param("id")), eq(tags.userId, c.get("user").id)))
      .run();
    if (!res.changes) notFound("Tag");
    return c.json({ ok: true });
  });

  return r;
}

const listSchema = z.object({
  name: z.string().trim().min(1).max(100),
  icon: z.string().max(8).optional(),
});

export function listRoutes(ctx: AppContext) {
  const r = new Hono<{ Variables: AuthVars }>();
  const { db } = ctx;

  r.get("/", (c) => {
    const rows = db
      .select({
        id: lists.id,
        name: lists.name,
        icon: lists.icon,
        createdAt: lists.createdAt,
        count: sql<number>`(SELECT COUNT(*) FROM ${bookmarkLists} WHERE ${bookmarkLists.listId} = ${lists.id})`,
      })
      .from(lists)
      .where(eq(lists.userId, c.get("user").id))
      .orderBy(asc(lists.name))
      .all();
    return c.json({ items: rows.map((l) => ({ ...l, createdAt: new Date(l.createdAt).toISOString() })) });
  });

  r.post("/", async (c) => {
    const body = await parseBody(c, listSchema);
    const list = { id: newId(), userId: c.get("user").id, name: body.name, icon: body.icon || "📁", createdAt: now() };
    db.insert(lists).values(list).run();
    return c.json({ list: { id: list.id, name: list.name, icon: list.icon, count: 0, createdAt: new Date(list.createdAt).toISOString() } }, 201);
  });

  r.patch("/:id", async (c) => {
    const list = getOwnedList(db, c.get("user").id, c.req.param("id"));
    const body = await parseBody(c, listSchema.partial());
    db.update(lists)
      .set({ ...(body.name ? { name: body.name } : {}), ...(body.icon ? { icon: body.icon } : {}) })
      .where(eq(lists.id, list.id))
      .run();
    return c.json({ list: db.select().from(lists).where(eq(lists.id, list.id)).get() });
  });

  r.delete("/:id", (c) => {
    const list = getOwnedList(db, c.get("user").id, c.req.param("id"));
    db.delete(lists).where(eq(lists.id, list.id)).run();
    return c.json({ ok: true });
  });

  r.post("/:id/bookmarks/:bookmarkId", (c) => {
    const userId = c.get("user").id;
    const list = getOwnedList(db, userId, c.req.param("id"));
    const b = getOwnedBookmark(db, userId, c.req.param("bookmarkId"));
    db.insert(bookmarkLists).values({ listId: list.id, bookmarkId: b.id, addedAt: now() }).onConflictDoNothing().run();
    return c.json({ ok: true });
  });

  r.delete("/:id/bookmarks/:bookmarkId", (c) => {
    const userId = c.get("user").id;
    const list = getOwnedList(db, userId, c.req.param("id"));
    db.delete(bookmarkLists)
      .where(and(eq(bookmarkLists.listId, list.id), eq(bookmarkLists.bookmarkId, c.req.param("bookmarkId"))))
      .run();
    return c.json({ ok: true });
  });

  return r;
}
