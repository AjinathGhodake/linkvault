import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { createHarness, FakeSummarizer, PNG_1PX, startTestSite, type Harness, type TestSite } from "./helpers.js";

let site: TestSite;
beforeAll(async () => {
  site = await startTestSite();
});
afterAll(async () => {
  await site.close();
});

let h: Harness;
afterEach(async () => {
  await h?.close();
});

describe("auth", () => {
  it("registers the first user as admin, logs in, and revokes tokens on logout", async () => {
    h = await createHarness();
    const info = await h.request("GET", "/api/v1/server-info");
    expect(info.json).toMatchObject({ hasUsers: false, signupsEnabled: true, ai: { provider: "none" } });

    const reg = await h.request("POST", "/api/v1/auth/register", {
      json: { email: "Ada@Example.com", password: "supersecret", name: "Ada", deviceName: "Pixel" },
    });
    expect(reg.status).toBe(201);
    expect(reg.json.user).toMatchObject({ email: "ada@example.com", role: "admin" });

    const second = await h.request("POST", "/api/v1/auth/register", {
      json: { email: "bob@example.com", password: "supersecret", name: "Bob" },
    });
    expect(second.json.user.role).toBe("user");

    const dup = await h.request("POST", "/api/v1/auth/register", {
      json: { email: "ADA@example.com", password: "supersecret", name: "Ada2" },
    });
    expect(dup.status).toBe(409);

    expect((await h.request("POST", "/api/v1/auth/login", { json: { email: "ada@example.com", password: "nope" } })).status).toBe(401);
    const login = await h.request("POST", "/api/v1/auth/login", { json: { email: "ada@example.com", password: "supersecret" } });
    expect(login.status).toBe(200);
    const token = login.json.token as string;

    expect((await h.request("GET", "/api/v1/auth/me", { token })).json.user.name).toBe("Ada");
    const tokens = await h.request("GET", "/api/v1/auth/tokens", { token });
    expect(tokens.json.items).toHaveLength(2);
    expect(tokens.json.items.filter((t: any) => t.current)).toHaveLength(1);

    await h.request("POST", "/api/v1/auth/logout", { token });
    expect((await h.request("GET", "/api/v1/auth/me", { token })).status).toBe(401);
    expect((await h.request("GET", "/api/v1/bookmarks")).status).toBe(401);
  });

  it("blocks new sign-ups when DISABLE_SIGNUPS is set (but still allows the first admin)", async () => {
    h = await createHarness({ DISABLE_SIGNUPS: "true" });
    await h.signup("first@example.com");
    const r = await h.request("POST", "/api/v1/auth/register", {
      json: { email: "late@example.com", password: "supersecret", name: "Late" },
    });
    expect(r.status).toBe(403);
    expect((await h.request("GET", "/api/v1/server-info")).json.signupsEnabled).toBe(false);
  });

  it("validates input", async () => {
    h = await createHarness();
    const r = await h.request("POST", "/api/v1/auth/register", { json: { email: "bad", password: "short", name: "" } });
    expect(r.status).toBe(400);
    expect(r.json.error).toMatch(/email/);
  });
});

describe("saving a link", () => {
  it("crawls the page, stores images, and writes an extractive summary without AI", async () => {
    h = await createHarness();
    const token = await h.signup();
    const created = await h.request("POST", "/api/v1/bookmarks", { token, json: { url: `${site.base}/moved#section`, note: "read later" } });
    expect(created.status).toBe(201);
    expect(created.json.bookmark).toMatchObject({ crawlStatus: "pending", summaryStatus: "pending", note: "read later" });
    const id = created.json.bookmark.id;

    await h.worker.drain();
    const { json } = await h.request("GET", `/api/v1/bookmarks/${id}`, { token });
    const b = json.bookmark;
    expect(b.url).toBe(`${site.base}/moved`); // fragment dropped
    expect(b.finalUrl).toBe(`${site.base}/article?from=moved`); // redirect followed
    expect(b).toMatchObject({
      title: "How Octopuses Taste With Their Arms",
      siteName: "Ocean Science Weekly",
      author: "Dana Reef",
      crawlStatus: "success",
      summaryStatus: "success",
      summaryModel: "extractive",
    });
    expect(b.summary).toMatch(/^Researchers found that octopus suckers/);
    expect(b.contentText).toContain("chemotactile receptors");
    expect(b.contentText).toContain("• Receptors sit in the suckers");
    expect(b.contentText).not.toContain("Home | News");
    expect(b.readingMinutes).toBe(1);
    expect(b.imageUrl).toMatch(/^\/api\/v1\/assets\/[0-9a-f-]{36}$/);
    expect(b.faviconUrl).toMatch(/^\/api\/v1\/assets\//);

    const img = await h.app.request(b.imageUrl);
    expect(img.status).toBe(200);
    expect(img.headers.get("content-type")).toBe("image/png");
    expect(Buffer.from(await img.arrayBuffer()).equals(PNG_1PX)).toBe(true);

    // Saving the same URL again returns the existing bookmark.
    const again = await h.request("POST", "/api/v1/bookmarks", { token, json: { url: `${site.base}/moved` } });
    expect(again.status).toBe(200);
    expect(again.json).toMatchObject({ alreadyExists: true, bookmark: { id } });

    // Deleting removes the bookmark and its image files.
    expect((await h.request("DELETE", `/api/v1/bookmarks/${id}`, { token })).status).toBe(200);
    expect((await h.request("GET", `/api/v1/bookmarks/${id}`, { token })).status).toBe(404);
    expect((await h.app.request(b.imageUrl)).status).toBe(404);
  });

  it("uses the AI summarizer, attaches AI tags, and keeps human tags on re-summarize", async () => {
    const ai = new FakeSummarizer();
    h = await createHarness({}, ai);
    const token = await h.signup();
    const created = await h.request("POST", "/api/v1/bookmarks", { token, json: { url: `${site.base}/article`, tags: ["#Must Read"] } });
    const id = created.json.bookmark.id;
    await h.worker.drain();

    let b = (await h.request("GET", `/api/v1/bookmarks/${id}`, { token })).json.bookmark;
    expect(b.summary).toBe("Summary of How Octopuses Taste With Their Arms.");
    expect(b.keyPoints).toEqual(["Point one", "Point two"]);
    expect(b.summaryModel).toBe("fake-model");
    const tagView = (tags: any[]) => tags.map((t) => `${t.name}:${t.attachedBy}`).sort();
    expect(tagView(b.tags)).toEqual(["biology:ai", "must read:human", "octopus:ai", "robotics:ai"]);
    expect(ai.calls[0]!.content).toContain("chemotactile");
    expect(ai.calls[0]!.existingTags).toContain("must read");

    // Human removes one AI tag and confirms another by adding it.
    b = (await h.request("POST", `/api/v1/bookmarks/${id}/tags`, { token, json: { add: ["octopus", "Marine"], remove: ["robotics"] } })).json.bookmark;
    expect(tagView(b.tags)).toEqual(["biology:ai", "marine:human", "must read:human", "octopus:human"]);

    // Re-summarizing replaces AI tags but keeps human ones.
    await h.request("POST", `/api/v1/bookmarks/${id}/summarize`, { token });
    await h.worker.drain();
    b = (await h.request("GET", `/api/v1/bookmarks/${id}`, { token })).json.bookmark;
    expect(tagView(b.tags)).toEqual(["biology:ai", "marine:human", "must read:human", "octopus:human", "robotics:ai"]);

    const tags = (await h.request("GET", "/api/v1/tags", { token })).json.items;
    expect(tags.find((t: any) => t.name === "octopus")).toMatchObject({ count: 1, aiCount: 0 });
  });

  it("handles failures: 404 pages, non-HTML files, and blocked private addresses", async () => {
    h = await createHarness({ CRAWLER_BLOCK_PRIVATE_IPS: "true" });
    const token = await h.signup();
    const blocked = (await h.request("POST", "/api/v1/bookmarks", { token, json: { url: `${site.base}/article` } })).json.bookmark;
    await h.worker.drain();
    const b = (await h.request("GET", `/api/v1/bookmarks/${blocked.id}`, { token })).json.bookmark;
    expect(b.crawlStatus).toBe("failed");
    expect(b.error).toMatch(/private network/);
    expect(b.summaryStatus).toBe("skipped");
    await h.close();

    h = await createHarness();
    const t2 = await h.signup();
    const missing = (await h.request("POST", "/api/v1/bookmarks", { token: t2, json: { url: `${site.base}/does-not-exist` } })).json.bookmark;
    const pdf = (await h.request("POST", "/api/v1/bookmarks", { token: t2, json: { url: `${site.base}/paper.pdf` } })).json.bookmark;
    await h.worker.drain();
    const m = (await h.request("GET", `/api/v1/bookmarks/${missing.id}`, { token: t2 })).json.bookmark;
    expect(m.crawlStatus).toBe("failed");
    expect(m.error).toMatch(/HTTP 404/);
    expect(site.hits.get("/does-not-exist")).toBe(1); // permanent error: not retried
    const p = (await h.request("GET", `/api/v1/bookmarks/${pdf.id}`, { token: t2 })).json.bookmark;
    expect(p).toMatchObject({ crawlStatus: "success", title: "paper.pdf", summaryStatus: "success" });
  });

  it("rejects bad URLs", async () => {
    h = await createHarness();
    const token = await h.signup();
    expect((await h.request("POST", "/api/v1/bookmarks", { token, json: { url: "javascript:alert(1)" } })).status).toBe(400);
    expect((await h.request("POST", "/api/v1/bookmarks", { token, json: { url: "not a url" } })).status).toBe(400);
    const ok = await h.request("POST", "/api/v1/bookmarks", { token, json: { url: "example.com/page" } });
    expect(ok.json.bookmark.url).toBe("https://example.com/page");
  });
});

describe("browsing", () => {
  it("paginates, filters, searches, and keeps users apart", async () => {
    h = await createHarness();
    const alice = await h.signup("alice@example.com");
    const bob = await h.signup("bob@example.com");
    const words = ["volcano", "glacier", "pancake", "satellite", "violin"];
    const ids: Record<string, string> = {};
    for (const w of words) {
      ids[w] = (await h.request("POST", "/api/v1/bookmarks", { token: alice, json: { url: `${site.base}/plain/${w}` } })).json.bookmark.id;
      await new Promise((r) => setTimeout(r, 3)); // distinct created_at
    }
    await h.request("POST", "/api/v1/bookmarks", { token: bob, json: { url: `${site.base}/plain/volcano` } });
    await h.worker.drain();

    // Pagination, newest first.
    const p1 = (await h.request("GET", "/api/v1/bookmarks?limit=2", { token: alice })).json;
    expect(p1.items.map((b: any) => b.title)).toEqual(["Page about violin", "Page about satellite"]);
    const p2 = (await h.request("GET", `/api/v1/bookmarks?limit=2&cursor=${encodeURIComponent(p1.nextCursor)}`, { token: alice })).json;
    expect(p2.items.map((b: any) => b.title)).toEqual(["Page about pancake", "Page about glacier"]);
    const p3 = (await h.request("GET", `/api/v1/bookmarks?limit=2&cursor=${encodeURIComponent(p2.nextCursor)}`, { token: alice })).json;
    expect(p3.items).toHaveLength(1);
    expect(p3.nextCursor).toBeNull();

    // Favourite + archive filters.
    await h.request("PATCH", `/api/v1/bookmarks/${ids.glacier}`, { token: alice, json: { favourited: true, note: "cold" } });
    await h.request("PATCH", `/api/v1/bookmarks/${ids.pancake}`, { token: alice, json: { archived: true } });
    const favs = (await h.request("GET", "/api/v1/bookmarks?favourited=true", { token: alice })).json.items;
    expect(favs.map((b: any) => b.id)).toEqual([ids.glacier]);
    const inbox = (await h.request("GET", "/api/v1/bookmarks?archived=false", { token: alice })).json.items;
    expect(inbox).toHaveLength(4);

    // Full-text search: content words, prefixes, notes; scoped to the user.
    const s1 = (await h.request("GET", "/api/v1/bookmarks?q=volcano", { token: alice })).json.items;
    expect(s1.map((b: any) => b.id)).toEqual([ids.volcano]);
    expect((await h.request("GET", "/api/v1/bookmarks?q=satel", { token: alice })).json.items[0].id).toBe(ids.satellite);
    expect((await h.request("GET", "/api/v1/bookmarks?q=cold", { token: alice })).json.items[0].id).toBe(ids.glacier);
    expect((await h.request("GET", `/api/v1/bookmarks?q=${encodeURIComponent('"); DROP TABLE x; --')}`, { token: alice })).status).toBe(200);
    expect((await h.request("GET", "/api/v1/bookmarks?q=volcano", { token: bob })).json.items).toHaveLength(1);
    expect((await h.request("GET", "/api/v1/bookmarks?q=violin", { token: bob })).json.items).toHaveLength(0);

    // Bob can't touch Alice's bookmark.
    expect((await h.request("GET", `/api/v1/bookmarks/${ids.violin}`, { token: bob })).status).toBe(404);
    expect((await h.request("DELETE", `/api/v1/bookmarks/${ids.violin}`, { token: bob })).status).toBe(404);
  });

  it("manages lists and tags", async () => {
    h = await createHarness();
    const token = await h.signup();
    const a = (await h.request("POST", "/api/v1/bookmarks", { token, json: { url: `${site.base}/plain/alpha`, tags: ["Science"] } })).json.bookmark;
    const b = (await h.request("POST", "/api/v1/bookmarks", { token, json: { url: `${site.base}/plain/beta`, tags: ["science", "ideas"] } })).json.bookmark;

    const list = (await h.request("POST", "/api/v1/lists", { token, json: { name: "Weekend reading", icon: "📚" } })).json.list;
    expect(list).toMatchObject({ name: "Weekend reading", icon: "📚", count: 0 });
    await h.request("POST", `/api/v1/lists/${list.id}/bookmarks/${a.id}`, { token });
    const inList = (await h.request("GET", `/api/v1/bookmarks?listId=${list.id}`, { token })).json.items;
    expect(inList.map((x: any) => x.id)).toEqual([a.id]);
    expect(inList[0].listIds).toEqual([list.id]);

    const list2 = (await h.request("POST", "/api/v1/lists", { token, json: { name: "Work" } })).json.list;
    const moved = (await h.request("PUT", `/api/v1/bookmarks/${b.id}/lists`, { token, json: { listIds: [list.id, list2.id] } })).json.bookmark;
    expect(moved.listIds.sort()).toEqual([list.id, list2.id].sort());
    const lists = (await h.request("GET", "/api/v1/lists", { token })).json.items;
    expect(lists.find((l: any) => l.id === list.id).count).toBe(2);

    // Tag names are case-insensitive; renaming onto an existing tag merges.
    const tags = (await h.request("GET", "/api/v1/tags", { token })).json.items;
    expect(tags.map((t: any) => `${t.name}:${t.count}`)).toEqual(["ideas:1", "science:2"]);
    const ideas = tags.find((t: any) => t.name === "ideas");
    await h.request("PATCH", `/api/v1/tags/${ideas.id}`, { token, json: { name: "Science" } });
    const after = (await h.request("GET", "/api/v1/tags", { token })).json.items;
    expect(after.map((t: any) => `${t.name}:${t.count}`)).toEqual(["science:2"]);
    const byTag = (await h.request("GET", `/api/v1/bookmarks?tagId=${after[0].id}`, { token })).json.items;
    expect(byTag).toHaveLength(2);

    await h.request("DELETE", `/api/v1/lists/${list.id}`, { token });
    expect((await h.request("GET", `/api/v1/bookmarks/${a.id}`, { token })).json.bookmark.listIds).toEqual([]);
  });
});

describe("import and export", () => {
  it("imports Netscape HTML (folders become tags), Karakeep JSON and URL lists, skipping duplicates", async () => {
    h = await createHarness({ RUN_WORKERS: "false" });
    const token = await h.signup();
    const netscape = `<!DOCTYPE NETSCAPE-Bookmark-file-1>
<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">
<TITLE>Bookmarks</TITLE>
<H1>Bookmarks</H1>
<DL><p>
  <DT><H3 ADD_DATE="1700000000">Bookmarks bar</H3>
  <DL><p>
    <DT><H3>Recipes</H3>
    <DL><p>
      <DT><A HREF="https://food.example.com/dal" ADD_DATE="1700000001" TAGS="indian,lentils">Dal makhani</A>
      <DD>Grandma's version
    </DL><p>
    <DT><A HREF="https://news.example.com/" ADD_DATE="1700000002">News</A>
  </DL><p>
  <DT><A HREF="javascript:void(0)">Bookmarklet</A>
</DL><p>`;
    const r1 = await h.request("POST", "/api/v1/import", { token, body: netscape, headers: { "content-type": "text/html" } });
    expect(r1.json).toMatchObject({ format: "netscape", found: 2, imported: 2, skipped: 0 });

    const karakeep = JSON.stringify({
      bookmarks: [
        { createdAt: 1710000000, title: "Dal again", tags: ["dupe"], content: { type: "link", url: "https://food.example.com/dal" }, note: null },
        { createdAt: 1710000001, title: "Rust book", tags: ["rust", "programming"], content: { type: "link", url: "https://doc.rust-lang.org/book/" }, note: "ch. 4", archived: true },
        { createdAt: 1710000002, title: "A note", tags: [], content: { type: "text", text: "just text" } },
      ],
    });
    const form = new FormData();
    form.append("file", new Blob([karakeep], { type: "application/json" }), "karakeep-export.json");
    const r2 = await h.request("POST", "/api/v1/import", { token, body: form });
    expect(r2.json).toMatchObject({ format: "json", found: 2, imported: 1, skipped: 1 });

    const r3 = await h.request("POST", "/api/v1/import", { token, body: "https://a.example.com/1\nsome text https://b.example.com/2 more\n\n", headers: { "content-type": "text/plain" } });
    expect(r3.json).toMatchObject({ format: "text", imported: 2 });

    const all = (await h.request("GET", "/api/v1/bookmarks?limit=100", { token })).json.items;
    expect(all).toHaveLength(5);
    const dal = all.find((b: any) => b.url === "https://food.example.com/dal");
    expect(dal).toMatchObject({ title: "Dal makhani", note: "Grandma's version", createdAt: new Date(1700000001000).toISOString() });
    expect(dal.tags.map((t: any) => t.name).sort()).toEqual(["indian", "lentils", "recipes"]);
    const rust = all.find((b: any) => b.url === "https://doc.rust-lang.org/book/");
    expect(rust).toMatchObject({ archived: true, note: "ch. 4" });
    expect(h.ctx.queue.pendingCount()).toBe(5);

    const exp = await h.request("GET", "/api/v1/export", { token });
    expect(exp.res.headers.get("content-disposition")).toMatch(/linkvault-export/);
    expect(exp.json.bookmarks).toHaveLength(5);
    expect(exp.json.bookmarks[0]).toHaveProperty("tags");
  });
});
