import fs from "node:fs";
import { serve } from "@hono/node-server";
import { createSummarizer } from "./ai/providers.js";
import { createApp } from "./app.js";
import { loadConfig } from "./config.js";
import { VERSION, type AppContext } from "./context.js";
import { openDatabase } from "./db/index.js";
import { JobQueue, Worker } from "./queue.js";
import { createHandlers } from "./workers/handlers.js";

const config = loadConfig();
fs.mkdirSync(config.assetsDir, { recursive: true });
const { db, sqlite } = openDatabase(config.dbPath);
const queue = new JobQueue(sqlite);
const summarizer = createSummarizer(config);
const ctx: AppContext = { config, db, sqlite, queue, summarizer };

if (config.RUN_WORKERS) {
  ctx.worker = new Worker(queue, createHandlers({ config, db, queue, summarizer }), {
    concurrency: config.WORKER_CONCURRENCY,
    pollMs: config.WORKER_POLL_MS,
    log: (m) => console.log(m),
  });
  ctx.worker.start();
  setInterval(() => queue.prune(), 6 * 3600_000).unref();
}

const app = createApp(ctx);
const server = serve({ fetch: app.fetch, port: config.PORT, hostname: config.HOST }, (info) => {
  console.log(`Linkvault ${VERSION} listening on http://${config.HOST}:${info.port}`);
  console.log(`  data: ${config.DATA_DIR}`);
  console.log(`  AI:   ${summarizer.name}${config.AI_PROVIDER === "none" ? " (extractive summaries, no tags — set AI_PROVIDER to enable AI)" : ""}`);
  console.log(`  workers: ${config.RUN_WORKERS ? `on (${config.WORKER_CONCURRENCY})` : "off"}`);
});

async function shutdown(signal: string) {
  console.log(`${signal} received, shutting down…`);
  server.close();
  await ctx.worker?.stop();
  sqlite.close();
  process.exit(0);
}
process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));
