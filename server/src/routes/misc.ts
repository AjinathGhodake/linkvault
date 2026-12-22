import fs from "node:fs/promises";
import path from "node:path";
import { asc, eq, inArray } from "drizzle-orm";
import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import type { AuthVars } from "../auth.js";
import type { AppContext } from "../context.js";
import { assets, bookmarks } from "../db/schema.js";
import { parseImport } from "../importers/index.js";
import { createBookmark, hydrate } from "../services/bookmarks.js";

const MAX_IMPORT_BYTES = 20 * 1024 * 1024;

/** Import from a browser/Karakeep export, and export everything as JSON. */
export function importExportRoutes(ctx: AppContext) {
  const r = new Hono<{ Variables: AuthVars }>();
  const { db, queue } = ctx;

  // Accepts either multipart form-data with a "file" field, or the raw file as the request body.
  r.post("/import", async (c) => {
    const len = Number(c.req.header("content-length") ?? 0);
    if (len > MAX_IMPORT_BYTES) throw new HTTPException(413, { message: "Import file is larger than 20 MB" });
    let text: string;
    if ((c.req.header("content-type") ?? "").includes("multipart/form-data")) {
      const form = await c.req.formData();
      const file = form.get("file");
      if (!file || typeof file === "string") throw new HTTPException(400, { message: 'Send the export as a "file" field' });
      text = await file.text();
    } else {
      text = await c.req.text();
    }
    if (!text.trim()) throw new HTTPException(400, { message: "The import file is empty" });

    let parsed;
    try {
      parsed = parseImport(text);
    } catch (err) {
      throw new HTTPException(400, { message: `Could not read the import file: ${(err as Error).message}` });
    }
    const userId = c.get("user").id;
    let imported = 0;
    let skipped = 0;
    let invalid = 0;
    for (const item of parsed.items) {
      try {
        // Priority 0 so links you add by hand jump ahead of a big import.
        const res = createBookmark(db, queue, userId, item, { priority: 0 });
        if (res.created) imported++;
        else skipped++;
      } catch {
        invalid++;
      }
    }
    ctx.worker?.nudge();
    return c.json({ format: parsed.format, found: parsed.items.length, imported, skipped, invalid });
  });

  r.get("/export", (c) => {
    const rows = db.select().from(bookmarks).where(eq(bookmarks.userId, c.get("user").id)).orderBy(asc(bookmarks.createdAt)).all();
    const items = hydrate(db, rows, { includeContent: false }).map((b) => ({
      url: b.url,
      title: b.title,
      note: b.note,
      summary: b.summary,
      keyPoints: b.keyPoints,
      tags: b.tags.map((t) => t.name),
      favourited: b.favourited,
      archived: b.archived,
      createdAt: b.createdAt,
    }));
    c.header("content-disposition", `attachment; filename="linkvault-export-${new Date().toISOString().slice(0, 10)}.json"`);
    return c.json({ version: 1, exportedAt: new Date().toISOString(), bookmarks: items });
  });

  return r;
}

/**
 * Serves downloaded banner images and favicons. Asset ids are random UUIDs, so they are served
 * without auth to keep <img> tags simple (same model as an unguessable share link).
 */
export function assetRoutes(ctx: AppContext) {
  const r = new Hono();
  r.get("/:id", async (c) => {
    const id = c.req.param("id");
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw new HTTPException(404, { message: "Asset not found" });
    const asset = ctx.db.select().from(assets).where(inArray(assets.id, [id])).get();
    if (!asset) throw new HTTPException(404, { message: "Asset not found" });
    let data: Buffer;
    try {
      data = await fs.readFile(path.join(ctx.config.assetsDir, asset.id));
    } catch {
      throw new HTTPException(404, { message: "Asset file missing" });
    }
    const type = asset.contentType === "image/svg+xml" ? "image/svg+xml" : asset.contentType;
    return c.body(new Uint8Array(data), 200, {
      "content-type": type,
      "cache-control": "private, max-age=31536000, immutable",
      // SVGs can carry scripts; never let them run in our origin.
      "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; sandbox",
      "x-content-type-options": "nosniff",
    });
  });
  return r;
}
