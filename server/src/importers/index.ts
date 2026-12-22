import { JSDOM } from "jsdom";

export interface ImportedBookmark {
  url: string;
  title?: string;
  note?: string;
  tags: string[];
  createdAt?: number;
  archived?: boolean;
  favourited?: boolean;
}

/** Accepts seconds, milliseconds or ISO strings. */
function toMillis(v: unknown): number | undefined {
  if (typeof v === "number" && Number.isFinite(v) && v > 0) return v < 1e12 ? v * 1000 : v;
  if (typeof v === "string" && v.trim()) {
    if (/^\d+$/.test(v.trim())) return toMillis(Number(v));
    const t = Date.parse(v);
    return Number.isNaN(t) ? undefined : t;
  }
  return undefined;
}

/**
 * Netscape bookmark HTML: what Chrome, Firefox, Safari, Pocket, Raindrop and Karakeep all export.
 * Folder names become tags, as does the TAGS attribute.
 */
export function parseNetscape(html: string): ImportedBookmark[] {
  const doc = new JSDOM(html).window.document;
  const out: ImportedBookmark[] = [];
  for (const a of doc.querySelectorAll("a[href]")) {
    const href = a.getAttribute("href") ?? "";
    if (!/^https?:\/\//i.test(href)) continue;
    const folders: string[] = [];
    // Walk up: <DT><H3>Folder</H3><DL> ... <DT><A>
    let dl: Element | null = a.closest("dl");
    while (dl) {
      const h3 = dl.previousElementSibling?.tagName === "H3" ? dl.previousElementSibling : dl.parentElement?.querySelector(":scope > h3");
      const name = h3?.textContent?.trim();
      if (name && !/^(bookmarks( bar| toolbar| menu)?|other bookmarks|favorites bar|mobile bookmarks)$/i.test(name)) folders.unshift(name);
      dl = dl.parentElement?.closest("dl") ?? null;
    }
    const tagAttr = (a.getAttribute("tags") ?? "").split(",").map((t) => t.trim()).filter(Boolean);
    const dd = a.parentElement?.nextElementSibling;
    const note = dd?.tagName === "DD" ? dd.textContent?.trim() : undefined;
    out.push({
      url: href,
      title: a.textContent?.trim() || undefined,
      note: note || undefined,
      tags: [...new Set([...folders, ...tagAttr])],
      createdAt: toMillis(a.getAttribute("add_date")),
    });
  }
  return out;
}

/**
 * JSON exports. Handles Karakeep's export ({bookmarks:[{content:{type:"link",url}, title, tags, note, createdAt, archived, favourited}]}),
 * Omnivore-style arrays ([{url, title, labels}]) and generic [{url, title, tags}] lists.
 */
export function parseJsonExport(text: string): ImportedBookmark[] {
  const data = JSON.parse(text) as unknown;
  const items: unknown[] = Array.isArray(data)
    ? data
    : Array.isArray((data as { bookmarks?: unknown[] })?.bookmarks)
      ? (data as { bookmarks: unknown[] }).bookmarks
      : [];
  const out: ImportedBookmark[] = [];
  for (const raw of items) {
    const it = raw as Record<string, unknown>;
    const content = it.content as Record<string, unknown> | undefined;
    const url = (content?.url ?? it.url ?? it.link ?? it.href) as unknown;
    if (typeof url !== "string" || !/^https?:\/\//i.test(url)) continue; // notes/images aren't links
    const rawTags = (it.tags ?? it.labels ?? []) as unknown[];
    const tags = (Array.isArray(rawTags) ? rawTags : [])
      .map((t) => (typeof t === "string" ? t : typeof (t as { name?: unknown })?.name === "string" ? (t as { name: string }).name : null))
      .filter((t): t is string => !!t);
    out.push({
      url,
      title: typeof it.title === "string" ? it.title : undefined,
      note: typeof it.note === "string" ? it.note : undefined,
      tags,
      createdAt: toMillis(it.createdAt ?? it.savedAt ?? it.created_at ?? it.time_added),
      archived: it.archived === true || it.state === "Archived",
      favourited: it.favourited === true || it.favorite === true,
    });
  }
  return out;
}

/** One URL per line (anything else on the line is ignored). */
export function parseUrlList(text: string): ImportedBookmark[] {
  return text
    .split(/\r?\n/)
    .map((l) => /https?:\/\/\S+/i.exec(l)?.[0])
    .filter((u): u is string => !!u)
    .map((url) => ({ url, tags: [] }));
}

export function parseImport(text: string): { format: string; items: ImportedBookmark[] } {
  const head = text.trimStart().slice(0, 500);
  if (head.startsWith("{") || head.startsWith("[")) return { format: "json", items: parseJsonExport(text) };
  if (/<!DOCTYPE NETSCAPE-Bookmark-file|<DL|<A\s/i.test(head) || /<a\s+href=/i.test(text.slice(0, 20000)))
    return { format: "netscape", items: parseNetscape(text) };
  return { format: "text", items: parseUrlList(text) };
}
