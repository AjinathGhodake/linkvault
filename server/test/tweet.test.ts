import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { tweetUrl } from "../src/media/tweet.js";
import { createHarness, FakeSummarizer, type Harness } from "./helpers.js";

/** A stand-in for X's public embed service; post 404 has been deleted. */
let endpoint: string;
let server: http.Server;
const asked: string[] = [];
beforeAll(async () => {
  server = http.createServer((req, res) => {
    const url = new URL(req.url!, "http://x").searchParams.get("url")!;
    asked.push(url);
    if (url.endsWith("/404")) return void res.writeHead(404).end("{}");
    const text = url.endsWith("/2")
      ? '<a href="https://t.co/abc">https://t.co/abc</a>'
      : 'The 20 most important AI books<br><br>Explained in 15 minutes &amp; free <a href="https://t.co/xyz">pic.twitter.com/xyz</a>';
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ author_name: "Ada", html: `<blockquote><p lang="en">${text}</p>&mdash; Ada (@ada) <a href="#">May 1</a></blockquote>` }));
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  endpoint = `http://127.0.0.1:${(server.address() as AddressInfo).port}/oembed`;
});
afterAll(() => new Promise<void>((r) => server.close(() => r())));

let h: Harness;
afterEach(async () => {
  await h?.close();
});

async function save(url: string, ai = new FakeSummarizer(), title?: string) {
  h = await createHarness({ X_OEMBED_URL: endpoint, CRAWLER_DOWNLOAD_IMAGES: "false" }, ai);
  const token = await h.signup();
  const made = await h.request("POST", "/api/v1/bookmarks", { token, json: { url, title } });
  await h.worker.drain();
  return (await h.request("GET", `/api/v1/bookmarks/${made.json.bookmark.id}`, { token })).json.bookmark;
}

describe("X posts", () => {
  it("recognises only post links on X and Twitter, without tracking parameters", () => {
    expect(tweetUrl("https://x.com/ada/status/123?s=20&a=b")).toBe("https://x.com/ada/status/123");
    expect(tweetUrl("https://mobile.twitter.com/ada/status/123/photo/1")).toBe("https://x.com/ada/status/123");
    expect(tweetUrl("https://x.com/home")).toBeNull();
    expect(tweetUrl("https://x.com.evil.example/ada/status/123")).toBeNull();
  });

  it("reads the post's text and author, replacing the generic page title", async () => {
    const ai = new FakeSummarizer();
    const b = await save("https://x.com/ada/status/1?s=20", ai, "(1) Ada on X: \"The 20\" / X");
    expect(asked).toContain("https://x.com/ada/status/1");
    expect(b).toMatchObject({ crawlStatus: "success", title: "The 20 most important AI books", author: "Ada", siteName: "X" });
    expect(b.contentText).toBe("The 20 most important AI books\n\nExplained in 15 minutes & free");
    expect(ai.calls[0]!.content).toContain("Explained in 15 minutes");
  });

  it("keeps a title you chose yourself", async () => {
    expect((await save("https://x.com/ada/status/1", new FakeSummarizer(), "Reading list")).title).toBe("Reading list");
  });

  it("copes with a post that is only a link", async () => {
    const b = await save("https://x.com/ada/status/2", new FakeSummarizer(), "X");
    expect(b).toMatchObject({ crawlStatus: "success", title: "Post by Ada", contentText: null });
  });

  it("shows why when X will not share the post", async () => {
    const b = await save("https://x.com/ada/status/404");
    expect(b.crawlStatus).toBe("failed");
    expect(b.error).toContain("404");
  });
});
