import { describe, expect, it } from "vitest";
import { loadConfig } from "../src/config.js";
import { AnthropicSummarizer, createSummarizer, ExtractiveSummarizer, OllamaSummarizer, OpenAiSummarizer } from "../src/ai/providers.js";
import { extractJson, normaliseResult } from "../src/ai/prompt.js";
import { AiError, type SummaryInput } from "../src/ai/types.js";

const input: SummaryInput = {
  url: "https://example.com/a",
  title: "A title",
  siteName: "Example",
  description: "A description",
  content: "Body text. ".repeat(5000),
  existingTags: ["science", "ai"],
};
const prompt = { language: "English", maxInputChars: 1000, maxTags: 3 };
const reply = { summary: "It is about things.", keyPoints: ["- one", "two"], tags: ["#Science", "Machine Learning", "far too many words here", "x"] };

function fakeFetch(status: number, body: unknown) {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  const fn = (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} });
    return new Response(typeof body === "string" ? body : JSON.stringify(body), { status });
  }) as typeof fetch;
  return { fn, calls };
}

describe("AI providers", () => {
  it("OpenAI: sends chat completions in JSON mode and parses the reply", async () => {
    const { fn, calls } = fakeFetch(200, { model: "gpt-x", choices: [{ message: { content: JSON.stringify(reply) } }] });
    const s = new OpenAiSummarizer({ apiKey: "sk-test", baseUrl: "https://api.openai.com/v1/", model: "gpt-x", timeoutMs: 1000 }, prompt, fn);
    const out = await s.summarize(input);
    expect(out).toEqual({ summary: "It is about things.", keyPoints: ["one", "two"], tags: ["science", "machine learning", "x"], model: "gpt-x" });
    expect(calls[0]!.url).toBe("https://api.openai.com/v1/chat/completions");
    expect((calls[0]!.init.headers as Record<string, string>).authorization).toBe("Bearer sk-test");
    const body = JSON.parse(calls[0]!.init.body as string);
    expect(body.response_format).toEqual({ type: "json_object" });
    expect(body.messages[1].content).toContain("User's existing tags: science, ai");
    // Content is truncated to maxInputChars.
    expect(body.messages[1].content.length).toBeLessThan(1500);
  });

  it("Anthropic: uses the Messages API and tolerates code fences", async () => {
    const { fn, calls } = fakeFetch(200, {
      model: "claude-test",
      content: [{ type: "text", text: "Here you go:\n```json\n" + JSON.stringify(reply) + "\n```" }],
    });
    const s = new AnthropicSummarizer({ apiKey: "ak", baseUrl: "https://api.anthropic.com", model: "claude-test", timeoutMs: 1000 }, prompt, fn);
    const out = await s.summarize(input);
    expect(out.summary).toBe("It is about things.");
    expect(out.model).toBe("claude-test");
    expect(calls[0]!.url).toBe("https://api.anthropic.com/v1/messages");
    const headers = calls[0]!.init.headers as Record<string, string>;
    expect(headers["x-api-key"]).toBe("ak");
    expect(headers["anthropic-version"]).toBe("2023-06-01");
    const body = JSON.parse(calls[0]!.init.body as string);
    expect(body.system).toContain("single JSON object");
    expect(body.max_tokens).toBeGreaterThan(0);
  });

  it("Ollama: uses /api/chat with format=json", async () => {
    const { fn, calls } = fakeFetch(200, { model: "llama3.2", message: { content: JSON.stringify(reply) } });
    const s = new OllamaSummarizer({ baseUrl: "http://ollama:11434", model: "llama3.2", timeoutMs: 1000 }, prompt, fn);
    expect((await s.summarize(input)).tags).toEqual(["science", "machine learning", "x"]);
    expect(calls[0]!.url).toBe("http://ollama:11434/api/chat");
    expect(JSON.parse(calls[0]!.init.body as string)).toMatchObject({ stream: false, format: "json" });
  });

  it("marks auth errors as permanent and rate limits as retryable", async () => {
    const s401 = new OpenAiSummarizer({ apiKey: "bad", baseUrl: "https://x.test/v1", model: "m", timeoutMs: 1000 }, prompt, fakeFetch(401, "bad key").fn);
    await expect(s401.summarize(input)).rejects.toMatchObject({ permanent: true });
    const s429 = new OpenAiSummarizer({ apiKey: "k", baseUrl: "https://x.test/v1", model: "m", timeoutMs: 1000 }, prompt, fakeFetch(429, "slow down").fn);
    await expect(s429.summarize(input)).rejects.toMatchObject({ permanent: false });
  });

  it("rejects replies without a summary or JSON", () => {
    expect(() => extractJson("no json here")).toThrow(AiError);
    expect(() => normaliseResult({ tags: [] }, 3)).toThrow(/no summary/);
    expect(normaliseResult({ summary: "ok", key_points: ["a"] }, 3).keyPoints).toEqual(["a"]);
  });

  it("extractive fallback uses the description or first sentences", async () => {
    const s = new ExtractiveSummarizer();
    const out = await s.summarize({ ...input, description: "Short", content: "First sentence is long enough here. Second sentence is also fine. Third." });
    expect(out.summary).toBe("First sentence is long enough here. Second sentence is also fine.");
    expect(out.tags).toEqual([]);
  });

  it("picks the provider from config and requires keys", () => {
    expect(createSummarizer(loadConfig({ AI_PROVIDER: "ollama" })).name).toBe("ollama");
    expect(createSummarizer(loadConfig({ AI_PROVIDER: "anthropic", ANTHROPIC_API_KEY: "k" })).name).toBe("anthropic");
    expect(createSummarizer(loadConfig({})).name).toBe("none");
    expect(() => loadConfig({ AI_PROVIDER: "anthropic" })).toThrow(/ANTHROPIC_API_KEY/);
    expect(() => loadConfig({ AI_PROVIDER: "gemini" })).toThrow(/AI_PROVIDER/);
    expect(createSummarizer(loadConfig({ AI_PROVIDER: "openai", OPENAI_BASE_URL: "http://localhost:1234/v1" })).name).toBe("openai");
  });
});
