import fs from "node:fs/promises";
import path from "node:path";
import { and, eq, inArray, sql } from "drizzle-orm";
import type { Config } from "../config.js";
import type { DB } from "../db/index.js";
import { assets, bookmarks, bookmarkTags, tags, type Bookmark } from "../db/schema.js";
import { decodeHtml, FetchError, safeFetch, type FetchOptions } from "../crawler/fetch.js";
import { extractPage } from "../crawler/extract.js";
import { readReel, reelUrl } from "../media/reel.js";
import { readTweet, tweetUrl } from "../media/tweet.js";
import { AiError, type Summarizer } from "../ai/types.js";
import { attachTags, ensureTags } from "../services/bookmarks.js";
import { PermanentJobError, type ClaimedJob, type JobHandler, type JobQueue, type JobType } from "../queue.js";
import { newId, now } from "../util.js";

interface Deps {
  config: Config;
  db: DB;
  queue: JobQueue;
  summarizer: Summarizer;
}

// Formats Flutter can decode on every platform (no SVG/AVIF).
const IMAGE_TYPES = /^image\/(png|jpe?g|gif|webp|bmp|x-icon|vnd\.microsoft\.icon)$/;

function loadBookmark(db: DB, id: string): Bookmark {
  const b = db.select().from(bookmarks).where(eq(bookmarks.id, id)).get();
  if (!b) throw new PermanentJobError("Bookmark no longer exists");
  return b;
}

const isLastAttempt = (job: ClaimedJob, err: unknown) =>
  job.attempts >= job.maxAttempts ||
  err instanceof PermanentJobError ||
  (err instanceof FetchError && err.permanent) ||
  (err instanceof AiError && err.permanent);

async function saveImage(deps: Deps, b: Bookmark, url: string, kind: "banner" | "favicon"): Promise<string | null> {
  const opts: FetchOptions = {
    timeoutMs: 10_000,
    maxBytes: kind === "favicon" ? 512 * 1024 : 5 * 1024 * 1024,
    userAgent: deps.config.CRAWLER_USER_AGENT,
    blockPrivateIps: deps.config.CRAWLER_BLOCK_PRIVATE_IPS,
    accept: "image/avif,image/webp,image/png,image/*;q=0.8,*/*;q=0.5",
  };
  try {
    const res = await safeFetch(url, opts);
    const type = res.contentType.split(";")[0]!.trim();
    if (!IMAGE_TYPES.test(type) || res.body.length < 64) return null;
    const id = newId();
    await fs.mkdir(deps.config.assetsDir, { recursive: true });
    await fs.writeFile(path.join(deps.config.assetsDir, id), res.body);
    deps.db
      .insert(assets)
      .values({ id, userId: b.userId, bookmarkId: b.id, kind, contentType: type, size: res.body.length, createdAt: now() })
      .run();
    return id;
  } catch {
    return null; // images are nice-to-have; never fail the crawl over them
  }
}

async function removeAssets(deps: Deps, ids: Array<string | null>) {
  const real = ids.filter((x): x is string => !!x);
  if (!real.length) return;
  deps.db.delete(assets).where(inArray(assets.id, real)).run();
  await Promise.all(real.map((id) => fs.rm(path.join(deps.config.assetsDir, id), { force: true })));
}

export function createCrawlHandler(deps: Deps): JobHandler {
  return async (job) => {
    const b = loadBookmark(deps.db, job.payload.bookmarkId);
    try {
      let update: Partial<Bookmark>;
      let imageUrl: string | null = null;
      let faviconUrl: string | null = null;
      const reel = deps.config.REEL_TRANSCRIBE ? reelUrl(b.url) : null;
      const tweet = tweetUrl(b.url);
      if (tweet) {
        const t = await readTweet(tweet, deps.config.X_OEMBED_URL, {
          timeoutMs: deps.config.CRAWLER_TIMEOUT_MS,
          maxBytes: deps.config.CRAWLER_MAX_BYTES,
          userAgent: deps.config.CRAWLER_USER_AGENT,
          blockPrivateIps: deps.config.CRAWLER_BLOCK_PRIVATE_IPS,
        });
        const headline = t.text?.split("\n")[0]?.trim().slice(0, 120) || (t.author ? `Post by ${t.author}` : null);
        // "X", "… on X: …" and "… / X" are what browsers and earlier crawls call these pages.
        const generic = !b.title || /^X$| on X($|: )| \/ X$/.test(b.title);
        update = {
          finalUrl: tweet,
          title: generic ? headline : b.title,
          description: t.text,
          siteName: "X",
          author: t.author,
          contentText: t.text,
          wordCount: t.text ? t.text.split(/\s+/).length : 0,
        };
      } else if (reel) {
        const r = await readReel(reel, { python: deps.config.REEL_PYTHON, timeoutMs: deps.config.REEL_TIMEOUT_MS });
        const content = [r.caption, r.transcript && `Spoken in the video:\n${r.transcript}`].filter(Boolean).join("\n\n");
        const headline = r.caption?.split("\n")[0]?.trim().slice(0, 120) || (r.uploader ? `Reel by ${r.uploader}` : null);
        imageUrl = r.thumbnail;
        update = {
          finalUrl: reel,
          // "Instagram" is what an earlier crawl of the login page left behind.
          title: b.title && b.title !== "Instagram" ? b.title : headline,
          description: r.caption,
          siteName: "Instagram",
          author: r.uploader,
          contentText: content || null,
          wordCount: content.split(/\s+/).filter(Boolean).length,
        };
      } else {
        const res = await safeFetch(b.url, {
          timeoutMs: deps.config.CRAWLER_TIMEOUT_MS,
          maxBytes: deps.config.CRAWLER_MAX_BYTES,
          userAgent: deps.config.CRAWLER_USER_AGENT,
          blockPrivateIps: deps.config.CRAWLER_BLOCK_PRIVATE_IPS,
        });
        const isHtml = res.contentType.includes("html") || res.contentType.includes("xml") || res.contentType === "";
        if (isHtml) {
          const page = extractPage(decodeHtml(res.body, res.contentType), res.finalUrl);
          imageUrl = page.imageUrl;
          faviconUrl = page.faviconUrl;
          update = {
            finalUrl: res.finalUrl,
            // Keep a title the user typed; otherwise use the page's.
            title: b.title ?? page.title,
            description: page.description,
            siteName: page.siteName,
            author: page.author,
            publishedAt: page.publishedAt,
            contentText: page.contentText,
            wordCount: page.wordCount,
          };
        } else {
          // PDFs, images, etc.: keep metadata only for now.
          const file = decodeURIComponent(new URL(res.finalUrl).pathname.split("/").pop() || "") || null;
          update = { finalUrl: res.finalUrl, title: b.title ?? file, description: `${res.contentType.split(";")[0]} file` };
        }
      }

      let imageAssetId: string | null = null;
      let faviconAssetId: string | null = null;
      if (deps.config.CRAWLER_DOWNLOAD_IMAGES) {
        [imageAssetId, faviconAssetId] = await Promise.all([
          imageUrl ? saveImage(deps, b, imageUrl, "banner") : Promise.resolve(null),
          faviconUrl ? saveImage(deps, b, faviconUrl, "favicon") : Promise.resolve(null),
        ]);
        await removeAssets(deps, [
          imageAssetId ? b.imageAssetId : null,
          faviconAssetId ? b.faviconAssetId : null,
        ]);
      }

      deps.db
        .update(bookmarks)
        .set({
          ...update,
          imageAssetId: imageAssetId ?? b.imageAssetId,
          faviconAssetId: faviconAssetId ?? b.faviconAssetId,
          crawlStatus: "success",
          summaryStatus: "pending",
          error: null,
          updatedAt: now(),
        })
        .where(eq(bookmarks.id, b.id))
        .run();
      deps.queue.enqueue("summarize", { bookmarkId: b.id }, { priority: job.type === "crawl" ? 5 : 0 });
    } catch (err) {
      if (isLastAttempt(job, err)) {
        deps.db
          .update(bookmarks)
          .set({
            crawlStatus: "failed",
            error: (err as Error).message,
            updatedAt: now(),
          })
          .where(eq(bookmarks.id, b.id))
          .run();
        // Still try to summarise from whatever we know (title/URL) so the card isn't empty forever.
        deps.queue.enqueue("summarize", { bookmarkId: b.id });
      }
      if (err instanceof FetchError && err.permanent) throw new PermanentJobError(err.message);
      throw err;
    }
  };
}

export function createSummarizeHandler(deps: Deps): JobHandler {
  return async (job) => {
    const b = loadBookmark(deps.db, job.payload.bookmarkId);
    const hasText = !!(b.contentText?.trim() || b.description?.trim());
    if (!hasText && !b.title) {
      deps.db.update(bookmarks).set({ summaryStatus: "skipped", updatedAt: now() }).where(eq(bookmarks.id, b.id)).run();
      return;
    }
    const existingTags = deps.db
      .select({ name: tags.name })
      .from(tags)
      .where(eq(tags.userId, b.userId))
      .orderBy(sql`(SELECT COUNT(*) FROM bookmark_tags bt WHERE bt.tag_id = ${tags.id}) DESC`)
      .limit(60)
      .all()
      .map((t) => t.name);
    try {
      const result = await deps.summarizer.summarize({
        url: b.finalUrl ?? b.url,
        title: b.title,
        siteName: b.siteName,
        description: b.description,
        content: b.contentText,
        existingTags,
      });
      deps.db.transaction(() => {
        // Replace previous AI tags; keep anything a human added or confirmed.
        deps.db
          .delete(bookmarkTags)
          .where(and(eq(bookmarkTags.bookmarkId, b.id), eq(bookmarkTags.attachedBy, "ai")))
          .run();
        if (result.tags.length) attachTags(deps.db, b.id, ensureTags(deps.db, b.userId, result.tags), "ai");
        deps.db
          .update(bookmarks)
          .set({
            summary: result.summary,
            keyPoints: JSON.stringify(result.keyPoints),
            summaryModel: result.model,
            summaryStatus: "success",
            updatedAt: now(),
          })
          .where(eq(bookmarks.id, b.id))
          .run();
      });
    } catch (err) {
      if (isLastAttempt(job, err)) {
        deps.db
          .update(bookmarks)
          .set({ summaryStatus: "failed", error: `Summary failed: ${(err as Error).message}`, updatedAt: now() })
          .where(eq(bookmarks.id, b.id))
          .run();
      }
      if (err instanceof AiError && err.permanent) throw new PermanentJobError(err.message);
      throw err;
    }
  };
}

export function createHandlers(deps: Deps): Record<JobType, JobHandler> {
  return { crawl: createCrawlHandler(deps), summarize: createSummarizeHandler(deps) };
}
