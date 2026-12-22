import { and, count, eq, ne } from "drizzle-orm";
import type { Context } from "hono";
import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { z } from "zod";
import { hashPassword, issueToken, publicUser, requireAuth, revokeToken, verifyPassword, type AuthVars } from "../auth.js";
import type { AppContext } from "../context.js";
import { apiTokens, users } from "../db/schema.js";
import { newId, now } from "../util.js";
import { parseBody } from "./validate.js";

const registerSchema = z.object({
  email: z.email().max(200),
  password: z.string().min(8, "Password must be at least 8 characters").max(200),
  name: z.string().trim().min(1).max(100),
  deviceName: z.string().max(100).optional(),
});

const loginSchema = z.object({
  email: z.string().min(1),
  password: z.string().min(1),
  deviceName: z.string().max(100).optional(),
});

const MAX_WRONG_PASSWORDS = 10;
const WINDOW_MS = 15 * 60_000;

/** The connecting address. Behind a reverse proxy every client shares the proxy's address. */
const clientAddress = (c: Context) =>
  (c.env as { incoming?: { socket?: { remoteAddress?: string } } } | undefined)?.incoming?.socket?.remoteAddress ?? "unknown";

/** Counts wrong passwords per address, in memory: a restart clears it. */
function loginLimiter() {
  const seen = new Map<string, { count: number; until: number }>();
  return {
    /** Takes one attempt before the password is checked, so parallel guesses cannot slip past. */
    take(key: string) {
      for (const [k, v] of seen) if (v.until <= now()) seen.delete(k);
      const entry = seen.get(key) ?? { count: 0, until: now() + WINDOW_MS };
      if (entry.count >= MAX_WRONG_PASSWORDS) {
        throw new HTTPException(429, { message: "Too many wrong passwords. Try again in 15 minutes." });
      }
      entry.count++;
      seen.set(key, entry);
    },
    /** Gives the attempt back after a correct password. */
    refund(key: string) {
      const entry = seen.get(key);
      if (entry) entry.count--;
    },
  };
}

export function authRoutes(ctx: AppContext) {
  const r = new Hono<{ Variables: AuthVars }>();
  const { db } = ctx;
  const attempts = loginLimiter();

  r.post("/register", async (c) => {
    const body = await parseBody(c, registerSchema);
    const userCount = db.select({ n: count() }).from(users).get()?.n ?? 0;
    if (userCount > 0 && ctx.config.DISABLE_SIGNUPS) throw new HTTPException(403, { message: "Sign-ups are disabled on this server" });
    const email = body.email.trim().toLowerCase();
    if (db.select({ id: users.id }).from(users).where(eq(users.email, email)).get()) {
      throw new HTTPException(409, { message: "An account with this email already exists" });
    }
    const user = {
      id: newId(),
      email,
      name: body.name,
      passwordHash: await hashPassword(body.password),
      // The first account on a fresh server becomes the admin.
      role: userCount === 0 ? ("admin" as const) : ("user" as const),
      createdAt: now(),
    };
    db.insert(users).values(user).run();
    const token = issueToken(db, user.id, body.deviceName ?? "Unknown device");
    return c.json({ token, user: publicUser(user) }, 201);
  });

  r.post("/login", async (c) => {
    const body = await parseBody(c, loginSchema);
    const from = clientAddress(c);
    attempts.take(from);
    const user = db.select().from(users).where(eq(users.email, body.email.trim().toLowerCase())).get();
    if (!user || !(await verifyPassword(body.password, user.passwordHash))) {
      throw new HTTPException(401, { message: "Wrong email or password" });
    }
    attempts.refund(from);
    const token = issueToken(db, user.id, body.deviceName ?? "Unknown device");
    return c.json({ token, user: publicUser(user) });
  });

  r.use("/me", requireAuth(db));
  r.use("/logout", requireAuth(db));
  r.use("/tokens", requireAuth(db));
  r.use("/password", requireAuth(db));

  r.get("/me", (c) => c.json({ user: publicUser(c.get("user")) }));

  r.post("/logout", (c) => {
    revokeToken(db, c.get("tokenId"));
    return c.json({ ok: true });
  });

  /** Signed-in devices. */
  r.get("/tokens", (c) => {
    const rows = db
      .select({ id: apiTokens.id, name: apiTokens.name, createdAt: apiTokens.createdAt, lastUsedAt: apiTokens.lastUsedAt })
      .from(apiTokens)
      .where(eq(apiTokens.userId, c.get("user").id))
      .all();
    return c.json({
      items: rows.map((t) => ({
        ...t,
        current: t.id === c.get("tokenId"),
        createdAt: new Date(t.createdAt).toISOString(),
        lastUsedAt: t.lastUsedAt ? new Date(t.lastUsedAt).toISOString() : null,
      })),
    });
  });

  r.post("/password", async (c) => {
    const body = await parseBody(c, z.object({ currentPassword: z.string(), newPassword: z.string().min(8).max(200) }));
    const user = c.get("user");
    if (!(await verifyPassword(body.currentPassword, user.passwordHash))) {
      throw new HTTPException(401, { message: "Current password is wrong" });
    }
    db.update(users).set({ passwordHash: await hashPassword(body.newPassword) }).where(eq(users.id, user.id)).run();
    // Sign out every other device.
    db.delete(apiTokens).where(and(eq(apiTokens.userId, user.id), ne(apiTokens.id, c.get("tokenId")))).run();
    return c.json({ ok: true });
  });

  return r;
}
