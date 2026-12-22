import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import { createApp } from "../src/app.js";
import { loadConfig } from "../src/config.js";
import type { AppContext } from "../src/context.js";
import { openDatabase } from "../src/db/index.js";
import { JobQueue, Worker } from "../src/queue.js";
import type { Summarizer, SummaryInput } from "../src/ai/types.js";
import { ExtractiveSummarizer } from "../src/ai/providers.js";
import { createHandlers } from "../src/workers/handlers.js";

export const PNG_1PX = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
  "base64",
);

export const ARTICLE_HTML = `<!doctype html>
<html><head>
  <meta charset="utf-8">
  <title>Fallback title</title>
  <meta property="og:title" content="How Octopuses Taste With Their Arms">
  <meta property="og:description" content="Researchers found that octopus suckers carry chemotactile receptors that let each arm taste what it touches, a discovery that reshapes how we think about distributed nervous systems.">
  <meta property="og:site_name" content="Ocean Science Weekly">
  <meta property="og:image" content="/images/banner.png">
  <meta name="author" content="Dana Reef">
  <meta property="article:published_time" content="2026-03-02T10:00:00Z">
  <link rel="icon" href="/favicon.png" type="image/png">
</head><body>
  <nav>Home | News | About</nav>
  <article>
    <h1>How Octopuses Taste With Their Arms</h1>
    <p>Octopuses are famous for their intelligence, but a newly described family of receptors shows that much of their sensing happens far from the brain. Each sucker is lined with chemotactile receptors that respond to molecules found on prey.</p>
    <p>In laboratory trials, isolated arms continued to reach for and grab food-coated objects while ignoring plain ones. The researchers argue that this decentralised sensing lets the animal hunt in crevices it cannot see into.</p>
    <p>The findings could inspire soft robots whose limbs make local decisions instead of waiting for a central controller. Engineers have already begun testing suction grippers with embedded chemical sensors.</p>
    <ul><li>Receptors sit in the suckers</li><li>Arms act semi-independently</li></ul>
  </article>
  <footer>Copyright Ocean Science Weekly</footer>
</body></html>`;

export interface TestSite {
  base: string;
  hits: Map<string, number>;
  close: () => Promise<void>;
}

/** A tiny local website for the crawler to fetch. */
export async function startTestSite(): Promise<TestSite> {
  const hits = new Map<string, number>();
  const server = http.createServer((req, res) => {
    const p = req.url ?? "/";
    hits.set(p, (hits.get(p) ?? 0) + 1);
    if (p.startsWith("/article")) {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(ARTICLE_HTML);
    } else if (p === "/moved") {
      res.writeHead(301, { location: "/article?from=moved" });
      res.end();
    } else if (p === "/images/banner.png" || p === "/favicon.png") {
      res.writeHead(200, { "content-type": "image/png" });
      res.end(PNG_1PX);
    } else if (p === "/paper.pdf") {
      res.writeHead(200, { "content-type": "application/pdf" });
      res.end("%PDF-1.4 fake");
    } else if (p.startsWith("/plain/")) {
      res.writeHead(200, { "content-type": "text/html" });
      const word = p.split("/")[2];
      res.end(`<html><head><title>Page about ${word}</title></head><body><p>This page is entirely about ${word}. ${"Filler sentence about the topic. ".repeat(20)}</p></body></html>`);
    } else {
      res.writeHead(404, { "content-type": "text/plain" });
      res.end("nope");
    }
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const { port } = server.address() as AddressInfo;
  return {
    base: `http://127.0.0.1:${port}`,
    hits,
    close: () => new Promise((r) => server.close(() => r())),
  };
}

/** Deterministic fake AI: tags from keywords, records what it was asked. */
export class FakeSummarizer implements Summarizer {
  readonly name = "fake";
  calls: SummaryInput[] = [];
  async summarize(input: SummaryInput) {
    this.calls.push(input);
    const text = `${input.title} ${input.content}`.toLowerCase();
    const tags = ["octopus", "robotics", "biology", "topic"].filter((t) => text.includes(t === "robotics" ? "robot" : t === "biology" ? "receptor" : t));
    return {
      summary: `Summary of ${input.title ?? input.url}.`,
      keyPoints: ["Point one", "Point two"],
      tags,
      model: "fake-model",
    };
  }
}

export interface Harness {
  ctx: AppContext;
  app: ReturnType<typeof createApp>;
  worker: Worker;
  dir: string;
  request: (method: string, url: string, opts?: { token?: string; json?: unknown; body?: BodyInit; headers?: Record<string, string> }) => Promise<{ status: number; json: any; res: Response }>;
  signup: (email?: string) => Promise<string>;
  close: () => Promise<void>;
}

export async function createHarness(env: Record<string, string> = {}, summarizer: Summarizer = new ExtractiveSummarizer()): Promise<Harness> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "linkvault-test-"));
  const config = loadConfig({
    DATA_DIR: dir,
    WEB_DIR: path.join(dir, "no-web"),
    CRAWLER_BLOCK_PRIVATE_IPS: "false",
    WORKER_POLL_MS: "50",
    ...env,
  });
  const { db, sqlite } = openDatabase(config.dbPath);
  const queue = new JobQueue(sqlite);
  const ctx: AppContext = { config, db, sqlite, queue, summarizer };
  const worker = new Worker(queue, createHandlers({ config, db, queue, summarizer }), { concurrency: 2, pollMs: 50 });
  ctx.worker = worker;
  worker.start();
  const app = createApp(ctx);
  let n = 0;
  const request: Harness["request"] = async (method, url, opts = {}) => {
    const headers: Record<string, string> = { ...(opts.headers ?? {}) };
    if (opts.token) headers.authorization = `Bearer ${opts.token}`;
    let body = opts.body;
    if (opts.json !== undefined) {
      headers["content-type"] = "application/json";
      body = JSON.stringify(opts.json);
    }
    const res = await app.request(url, { method, headers, body });
    const text = await res.clone().text();
    let json: any = null;
    try {
      json = JSON.parse(text);
    } catch {
      /* not json */
    }
    return { status: res.status, json, res };
  };
  return {
    ctx,
    app,
    worker,
    dir,
    request,
    signup: async (email) => {
      const r = await request("POST", "/api/v1/auth/register", {
        json: { email: email ?? `user${++n}@example.com`, password: "correct horse", name: "Test" },
      });
      if (r.status !== 201) throw new Error(`signup failed: ${JSON.stringify(r.json)}`);
      return r.json.token as string;
    },
    close: async () => {
      await worker.stop();
      sqlite.close();
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}
