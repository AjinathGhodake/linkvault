import fs from "node:fs";
import path from "node:path";
import { serveStatic } from "@hono/node-server/serve-static";
import { count } from "drizzle-orm";
import { Hono } from "hono";
import { cors } from "hono/cors";
import { HTTPException } from "hono/http-exception";
import { requireAuth, type AuthVars } from "./auth.js";
import { VERSION, type AppContext } from "./context.js";
import { users } from "./db/schema.js";
import { authRoutes } from "./routes/auth.js";
import { bookmarkRoutes } from "./routes/bookmarks.js";
import { assetRoutes, importExportRoutes } from "./routes/misc.js";
import { listRoutes, tagRoutes } from "./routes/tagsLists.js";

export function createApp(ctx: AppContext) {
  const app = new Hono<{ Variables: AuthVars }>();
  const origins = ctx.config.CORS_ORIGINS.split(",").map((s) => s.trim());

  app.use(
    "/api/*",
    cors({
      origin: origins.includes("*") ? "*" : origins,
      allowHeaders: ["authorization", "content-type"],
      allowMethods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
      maxAge: 86400,
    }),
  );

  app.onError((err, c) => {
    if (err instanceof HTTPException) return c.json({ error: err.message }, err.status);
    console.error("[api] unhandled error:", err);
    return c.json({ error: "Internal server error" }, 500);
  });

  app.get("/api/health", (c) => c.json({ ok: true, version: VERSION }));

  /** Public info the apps read before login. */
  app.get("/api/v1/server-info", (c) => {
    const hasUsers = (ctx.db.select({ n: count() }).from(users).get()?.n ?? 0) > 0;
    const model =
      ctx.config.AI_PROVIDER === "openai"
        ? ctx.config.OPENAI_MODEL
        : ctx.config.AI_PROVIDER === "anthropic"
          ? ctx.config.ANTHROPIC_MODEL
          : ctx.config.AI_PROVIDER === "ollama"
            ? ctx.config.OLLAMA_MODEL
            : ctx.config.AI_PROVIDER === "claude-code"
              ? ctx.config.CLAUDE_CODE_MODEL
              : null;
    return c.json({
      name: "Linkvault",
      version: VERSION,
      signupsEnabled: !hasUsers || !ctx.config.DISABLE_SIGNUPS,
      hasUsers,
      ai: { provider: ctx.config.AI_PROVIDER, model },
    });
  });

  app.route("/api/v1/auth", authRoutes(ctx));
  app.route("/api/v1/assets", assetRoutes(ctx));

  const authed = new Hono<{ Variables: AuthVars }>();
  authed.use("*", requireAuth(ctx.db));
  authed.route("/bookmarks", bookmarkRoutes(ctx));
  authed.route("/tags", tagRoutes(ctx));
  authed.route("/lists", listRoutes(ctx));
  authed.route("/", importExportRoutes(ctx));
  app.route("/api/v1", authed);

  app.all("/api/*", (c) => c.json({ error: "Not found" }, 404));

  // Serve the Flutter web build (if present) with a fallback to index.html for client-side routes.
  const webDir = ctx.config.WEB_DIR;
  const indexFile = path.join(webDir, "index.html");
  if (fs.existsSync(indexFile)) {
    const rel = path.relative(process.cwd(), webDir) || ".";
    app.use("/*", serveStatic({ root: rel }));
    app.get("*", (c) => c.html(fs.readFileSync(indexFile, "utf8")));
  } else {
    app.get("/", (c) =>
      c.text(`Linkvault API ${VERSION} is running. Build the Flutter web app into ${webDir} to serve the website here.`),
    );
  }

  return app;
}
