import { JSDOM } from "jsdom";
import { FetchError, safeFetch, type FetchOptions } from "../crawler/fetch.js";

export interface Tweet {
  author: string | null;
  text: string | null;
}

/** The canonical URL of a post on X, or null for any other link. */
export function tweetUrl(input: string): string | null {
  const u = new URL(input);
  if (!/^(www\.|mobile\.)?(x|twitter)\.com$/.test(u.hostname)) return null;
  const m = /^\/(\w+)\/status\/(\d+)(\/|$)/.exec(u.pathname);
  return m ? `https://x.com/${m[1]}/status/${m[2]}` : null;
}

/**
 * X sends servers an empty page, so read the post from its public embed (oEmbed) service.
 * Long posts come back cut off, and a post that is only a link has no text.
 */
export async function readTweet(url: string, endpoint: string, opts: FetchOptions): Promise<Tweet> {
  const res = await safeFetch(`${endpoint}?omit_script=1&url=${encodeURIComponent(url)}`, { ...opts, accept: "application/json" });
  let data: { author_name?: string; html?: string };
  try {
    data = JSON.parse(res.body.toString("utf8"));
  } catch {
    throw new FetchError("X sent an unreadable reply");
  }
  const doc = new JSDOM(data.html ?? "").window.document;
  const p = doc.querySelector("blockquote p");
  p?.querySelectorAll("br").forEach((br) => br.replaceWith("\n"));
  const text = p?.textContent?.replace(/(https:\/\/t\.co\/|pic\.twitter\.com\/)\w+/g, "").trim();
  return { author: data.author_name ?? null, text: text || null };
}
