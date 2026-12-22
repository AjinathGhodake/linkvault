import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createHarness, type Harness } from "./helpers.js";

let h: Harness;
let webDir: string;
afterEach(async () => {
  await h?.close();
  fs.rmSync(webDir, { recursive: true, force: true });
});

describe("serving the Flutter web build", () => {
  it("serves files, falls back to index.html for app routes, and keeps API 404s as JSON", async () => {
    webDir = fs.mkdtempSync(path.join(os.tmpdir(), "linkvault-web-"));
    fs.writeFileSync(path.join(webDir, "index.html"), "<!doctype html><title>Linkvault</title><script src=flutter_bootstrap.js></script>");
    fs.writeFileSync(path.join(webDir, "flutter_bootstrap.js"), "console.log('boot')");
    fs.mkdirSync(path.join(webDir, "icons"));
    fs.writeFileSync(path.join(webDir, "icons", "Icon-192.png"), "png");
    h = await createHarness({ WEB_DIR: webDir });

    const root = await h.app.request("/");
    expect(root.status).toBe(200);
    expect(await root.text()).toContain("<title>Linkvault</title>");

    const js = await h.app.request("/flutter_bootstrap.js");
    expect(js.status).toBe(200);
    expect(js.headers.get("content-type")).toMatch(/javascript/);

    expect((await h.app.request("/icons/Icon-192.png")).status).toBe(200);

    const deep = await h.app.request("/some/client/route");
    expect(await deep.text()).toContain("<title>Linkvault</title>");

    // Unknown API paths never fall through to index.html: 401 without a token, JSON 404 with one.
    expect((await h.app.request("/api/v1/does-not-exist")).status).toBe(401);
    const token = await h.signup();
    const api404 = await h.app.request("/api/v1/does-not-exist", { headers: { authorization: `Bearer ${token}` } });
    expect(api404.status).toBe(404);
    expect(await api404.json()).toEqual({ error: "Not found" });
    expect((await h.app.request("/api/nope")).status).toBe(404);
  });

  it("explains itself when no web build is present", async () => {
    webDir = fs.mkdtempSync(path.join(os.tmpdir(), "linkvault-noweb-"));
    h = await createHarness({ WEB_DIR: path.join(webDir, "missing") });
    const res = await h.app.request("/");
    expect(await res.text()).toMatch(/Linkvault API .* is running/);
  });
});
