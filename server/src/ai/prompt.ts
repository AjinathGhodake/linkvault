import { cleanTagName } from "../util.js";
import { AiError, type SummaryInput } from "./types.js";

export interface PromptOptions {
  language: string;
  maxInputChars: number;
  maxTags: number;
  /** Longer overview and more key points. */
  detail?: boolean;
}

export function systemPrompt(o: PromptOptions): string {
  return [
    "You summarise web pages that a user saved to read later.",
    "Reply with a single JSON object and nothing else, using exactly these keys:",
    '{"summary": string, "keyPoints": string[], "tags": string[]}',
    o.detail
      ? `- "summary": 2 to 3 short paragraphs in ${o.language}, separated by a blank line, saying what the page says and why it matters. No preamble such as "This article".`
      : `- "summary": 2 to 4 plain sentences in ${o.language} saying what the page is and why it matters. No preamble such as "This article".`,
    o.detail
      ? `- "keyPoints": 6 to 10 takeaways in ${o.language}, each under 40 words, keeping the specific names, numbers and conclusions. Fewer for a short page. Use [] if the page has no real content.`
      : `- "keyPoints": 3 to 5 short takeaways in ${o.language}, each under 25 words. Use [] if the page has no real content.`,
    `- "tags": 1 to ${o.maxTags} lowercase topic tags of 1 to 3 words each, in English. Prefer reusing the user's existing tags when they fit. No generic tags like "article", "website" or "blog".`,
    "Base everything only on the page text given. If the text is empty or is an error/paywall/login page, summarise what can be told from the title and description, and keep keyPoints empty.",
  ].join("\n");
}

export function userPrompt(input: SummaryInput, o: PromptOptions): string {
  const content = (input.content ?? "").slice(0, o.maxInputChars);
  const existing = input.existingTags.slice(0, 60);
  return [
    `URL: ${input.url}`,
    `Title: ${input.title ?? "(none)"}`,
    input.siteName ? `Site: ${input.siteName}` : null,
    input.description ? `Description: ${input.description}` : null,
    existing.length ? `User's existing tags: ${existing.join(", ")}` : null,
    "",
    "Page text:",
    "<<<",
    content || "(no readable text was extracted)",
    ">>>",
  ]
    .filter((l) => l !== null)
    .join("\n");
}

/** Pulls the first JSON object out of a model reply (tolerates code fences and chatter). */
export function extractJson(text: string): unknown {
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(text)?.[1];
  const candidate = fenced ?? text;
  const start = candidate.indexOf("{");
  const end = candidate.lastIndexOf("}");
  if (start === -1 || end <= start) throw new AiError("Model reply did not contain JSON");
  try {
    return JSON.parse(candidate.slice(start, end + 1));
  } catch {
    throw new AiError("Model reply contained invalid JSON");
  }
}

export function normaliseResult(
  raw: unknown,
  maxTags: number,
  detail = false,
): { summary: string; keyPoints: string[]; tags: string[] } {
  const obj = (raw ?? {}) as Record<string, unknown>;
  const summary = typeof obj.summary === "string" ? obj.summary.trim() : "";
  if (!summary) throw new AiError("Model reply had no summary");
  const keyPoints = (Array.isArray(obj.keyPoints) ? obj.keyPoints : Array.isArray(obj.key_points) ? obj.key_points : [])
    .filter((p): p is string => typeof p === "string" && p.trim().length > 0)
    .map((p) => p.trim().replace(/^[-•*]\s*/, ""))
    .slice(0, detail ? 10 : 6);
  const tags = [
    ...new Set(
      (Array.isArray(obj.tags) ? obj.tags : [])
        .filter((t): t is string => typeof t === "string")
        .map(cleanTagName)
        .filter((t): t is string => !!t && t.split(" ").length <= 3),
    ),
  ].slice(0, maxTags);
  return { summary: summary.slice(0, detail ? 4000 : 2000), keyPoints, tags };
}
