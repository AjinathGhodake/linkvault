import dns from "node:dns/promises";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { safeFetch } from "../src/crawler/fetch.js";

const opts = { timeoutMs: 1500, maxBytes: 1000, userAgent: "test", blockPrivateIps: true };

describe("safeFetch private-address block", () => {
  let hits = 0;
  const server = http.createServer((_req, res) => {
    hits++;
    res.end("internal");
  });
  let port = 0;

  beforeAll(async () => {
    await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
    port = (server.address() as AddressInfo).port;
  });
  afterAll(() => server.close());
  afterEach(() => vi.restoreAllMocks());

  it.each(["127.0.0.1", "[::ffff:127.0.0.1]", "[0:0:0:0:0:ffff:7f00:1]", "[::ffff:a00:1]", "[::1]", "[fe90::1]", "[64:ff9b::7f00:1]"])(
    "refuses %s",
    async (host) => {
      await expect(safeFetch(`http://${host}:${port}/`, opts)).rejects.toMatchObject({ permanent: true });
    },
  );

  it("refuses a name that resolves to a private address", async () => {
    vi.spyOn(dns, "lookup").mockResolvedValue([{ address: "127.0.0.1", family: 4 }] as never);
    await expect(safeFetch(`http://internal.example:${port}/`, opts)).rejects.toMatchObject({
      message: expect.stringContaining("private network address"),
      permanent: true,
    });
  });

  it("connects only to the address it checked", async () => {
    // A public answer for the check; anything resolving the name again reaches this machine.
    vi.spyOn(dns, "lookup")
      .mockResolvedValueOnce([{ address: "203.0.113.10", family: 4 }] as never)
      .mockResolvedValue([{ address: "127.0.0.1", family: 4 }] as never);
    hits = 0;
    await expect(safeFetch(`http://localhost:${port}/`, opts)).rejects.toThrow();
    expect(hits).toBe(0);
  });
});
