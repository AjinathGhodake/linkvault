import { afterEach, describe, expect, it } from "vitest";
import { createHarness, type Harness } from "./helpers.js";

let h: Harness;
afterEach(async () => {
  await h?.close();
});

describe("last read", () => {
  it("records when a link was last opened, without marking the link as edited", async () => {
    h = await createHarness({ RUN_WORKERS: "false" });
    const token = await h.signup();
    const made = (await h.request("POST", "/api/v1/bookmarks", { token, json: { url: "https://example.com/a" } })).json.bookmark;
    expect(made.lastReadAt).toBeNull();

    const before = Date.now();
    const read = await h.request("POST", `/api/v1/bookmarks/${made.id}/read`, { token });
    expect(read.status).toBe(200);
    expect(Date.parse(read.json.bookmark.lastReadAt)).toBeGreaterThanOrEqual(before);
    expect(read.json.bookmark.updatedAt).toBe(made.updatedAt);

    const listed = await h.request("GET", "/api/v1/bookmarks", { token });
    expect(listed.json.items[0].lastReadAt).toBe(read.json.bookmark.lastReadAt);
  });

  it("returns 404 for another user's link", async () => {
    h = await createHarness({ RUN_WORKERS: "false" });
    const owner = await h.signup();
    const made = (await h.request("POST", "/api/v1/bookmarks", { token: owner, json: { url: "https://example.com/a" } })).json.bookmark;
    const other = await h.signup();
    expect((await h.request("POST", `/api/v1/bookmarks/${made.id}/read`, { token: other })).status).toBe(404);
    expect((await h.request("GET", `/api/v1/bookmarks/${made.id}`, { token: owner })).json.bookmark.lastReadAt).toBeNull();
  });
});
