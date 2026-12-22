import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createSummarizer } from "../src/ai/providers.js";
import { AiError, type SummaryInput } from "../src/ai/types.js";
import { loadConfig } from "../src/config.js";

const input: SummaryInput = {
  url: "https://example.com/a",
  title: "A title",
  siteName: "Example",
  description: "A description",
  content: "Body text about octopuses.",
  existingTags: ["science"],
};

let dir: string;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "linkvault-claude-"));
});
afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
  delete process.env.LINKVAULT_TEST_SECRET;
});

/** A stand-in for the `claude` CLI: records how it was called and prints a canned envelope. */
function fakeClaude(envelope: object) {
  const bin = path.join(dir, "claude");
  const record = path.join(dir, "call.json");
  fs.writeFileSync(
    bin,
    `#!/usr/bin/env node
const fs = require("node:fs");
const stdin = fs.readFileSync(0, "utf8");
fs.writeFileSync(${JSON.stringify(record)}, JSON.stringify({ args: process.argv.slice(2), stdin, env: process.env }));
process.stdout.write(${JSON.stringify(JSON.stringify(envelope))});
`,
    { mode: 0o755 },
  );
  return { bin, call: () => JSON.parse(fs.readFileSync(record, "utf8")) };
}

const summarizer = (bin: string) => createSummarizer(loadConfig({ AI_PROVIDER: "claude-code", CLAUDE_CODE_BIN: bin }));

const reply = {
  summary: "First paragraph.\n\nSecond paragraph.",
  keyPoints: Array.from({ length: 12 }, (_, i) => `point ${i + 1}`),
  tags: ["science"],
};
const ok = {
  is_error: false,
  result: JSON.stringify(reply),
  modelUsage: { "claude-sonnet-test": {} },
};

describe("Claude Code provider", () => {
  it("returns a detailed summary with up to 10 key points", async () => {
    const fake = fakeClaude(ok);
    const result = await summarizer(fake.bin).summarize(input);
    expect(result.summary).toBe("First paragraph.\n\nSecond paragraph.");
    expect(result.keyPoints).toHaveLength(10);
    expect(result.tags).toEqual(["science"]);
    expect(result.model).toBe("claude-sonnet-test");
    expect(fake.call().stdin).toContain("Body text about octopuses.");
    const args: string[] = fake.call().args;
    expect(args[args.indexOf("--system-prompt") + 1]).toContain("6 to 10");
  });

  it("runs with no tools, no MCP servers, and none of the server's environment", async () => {
    process.env.LINKVAULT_TEST_SECRET = "do-not-leak";
    const fake = fakeClaude(ok);
    await summarizer(fake.bin).summarize(input);
    const { args, env } = fake.call();
    expect(args[args.indexOf("--tools") + 1]).toBe("");
    expect(args).toContain("--strict-mcp-config");
    expect(env.LINKVAULT_TEST_SECRET).toBeUndefined();
    // The macOS Keychain login is looked up by user name.
    expect(env.USER).toBe(process.env.USER);
  });

  it("does not retry when Claude Code is not logged in", async () => {
    const fake = fakeClaude({ is_error: true, result: "Not logged in · Please run /login" });
    const err = await summarizer(fake.bin).summarize(input).catch((e) => e);
    expect(err).toBeInstanceOf(AiError);
    expect(err.permanent).toBe(true);
    expect(err.message).toContain("Not logged in");
  });

  it("does not retry when the CLI is not installed", async () => {
    const err = await summarizer(path.join(dir, "missing")).summarize(input).catch((e) => e);
    expect(err).toBeInstanceOf(AiError);
    expect(err.permanent).toBe(true);
  });
});
