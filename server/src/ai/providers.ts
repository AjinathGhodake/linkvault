import { execFile } from "node:child_process";
import os from "node:os";
import type { Config } from "../config.js";
import { extractJson, normaliseResult, systemPrompt, userPrompt, type PromptOptions } from "./prompt.js";
import { AiError, type Summarizer, type SummaryInput, type SummaryResult } from "./types.js";

type FetchFn = typeof fetch;

async function postJson(
  fetchFn: FetchFn,
  url: string,
  body: unknown,
  headers: Record<string, string>,
  timeoutMs: number,
): Promise<unknown> {
  let res: Response;
  try {
    res = await fetchFn(url, {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (err) {
    throw new AiError(`Could not reach ${new URL(url).host}: ${(err as Error).message}`);
  }
  const text = await res.text();
  if (!res.ok) {
    // Bad key / bad model name will not fix themselves; rate limits and 5xx might.
    const permanent = [400, 401, 403, 404].includes(res.status);
    throw new AiError(`${new URL(url).host} returned HTTP ${res.status}: ${text.slice(0, 300)}`, permanent);
  }
  try {
    return JSON.parse(text);
  } catch {
    throw new AiError(`${new URL(url).host} returned non-JSON`);
  }
}

/** OpenAI Chat Completions. Also works with OpenAI-compatible servers (OpenRouter, Groq, LM Studio, vLLM…). */
export class OpenAiSummarizer implements Summarizer {
  readonly name = "openai";
  constructor(
    private readonly cfg: { apiKey?: string; baseUrl: string; model: string; timeoutMs: number },
    private readonly prompt: PromptOptions,
    private readonly fetchFn: FetchFn = fetch,
  ) {}

  async summarize(input: SummaryInput): Promise<SummaryResult> {
    const data = (await postJson(
      this.fetchFn,
      `${this.cfg.baseUrl.replace(/\/$/, "")}/chat/completions`,
      {
        model: this.cfg.model,
        messages: [
          { role: "system", content: systemPrompt(this.prompt) },
          { role: "user", content: userPrompt(input, this.prompt) },
        ],
        response_format: { type: "json_object" },
      },
      this.cfg.apiKey ? { authorization: `Bearer ${this.cfg.apiKey}` } : {},
      this.cfg.timeoutMs,
    )) as { choices?: Array<{ message?: { content?: string } }>; model?: string };
    const content = data.choices?.[0]?.message?.content;
    if (!content) throw new AiError("OpenAI reply was empty");
    return { ...normaliseResult(extractJson(content), this.prompt.maxTags), model: data.model ?? this.cfg.model };
  }
}

/** Anthropic Messages API (Claude). */
export class AnthropicSummarizer implements Summarizer {
  readonly name = "anthropic";
  constructor(
    private readonly cfg: { apiKey: string; baseUrl: string; model: string; timeoutMs: number },
    private readonly prompt: PromptOptions,
    private readonly fetchFn: FetchFn = fetch,
  ) {}

  async summarize(input: SummaryInput): Promise<SummaryResult> {
    const data = (await postJson(
      this.fetchFn,
      `${this.cfg.baseUrl.replace(/\/$/, "")}/v1/messages`,
      {
        model: this.cfg.model,
        max_tokens: 1024,
        system: systemPrompt(this.prompt),
        messages: [{ role: "user", content: userPrompt(input, this.prompt) }],
      },
      { "x-api-key": this.cfg.apiKey, "anthropic-version": "2023-06-01" },
      this.cfg.timeoutMs,
    )) as { content?: Array<{ type: string; text?: string }>; model?: string };
    const text = data.content?.find((c) => c.type === "text")?.text;
    if (!text) throw new AiError("Claude reply was empty");
    return { ...normaliseResult(extractJson(text), this.prompt.maxTags), model: data.model ?? this.cfg.model };
  }
}

/** Local models through Ollama's chat API. */
export class OllamaSummarizer implements Summarizer {
  readonly name = "ollama";
  constructor(
    private readonly cfg: { baseUrl: string; model: string; timeoutMs: number },
    private readonly prompt: PromptOptions,
    private readonly fetchFn: FetchFn = fetch,
  ) {}

  async summarize(input: SummaryInput): Promise<SummaryResult> {
    const data = (await postJson(
      this.fetchFn,
      `${this.cfg.baseUrl.replace(/\/$/, "")}/api/chat`,
      {
        model: this.cfg.model,
        stream: false,
        format: "json",
        messages: [
          { role: "system", content: systemPrompt(this.prompt) },
          { role: "user", content: userPrompt(input, this.prompt) },
        ],
        options: { temperature: 0.2 },
      },
      {},
      this.cfg.timeoutMs,
    )) as { message?: { content?: string }; model?: string };
    const content = data.message?.content;
    if (!content) throw new AiError("Ollama reply was empty");
    return { ...normaliseResult(extractJson(content), this.prompt.maxTags), model: data.model ?? this.cfg.model };
  }
}

/** Runs a program with `stdin` and returns its stdout, even on a non-zero exit (the CLI reports errors as JSON). */
function runCli(bin: string, args: string[], stdin: string, env: NodeJS.ProcessEnv, timeoutMs: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = execFile(
      bin,
      args,
      { cwd: os.tmpdir(), env, timeout: timeoutMs, killSignal: "SIGKILL", maxBuffer: 4 * 1024 * 1024 },
      (err, stdout, stderr) => {
        if (stdout.trim()) return resolve(stdout);
        if ((err as NodeJS.ErrnoException | null)?.code === "ENOENT") {
          return reject(new AiError(`Claude Code is not installed (${bin} not found)`, true));
        }
        if (err?.killed) return reject(new AiError(`Claude Code timed out after ${timeoutMs} ms`));
        reject(new AiError(`Claude Code failed: ${(stderr || err?.message || "no output").slice(0, 300)}`));
      },
    );
    child.stdin?.on("error", () => {}); // the exit callback reports the real problem
    child.stdin?.end(stdin);
  });
}

/**
 * Claude through the Claude Code CLI, using its own login (CLAUDE_CODE_OAUTH_TOKEN from
 * `claude setup-token`). Page text is untrusted, so the CLI gets no tools, no MCP servers,
 * no settings and only the environment it needs.
 */
export class ClaudeCodeSummarizer implements Summarizer {
  readonly name = "claude-code";
  constructor(
    private readonly cfg: { bin: string; model: string; timeoutMs: number },
    private readonly prompt: PromptOptions,
  ) {}

  async summarize(input: SummaryInput): Promise<SummaryResult> {
    const { PATH, HOME, USER, CLAUDE_CODE_OAUTH_TOKEN } = process.env;
    const out = await runCli(
      this.cfg.bin,
      [
        "-p",
        "--output-format", "json",
        "--model", this.cfg.model,
        "--tools", "",
        "--strict-mcp-config",
        "--setting-sources", "",
        "--no-session-persistence",
        "--system-prompt", systemPrompt(this.prompt),
      ],
      userPrompt(input, this.prompt),
      { PATH, HOME, USER, CLAUDE_CODE_OAUTH_TOKEN },
      this.cfg.timeoutMs,
    );
    let data: { is_error?: boolean; result?: string; api_error_status?: number | null; modelUsage?: Record<string, unknown> };
    try {
      data = JSON.parse(out);
    } catch {
      throw new AiError(`Claude Code returned non-JSON: ${out.slice(0, 300)}`);
    }
    if (data.is_error || !data.result) {
      const message = data.result ?? "empty reply";
      const permanent = [400, 401, 403, 404].includes(data.api_error_status ?? 0) || /log ?in|authenticat/i.test(message);
      throw new AiError(`Claude Code: ${message.slice(0, 300)}`, permanent);
    }
    return {
      ...normaliseResult(extractJson(data.result), this.prompt.maxTags, this.prompt.detail),
      model: Object.keys(data.modelUsage ?? {})[0] ?? this.cfg.model,
    };
  }
}

/**
 * No-AI fallback: uses the page's own description or first sentences, so the app still works
 * without an API key. Produces no tags.
 */
export class ExtractiveSummarizer implements Summarizer {
  readonly name = "none";
  async summarize(input: SummaryInput): Promise<SummaryResult> {
    const source = (input.description && input.description.length > 60 ? input.description : input.content) ?? "";
    const sentences = source
      .replace(/\s+/g, " ")
      .split(/(?<=[.!?])\s+/)
      .filter((s) => s.length > 20);
    let summary = "";
    for (const s of sentences) {
      if ((summary + s).length > 420) break;
      summary += (summary ? " " : "") + s;
    }
    if (!summary) summary = (input.description ?? input.title ?? "").slice(0, 420);
    if (!summary) throw new AiError("Nothing to summarise", true);
    return { summary, keyPoints: [], tags: [], model: "extractive" };
  }
}

export function createSummarizer(cfg: Config, fetchFn: FetchFn = fetch): Summarizer {
  const prompt: PromptOptions = {
    language: cfg.AI_SUMMARY_LANGUAGE,
    maxInputChars: cfg.AI_MAX_INPUT_CHARS,
    maxTags: cfg.AI_MAX_TAGS,
  };
  switch (cfg.AI_PROVIDER) {
    case "openai":
      return new OpenAiSummarizer(
        { apiKey: cfg.OPENAI_API_KEY, baseUrl: cfg.OPENAI_BASE_URL, model: cfg.OPENAI_MODEL, timeoutMs: cfg.AI_TIMEOUT_MS },
        prompt,
        fetchFn,
      );
    case "anthropic":
      return new AnthropicSummarizer(
        { apiKey: cfg.ANTHROPIC_API_KEY!, baseUrl: cfg.ANTHROPIC_BASE_URL, model: cfg.ANTHROPIC_MODEL, timeoutMs: cfg.AI_TIMEOUT_MS },
        prompt,
        fetchFn,
      );
    case "claude-code":
      return new ClaudeCodeSummarizer(
        { bin: cfg.CLAUDE_CODE_BIN, model: cfg.CLAUDE_CODE_MODEL, timeoutMs: cfg.AI_TIMEOUT_MS },
        { ...prompt, detail: true },
      );
    case "ollama":
      return new OllamaSummarizer(
        { baseUrl: cfg.OLLAMA_BASE_URL, model: cfg.OLLAMA_MODEL, timeoutMs: cfg.AI_TIMEOUT_MS },
        prompt,
        fetchFn,
      );
    default:
      return new ExtractiveSummarizer();
  }
}
