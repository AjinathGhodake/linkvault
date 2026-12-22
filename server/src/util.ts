import crypto from "node:crypto";
import { HTTPException } from "hono/http-exception";

export const newId = () => crypto.randomUUID();
export const now = () => Date.now();

export function notFound(what = "Resource"): never {
  throw new HTTPException(404, { message: `${what} not found` });
}

export function badRequest(message: string): never {
  throw new HTTPException(400, { message });
}

/** Normalises a user-supplied URL: adds https:// when missing, drops the fragment, validates http(s). */
export function normaliseUrl(input: string): string {
  let raw = input.trim();
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(raw)) raw = `https://${raw}`;
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    badRequest("Not a valid URL");
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") badRequest("Only http and https links can be saved");
  if (!u.hostname.includes(".") && u.hostname !== "localhost") badRequest("Not a valid URL");
  u.hash = "";
  return u.toString();
}

/** Lower-cases and tidies a tag name. Returns null when nothing usable is left. */
export function cleanTagName(input: string): string | null {
  const t = input
    .replace(/^#+/, "")
    .replace(/[\s_]+/g, " ")
    .trim()
    .toLowerCase()
    .slice(0, 40);
  return t.length ? t : null;
}

export function truncate(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max)}…`;
}
