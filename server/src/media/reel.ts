import { execFile } from "node:child_process";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { FetchError } from "../crawler/fetch.js";

// Works from both src/media (tsx) and dist/media (compiled).
const SCRIPT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../scripts/reel.py");

export interface Reel {
  uploader: string | null;
  caption: string | null;
  transcript: string | null;
  thumbnail: string | null;
}

/** The canonical URL of an Instagram reel or post, or null for any other link. */
export function reelUrl(input: string): string | null {
  const u = new URL(input);
  if (u.hostname !== "instagram.com" && u.hostname !== "www.instagram.com") return null;
  const m = /^\/(reel|reels|p|tv)\/([\w-]+)\/?$/.exec(u.pathname);
  return m ? `https://www.instagram.com/${m[1] === "reels" ? "reel" : m[1]}/${m[2]}/` : null;
}

/** Downloads a reel and transcribes its audio (scripts/reel.py: yt-dlp and faster-whisper). */
export function readReel(url: string, cfg: { python: string; timeoutMs: number }): Promise<Reel> {
  const { PATH, HOME, WHISPER_MODEL, WHISPER_DIR } = process.env;
  return new Promise((resolve, reject) => {
    execFile(
      cfg.python,
      [SCRIPT, url],
      {
        cwd: os.tmpdir(),
        env: { PATH, HOME, WHISPER_MODEL, WHISPER_DIR },
        timeout: cfg.timeoutMs,
        killSignal: "SIGKILL",
        maxBuffer: 4 * 1024 * 1024,
      },
      (err, stdout, stderr) => {
        let data: (Reel & { error?: string; permanent?: boolean }) | undefined;
        try {
          data = JSON.parse(stdout);
        } catch {
          /* reported below */
        }
        if (data && !data.error && !err) return resolve(data);
        if ((err as NodeJS.ErrnoException | null)?.code === "ENOENT") {
          return reject(new FetchError(`Reel tools are not installed (${cfg.python} not found)`, true));
        }
        if (err?.killed) return reject(new FetchError(`Reading the reel timed out after ${cfg.timeoutMs} ms`));
        const message = data?.error ?? (stderr.trim().split("\n").pop() || err?.message || "no output");
        reject(new FetchError(`Could not read the reel: ${message.slice(0, 300)}`, data?.permanent ?? false));
      },
    );
  });
}
