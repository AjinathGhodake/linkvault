import { afterEach, describe, expect, it, vi } from "vitest";
import { createHarness, type Harness } from "./helpers.js";

let h: Harness;
afterEach(async () => {
  vi.useRealTimers();
  await h?.close();
});

const account = { email: "a@example.com", password: "correct-horse", name: "A" };
const login = (password: string) => h.request("POST", "/api/v1/auth/login", { json: { email: account.email, password } });

async function setup() {
  h = await createHarness({ RUN_WORKERS: "false" });
  await h.request("POST", "/api/v1/auth/register", { json: account });
}

describe("password guessing limit", () => {
  it("refuses after 10 wrong passwords, then allows again 15 minutes later", async () => {
    await setup();
    vi.useFakeTimers({ toFake: ["Date"] });
    for (let i = 0; i < 10; i++) expect((await login("wrong")).status).toBe(401);
    expect((await login("wrong")).status).toBe(429);
    expect((await login(account.password)).status).toBe(429);
    vi.setSystemTime(Date.now() + 15 * 60_000 + 1000);
    expect((await login(account.password)).status).toBe(200);
  });

  it("does not count successful sign-ins", async () => {
    await setup();
    for (let i = 0; i < 12; i++) expect((await login(account.password)).status).toBe(200);
  });

  it("holds when guesses arrive all at once", async () => {
    await setup();
    const statuses = (await Promise.all(Array.from({ length: 25 }, () => login("wrong")))).map((r) => r.status);
    expect(statuses.filter((s) => s === 401)).toHaveLength(10);
    expect(statuses.filter((s) => s === 429)).toHaveLength(15);
  });
});
