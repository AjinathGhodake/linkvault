import path from "node:path";
import { z } from "zod";

const bool = (fallback: boolean) =>
  z
    .string()
    .optional()
    .transform((v) => (v === undefined || v === "" ? fallback : ["1", "true", "yes", "on"].includes(v.toLowerCase())));

const int = (fallback: number) =>
  z
    .string()
    .optional()
    .transform((v) => (v === undefined || v === "" ? fallback : Number.parseInt(v, 10)))
    .pipe(z.number().int().nonnegative());

const str = (fallback: string) =>
  z
    .string()
    .optional()
    .transform((v) => (v === undefined || v === "" ? fallback : v));

const optStr = z
  .string()
  .optional()
  .transform((v) => (v === undefined || v === "" ? undefined : v));

const envSchema = z.object({
  PORT: int(3000),
  HOST: str("0.0.0.0"),
  DATA_DIR: str("./data"),
  WEB_DIR: str("./public"),
  CORS_ORIGINS: str("*"),
  DISABLE_SIGNUPS: bool(false),

  RUN_WORKERS: bool(true),
  WORKER_CONCURRENCY: int(2),
  WORKER_POLL_MS: int(1000),

  CRAWLER_TIMEOUT_MS: int(20000),
  CRAWLER_MAX_BYTES: int(5 * 1024 * 1024),
  // X's public embed service; overridden in tests.
  X_OEMBED_URL: str("https://publish.x.com/oembed"),
  CRAWLER_USER_AGENT: str(
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36 Linkvault/0.1",
  ),
  CRAWLER_BLOCK_PRIVATE_IPS: bool(true),
  CRAWLER_DOWNLOAD_IMAGES: bool(true),

  // Instagram reels: caption and speech transcript (needs yt-dlp and faster-whisper).
  REEL_TRANSCRIBE: bool(false),
  REEL_PYTHON: str("python3"),
  REEL_TIMEOUT_MS: int(600000),

  AI_PROVIDER: z
    .string()
    .optional()
    .transform((v) => (v === undefined || v === "" ? "none" : v.toLowerCase()))
    .pipe(z.enum(["none", "openai", "anthropic", "ollama", "claude-code"])),
  AI_SUMMARY_LANGUAGE: str("English"),
  AI_MAX_INPUT_CHARS: int(12000),
  AI_MAX_TAGS: int(5),
  AI_TIMEOUT_MS: int(90000),

  OPENAI_API_KEY: optStr,
  OPENAI_BASE_URL: str("https://api.openai.com/v1"),
  OPENAI_MODEL: str("gpt-5-mini"),

  ANTHROPIC_API_KEY: optStr,
  ANTHROPIC_BASE_URL: str("https://api.anthropic.com"),
  ANTHROPIC_MODEL: str("claude-haiku-5-5"),

  CLAUDE_CODE_BIN: str("claude"),
  CLAUDE_CODE_MODEL: str("sonnet"),

  OLLAMA_BASE_URL: str("http://localhost:11434"),
  OLLAMA_MODEL: str("llama3.2"),
});

export type Config = z.infer<typeof envSchema> & { dbPath: string; assetsDir: string };

export function loadConfig(env: Record<string, string | undefined> = process.env): Config {
  const parsed = envSchema.safeParse(env);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `  ${i.path.join(".")}: ${i.message}`).join("\n");
    throw new Error(`Invalid configuration:\n${issues}`);
  }
  const cfg = parsed.data;
  if (cfg.AI_PROVIDER === "openai" && !cfg.OPENAI_API_KEY && cfg.OPENAI_BASE_URL === "https://api.openai.com/v1") {
    throw new Error("AI_PROVIDER=openai needs OPENAI_API_KEY (or an OPENAI_BASE_URL for a keyless compatible server)");
  }
  if (cfg.AI_PROVIDER === "anthropic" && !cfg.ANTHROPIC_API_KEY) {
    throw new Error("AI_PROVIDER=anthropic needs ANTHROPIC_API_KEY");
  }
  const dataDir = path.resolve(cfg.DATA_DIR);
  return {
    ...cfg,
    DATA_DIR: dataDir,
    WEB_DIR: path.resolve(cfg.WEB_DIR),
    dbPath: path.join(dataDir, "linkvault.db"),
    assetsDir: path.join(dataDir, "assets"),
  };
}
