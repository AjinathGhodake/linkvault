import type Database from "better-sqlite3";
import { newId, now } from "./util.js";

export type JobType = "crawl" | "summarize";
export interface JobPayload {
  bookmarkId: string;
}
export interface ClaimedJob {
  id: string;
  type: JobType;
  payload: JobPayload;
  attempts: number;
  maxAttempts: number;
}
export type JobHandler = (job: ClaimedJob) => Promise<void>;

/** Thrown by a handler to stop retries (e.g. the bookmark was deleted). */
export class PermanentJobError extends Error {}

/**
 * A small durable job queue stored in SQLite (the same idea as Karakeep's liteque).
 * Jobs survive restarts; failed jobs retry with backoff until max_attempts.
 */
export class JobQueue {
  private readonly insertStmt;
  private readonly claimStmt;

  constructor(private readonly sqlite: Database.Database) {
    this.insertStmt = sqlite.prepare(
      `INSERT INTO jobs (id, type, payload, status, priority, attempts, max_attempts, run_at, created_at, updated_at)
       VALUES (@id, @type, @payload, 'queued', @priority, 0, @maxAttempts, @runAt, @ts, @ts)`,
    );
    this.claimStmt = sqlite.prepare(
      `UPDATE jobs SET status = 'running', locked_at = @ts, attempts = attempts + 1, updated_at = @ts
       WHERE id = (
         SELECT id FROM jobs WHERE status = 'queued' AND run_at <= @ts
         ORDER BY priority DESC, run_at ASC LIMIT 1
       )
       RETURNING id, type, payload, attempts, max_attempts`,
    );
  }

  enqueue(type: JobType, payload: JobPayload, opts: { priority?: number; delayMs?: number; maxAttempts?: number } = {}) {
    // Drop an identical job that has not started yet, so repeated refreshes don't pile up.
    this.sqlite
      .prepare(`DELETE FROM jobs WHERE type = ? AND status = 'queued' AND json_extract(payload, '$.bookmarkId') = ?`)
      .run(type, payload.bookmarkId);
    const ts = now();
    const id = newId();
    this.insertStmt.run({
      id,
      type,
      payload: JSON.stringify(payload),
      priority: opts.priority ?? 0,
      maxAttempts: opts.maxAttempts ?? 3,
      runAt: ts + (opts.delayMs ?? 0),
      ts,
    });
    return id;
  }

  claim(): ClaimedJob | null {
    const row = this.claimStmt.get({ ts: now() }) as
      | { id: string; type: JobType; payload: string; attempts: number; max_attempts: number }
      | undefined;
    if (!row) return null;
    return {
      id: row.id,
      type: row.type,
      payload: JSON.parse(row.payload) as JobPayload,
      attempts: row.attempts,
      maxAttempts: row.max_attempts,
    };
  }

  complete(id: string) {
    this.sqlite.prepare(`UPDATE jobs SET status = 'done', locked_at = NULL, updated_at = ? WHERE id = ?`).run(now(), id);
  }

  /** Returns true when the job will be retried. */
  fail(job: ClaimedJob, error: unknown, permanent = false): boolean {
    const message = error instanceof Error ? error.message : String(error);
    const retry = !permanent && job.attempts < job.maxAttempts;
    const ts = now();
    const backoff = 15_000 * 2 ** (job.attempts - 1); // 15s, 30s, 60s…
    this.sqlite
      .prepare(
        `UPDATE jobs SET status = ?, locked_at = NULL, last_error = ?, run_at = ?, updated_at = ? WHERE id = ?`,
      )
      .run(retry ? "queued" : "failed", message.slice(0, 2000), retry ? ts + backoff : ts, ts, job.id);
    return retry;
  }

  /** Puts jobs that were running when the process died back in the queue. */
  recoverStale() {
    return this.sqlite
      .prepare(`UPDATE jobs SET status = 'queued', locked_at = NULL, updated_at = ? WHERE status = 'running'`)
      .run(now()).changes;
  }

  /** Removes finished jobs older than the given age. */
  prune(olderThanMs = 7 * 24 * 3600_000) {
    return this.sqlite
      .prepare(`DELETE FROM jobs WHERE status IN ('done', 'failed') AND updated_at < ?`)
      .run(now() - olderThanMs).changes;
  }

  pendingCount() {
    return (this.sqlite.prepare(`SELECT COUNT(*) AS n FROM jobs WHERE status IN ('queued', 'running')`).get() as { n: number })
      .n;
  }

  runnableCount() {
    return (
      this.sqlite.prepare(`SELECT COUNT(*) AS n FROM jobs WHERE status = 'queued' AND run_at <= ?`).get(now()) as {
        n: number;
      }
    ).n;
  }
}

export class Worker {
  private running = 0;
  private timer: NodeJS.Timeout | null = null;
  private stopped = true;

  constructor(
    private readonly queue: JobQueue,
    private readonly handlers: Record<JobType, JobHandler>,
    private readonly opts: { concurrency: number; pollMs: number; log?: (msg: string) => void },
  ) {}

  start() {
    this.stopped = false;
    this.queue.recoverStale();
    this.tick();
  }

  async stop() {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    while (this.running > 0) await new Promise((r) => setTimeout(r, 50));
  }

  /** Wake the worker now instead of waiting for the next poll. */
  nudge() {
    if (!this.stopped) setImmediate(() => this.tick());
  }

  /** Resolves when the queue has no runnable jobs and nothing is running (used by tests). */
  async drain(timeoutMs = 30_000) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      this.tick();
      await new Promise((r) => setTimeout(r, 25));
      if (this.running === 0 && this.queue.runnableCount() === 0) return;
    }
    throw new Error("Worker did not drain in time");
  }

  private tick() {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    while (!this.stopped && this.running < this.opts.concurrency) {
      const job = this.queue.claim();
      if (!job) break;
      this.running++;
      void this.run(job).finally(() => {
        this.running--;
        this.nudge();
      });
    }
    if (!this.stopped) this.timer = setTimeout(() => this.tick(), this.opts.pollMs);
  }

  private async run(job: ClaimedJob) {
    const handler = this.handlers[job.type];
    try {
      if (!handler) throw new PermanentJobError(`No handler for job type ${job.type}`);
      await handler(job);
      this.queue.complete(job.id);
    } catch (err) {
      const retry = this.queue.fail(job, err, err instanceof PermanentJobError);
      this.opts.log?.(
        `[worker] ${job.type} ${job.payload.bookmarkId} failed (attempt ${job.attempts}/${job.maxAttempts}${retry ? ", will retry" : ""}): ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    }
  }
}
