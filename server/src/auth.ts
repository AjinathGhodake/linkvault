import crypto from "node:crypto";
import { promisify } from "node:util";
import { eq } from "drizzle-orm";
import { createMiddleware } from "hono/factory";
import { HTTPException } from "hono/http-exception";
import type { DB } from "./db/index.js";
import { apiTokens, users, type User } from "./db/schema.js";
import { newId, now } from "./util.js";

const scrypt = promisify(crypto.scrypt) as (pw: string, salt: Buffer, len: number, opts: crypto.ScryptOptions) => Promise<Buffer>;
const SCRYPT = { N: 16384, r: 8, p: 1 } as const;
const KEY_LEN = 64;

/** Format: scrypt$N$r$p$saltB64$hashB64 */
export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.randomBytes(16);
  const hash = await scrypt(password, salt, KEY_LEN, SCRYPT);
  return ["scrypt", SCRYPT.N, SCRYPT.r, SCRYPT.p, salt.toString("base64"), hash.toString("base64")].join("$");
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [algo, n, r, p, saltB64, hashB64] = stored.split("$");
  if (algo !== "scrypt" || !n || !r || !p || !saltB64 || !hashB64) return false;
  const expected = Buffer.from(hashB64, "base64");
  const actual = await scrypt(password, Buffer.from(saltB64, "base64"), expected.length, {
    N: Number(n),
    r: Number(r),
    p: Number(p),
  });
  return crypto.timingSafeEqual(expected, actual);
}

const sha256 = (s: string) => crypto.createHash("sha256").update(s).digest("hex");

/** Creates a new bearer token for the user and returns the plain value (shown once). */
export function issueToken(db: DB, userId: string, name: string): string {
  const token = `lv_${crypto.randomBytes(32).toString("base64url")}`;
  db.insert(apiTokens)
    .values({ id: newId(), userId, tokenHash: sha256(token), name: name.slice(0, 100), createdAt: now() })
    .run();
  return token;
}

export function revokeToken(db: DB, tokenId: string) {
  db.delete(apiTokens).where(eq(apiTokens.id, tokenId)).run();
}

export function publicUser(u: User) {
  return { id: u.id, email: u.email, name: u.name, role: u.role, createdAt: new Date(u.createdAt).toISOString() };
}

export type AuthVars = { user: User; tokenId: string };

export const requireAuth = (db: DB) =>
  createMiddleware<{ Variables: AuthVars }>(async (c, next) => {
    const header = c.req.header("authorization") ?? "";
    const match = /^Bearer\s+(.+)$/i.exec(header);
    if (!match?.[1]) throw new HTTPException(401, { message: "Missing bearer token" });
    const row = db
      .select({ user: users, tokenId: apiTokens.id, lastUsedAt: apiTokens.lastUsedAt })
      .from(apiTokens)
      .innerJoin(users, eq(users.id, apiTokens.userId))
      .where(eq(apiTokens.tokenHash, sha256(match[1].trim())))
      .get();
    if (!row) throw new HTTPException(401, { message: "Invalid or expired token" });
    // Touch at most once a minute to avoid a write per request.
    if (!row.lastUsedAt || now() - row.lastUsedAt > 60_000) {
      db.update(apiTokens).set({ lastUsedAt: now() }).where(eq(apiTokens.id, row.tokenId)).run();
    }
    c.set("user", row.user);
    c.set("tokenId", row.tokenId);
    await next();
  });
