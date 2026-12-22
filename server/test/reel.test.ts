import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { reelUrl } from "../src/media/reel.js";
import { createHarness, FakeSummarizer, type Harness } from "./helpers.js";

let dir: string;
let h: Harness;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "linkvault-reel-"));
});
afterEach(async () => {
  await h?.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

/** A stand-in for `python reel.py <url>`: records the URL and prints a canned reply. */
function fakeReader(reply: object, exitCode = 0) {
  const bin = path.join(dir, "python");
  const record = path.join(dir, "url.txt");
  fs.writeFileSync(
    bin,
    `#!/usr/bin/env node
require("node:fs").writeFileSync(${JSON.stringify(record)}, process.argv[3]);
process.stdout.write(${JSON.stringify(JSON.stringify(reply))});
process.exitCode = ${exitCode};
`,
    { mode: 0o755 },
  );
  return { bin, url: () => fs.readFileSync(record, "utf8") };
}

async function save(bin: string, ai: FakeSummarizer) {
  h = await createHarness({ REEL_TRANSCRIBE: "true", REEL_PYTHON: bin, CRAWLER_DOWNLOAD_IMAGES: "false" }, ai);
  const token = await h.signup();
  const created = await h.request("POST", "/api/v1/bookmarks", {
    token,
    json: { url: "https://www.instagram.com/reel/DhFxbd4BcoH/?igsh=tracking" },
  });
  await h.worker.drain();
  return (await h.request("GET", `/api/v1/bookmarks/${created.json.bookmark.id}`, { token })).json.bookmark;
}

describe("Instagram links", () => {
  it("recognises only Instagram reel and post URLs, without tracking parameters", () => {
    expect(reelUrl("https://www.instagram.com/reel/AbC_-1/?igsh=x")).toBe("https://www.instagram.com/reel/AbC_-1/");
    expect(reelUrl("https://instagram.com/reels/AbC1")).toBe("https://www.instagram.com/reel/AbC1/");
    expect(reelUrl("https://www.instagram.com/p/AbC1/")).toBe("https://www.instagram.com/p/AbC1/");
    expect(reelUrl("https://www.instagram.com/someone/")).toBeNull();
    expect(reelUrl("https://instagram.com.evil.example/reel/AbC1/")).toBeNull();
    expect(reelUrl("https://example.com/reel/AbC1/")).toBeNull();
  });

  it("summarizes the caption and what is said in the reel", async () => {
    const reader = fakeReader({ uploader: "Salim", caption: "Sell the cure\n#psychology", transcript: "First create fear.", thumbnail: null });
    const ai = new FakeSummarizer();
    const bookmark = await save(reader.bin, ai);
    expect(reader.url()).toBe("https://www.instagram.com/reel/DhFxbd4BcoH/");
    expect(bookmark).toMatchObject({ crawlStatus: "success", title: "Sell the cure", siteName: "Instagram", author: "Salim" });
    expect(ai.calls[0]!.content).toContain("Sell the cure");
    expect(ai.calls[0]!.content).toContain("Spoken in the video:\nFirst create fear.");
  });

  it("shows why when a reel cannot be read", async () => {
    const reader = fakeReader({ error: "This reel is private", permanent: true }, 1);
    const bookmark = await save(reader.bin, new FakeSummarizer());
    expect(bookmark.crawlStatus).toBe("failed");
    expect(bookmark.error).toContain("This reel is private");
  });
});
