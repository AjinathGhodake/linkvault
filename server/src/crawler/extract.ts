import { Readability } from "@mozilla/readability";
import { JSDOM, VirtualConsole } from "jsdom";

export interface ExtractedPage {
  title: string | null;
  description: string | null;
  siteName: string | null;
  author: string | null;
  publishedAt: string | null;
  imageUrl: string | null;
  faviconUrl: string | null;
  contentText: string | null;
  wordCount: number;
}

const BLOCK_TAGS = new Set([
  "P", "DIV", "SECTION", "ARTICLE", "H1", "H2", "H3", "H4", "H5", "H6", "LI", "BLOCKQUOTE", "PRE", "TR", "FIGCAPTION", "DT", "DD",
]);

/** Converts Readability's article HTML to plain text with paragraph breaks preserved. */
function htmlToText(dom: JSDOM, html: string): string {
  const container = dom.window.document.createElement("div");
  container.innerHTML = html;
  const out: string[] = [];
  let line = "";
  const flush = () => {
    const t = line.replace(/[ \t\u00a0]+/g, " ").trim();
    if (t) out.push(t);
    line = "";
  };
  const walk = (node: Node) => {
    if (node.nodeType === 3) {
      line += node.textContent ?? "";
      return;
    }
    if (node.nodeType !== 1) return;
    const el = node as Element;
    if (el.tagName === "BR") {
      flush();
      return;
    }
    const block = BLOCK_TAGS.has(el.tagName);
    if (block) flush();
    if (el.tagName === "LI") line += "• ";
    el.childNodes.forEach(walk);
    if (block) flush();
  };
  walk(container);
  flush();
  return out.join("\n\n");
}

function meta(doc: Document, ...keys: string[]): string | null {
  for (const key of keys) {
    const el =
      doc.querySelector(`meta[property="${key}"]`) ??
      doc.querySelector(`meta[name="${key}"]`) ??
      doc.querySelector(`meta[itemprop="${key}"]`);
    const v = el?.getAttribute("content")?.trim();
    if (v) return v;
  }
  return null;
}

function absolute(url: string | null | undefined, base: string): string | null {
  if (!url) return null;
  try {
    const u = new URL(url, base);
    return u.protocol === "http:" || u.protocol === "https:" ? u.toString() : null;
  } catch {
    return null;
  }
}

function pickFavicon(doc: Document, base: string): string {
  const links = [...doc.querySelectorAll('link[rel~="icon"], link[rel="apple-touch-icon"], link[rel="shortcut icon"]')];
  // Prefer PNG/apple-touch icons (better quality, decodable everywhere) over .ico.
  const ranked = links
    .map((l) => ({ href: absolute(l.getAttribute("href"), base), rel: l.getAttribute("rel") ?? "", sizes: l.getAttribute("sizes") ?? "" }))
    .filter((l): l is { href: string; rel: string; sizes: string } => !!l.href)
    .sort((a, b) => score(b) - score(a));
  return ranked[0]?.href ?? new URL("/favicon.ico", base).toString();

  function score(l: { href: string; rel: string; sizes: string }) {
    let s = 0;
    if (l.rel.includes("apple-touch-icon")) s += 3;
    if (/\.png(\?|$)/i.test(l.href)) s += 2;
    if (/\.svg(\?|$)/i.test(l.href)) s -= 1;
    const size = Number(l.sizes.split("x")[0]);
    if (size >= 64) s += 1;
    return s;
  }
}

const clean = (s: string | null | undefined, max = 500) => {
  const t = s?.replace(/\s+/g, " ").trim();
  return t ? t.slice(0, max) : null;
};

export function extractPage(html: string, url: string): ExtractedPage {
  const virtualConsole = new VirtualConsole(); // silence CSS/script parse noise
  const dom = new JSDOM(html, { url, virtualConsole });
  const doc = dom.window.document;

  const ldAuthor = (() => {
    for (const s of doc.querySelectorAll('script[type="application/ld+json"]')) {
      try {
        const data = JSON.parse(s.textContent ?? "");
        const items = Array.isArray(data) ? data : [data];
        for (const item of items) {
          const a = item?.author;
          const name = Array.isArray(a) ? a[0]?.name : typeof a === "string" ? a : a?.name;
          if (typeof name === "string") return name;
        }
      } catch {
        /* ignore malformed JSON-LD */
      }
    }
    return null;
  })();

  const title = clean(meta(doc, "og:title", "twitter:title") ?? doc.querySelector("title")?.textContent, 300);
  const description = clean(meta(doc, "og:description", "twitter:description", "description"), 1000);
  const siteName = clean(meta(doc, "og:site_name", "application-name"), 100);
  const author = clean(meta(doc, "author", "article:author") ?? ldAuthor, 200);
  const publishedAt = clean(meta(doc, "article:published_time", "datePublished", "pubdate", "date"), 50);
  const imageUrl = absolute(meta(doc, "og:image:secure_url", "og:image", "twitter:image", "twitter:image:src"), url);
  const faviconUrl = pickFavicon(doc, url);

  let contentText: string | null = null;
  try {
    // Readability mutates the document, so run it on a fresh copy.
    const readDom = new JSDOM(html, { url, virtualConsole });
    const article = new Readability(readDom.window.document, { charThreshold: 200 }).parse();
    if (article?.content) contentText = htmlToText(readDom, article.content);
    if (!contentText && article?.textContent) contentText = article.textContent.trim();
  } catch {
    /* fall through to body text */
  }
  if (!contentText) {
    doc.querySelectorAll("script, style, noscript, nav, header, footer, aside").forEach((el) => el.remove());
    contentText = clean(doc.body?.textContent, 200_000);
  }
  contentText = contentText ? contentText.slice(0, 200_000) : null;
  const wordCount = contentText ? contentText.split(/\s+/).filter(Boolean).length : 0;

  return { title, description, siteName, author, publishedAt, imageUrl, faviconUrl, contentText, wordCount };
}
