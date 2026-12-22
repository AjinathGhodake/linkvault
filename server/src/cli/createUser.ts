// Usage: npm run create-user -- <email> <password> <name> [--admin]
// Handy when sign-ups are disabled. Uses the same DATA_DIR as the server.
import { eq } from "drizzle-orm";
import { hashPassword } from "../auth.js";
import { loadConfig } from "../config.js";
import { openDatabase } from "../db/index.js";
import { users } from "../db/schema.js";
import { newId, now } from "../util.js";

const [email, password, name, flag] = process.argv.slice(2);
if (!email || !password || !name) {
  console.error("Usage: npm run create-user -- <email> <password> <name> [--admin]");
  process.exit(1);
}
const { db, sqlite } = openDatabase(loadConfig().dbPath);
const normalised = email.trim().toLowerCase();
if (db.select().from(users).where(eq(users.email, normalised)).get()) {
  console.error(`A user with email ${normalised} already exists`);
  process.exit(1);
}
db.insert(users)
  .values({
    id: newId(),
    email: normalised,
    name,
    passwordHash: await hashPassword(password),
    role: flag === "--admin" ? "admin" : "user",
    createdAt: now(),
  })
  .run();
sqlite.close();
console.log(`Created ${flag === "--admin" ? "admin" : "user"} ${normalised}`);
