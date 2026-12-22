# Linkvault

Self-hosted app for saving links and reading AI summaries: a Node/TypeScript server (Hono, SQLite) and one Flutter client for Android, iOS and web.

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

`README.md` has the API table, environment variables, Docker quick start and roadmap.

## Commands

Server (`cd server`, Node 22+):

```bash
npm install
npm run dev          # tsx watch, http://localhost:3000, data in ./data
npm test             # vitest, no external network or API keys needed
npx vitest run test/api.test.ts -t "paginates, filters"   # one test
npm run typecheck    # covers src and test
npm run build        # tsc to dist/, src only
npm run create-user -- a@example.com 'password' Name --admin
```

There is no server linter.

App (`cd app`, Flutter 3.24+):

```bash
./tool/setup_platforms.sh                 # once, before running or building
flutter analyze
flutter test
flutter test test/models_test.dart --plain-name "parses a full server bookmark"
flutter run -d chrome                     # server address: http://localhost:3000
```

Whole stack: `docker compose up -d --build` (needs `.env`, copied from `.env.example`). The image builds the Flutter web app and serves it from the Node server.

## Server architecture

`src/index.ts` wires config, DB, queue, summarizer and worker into an `AppContext`, which `createApp` (`src/app.ts`) and the job handlers receive. Tests build the same context in `test/helpers.ts`, so a new dependency has to be added in both places. The package is ESM with NodeNext resolution: relative imports end in `.js`.

**Save pipeline.** A request only writes the row and enqueues a job. `src/workers/handlers.ts` runs `crawl`, which enqueues `summarize`.

- The queue (`src/queue.ts`) is a table in the same SQLite file. Enqueuing replaces a not-yet-started job of the same type for the same bookmark. Higher priority runs first: hand saves are above imports.
- Routes call `ctx.worker?.nudge()` after enqueuing. The worker is absent when `RUN_WORKERS=false`.
- Handlers record `failed` on the bookmark only on the last attempt. `FetchError` and `AiError` carry a `permanent` flag that stops retries.
- A failed crawl still enqueues `summarize`, using whatever title and URL are known.
- `crawlStatus` / `summaryStatus` drive the client: the feed polls bookmarks while either is `pending`.

**Database.** `migrations/NNNN_*.sql` is the source of truth and is applied at startup. `src/db/schema.ts` is a hand-kept Drizzle mirror, so a schema change means a new migration and a matching edit there.

- Search uses raw SQL over the external-content `bookmarks_fts` table. A new searchable column needs the FTS table and all three triggers rebuilt, and the positional `bm25()` weights in `searchBookmarks` updated.
- `db` (Drizzle) and `sqlite` (better-sqlite3) share one connection, and transaction callbacks must be synchronous.
- Deleting rows cascades to `assets`, but the files in `DATA_DIR/assets` have to be removed in code.

**Rules to keep.**

- Every query on user data is scoped by `userId`. Another user's id returns 404 (`getOwnedBookmark`, `getOwnedList`).
- Tags record `attachedBy`. Re-summarizing replaces only `ai` tags, and AI never downgrades a `human` tag.
- Outbound page and image fetches go through `safeFetch`, which checks each redirect hop against private addresses.
- `GET /api/v1/assets/:id` is deliberately unauthenticated (random ids).
- A new AI provider implements `Summarizer` in `src/ai/`, with prompt and reply parsing shared through `prompt.ts`. It also needs `config.ts` and the model name in `server-info` (`app.ts`).
- A new environment variable goes in `src/config.ts`, `.env.example` and the README table.

## App architecture

Two `ChangeNotifier`s provided with `provider`: `Session` (server URL, token, user, `ApiClient`) and `Library` (tags, lists, and change signals for open feeds). After an add or delete call `Library.changed()` so feeds reload; after editing one bookmark call `Library.updated()` so they patch it in place.

Changes that span server and app:

- Bookmark JSON comes from `serializeBookmark` (`server/src/services/bookmarks.ts`) and is parsed in `app/lib/api/models.dart`.
- `FeedFilter.matches` in `models.dart` repeats the server's list filtering, to drop items from a view after an edit.

**Platform folders.** `tool/setup_platforms.sh` runs `flutter create` and then overwrites Android files from `platform_overrides/`, so make Android changes in `platform_overrides/`, not in `app/android/`. Keep `setup_platforms.ps1` in step with the `.sh`. Sharing into the app arrives by a method channel on Android (`MainActivity.kt` → `util/share_receiver.dart`) and by `share_target` query parameters in the installed web app (`web/manifest.json`).
