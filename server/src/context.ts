import type Database from "better-sqlite3";
import type { Summarizer } from "./ai/types.js";
import type { Config } from "./config.js";
import type { DB } from "./db/index.js";
import type { JobQueue, Worker } from "./queue.js";

export interface AppContext {
  config: Config;
  db: DB;
  sqlite: Database.Database;
  queue: JobQueue;
  summarizer: Summarizer;
  /** Optional: lets routes wake the worker right after enqueuing. */
  worker?: Worker;
}

export const VERSION = "0.1.1";
