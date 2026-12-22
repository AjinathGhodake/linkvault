# Linkvault

A self-hosted app for saving links and reading AI summaries, with an Android/iOS app and a website.
It's inspired by [Karakeep](https://github.com/karakeep-app/karakeep) but written from scratch and focused on one job: **save a link, get a short summary, key points and tags, and find it again later.**

- **Server:** Node.js + TypeScript (Hono), SQLite with full-text search, a built-in background job queue
- **Apps:** one Flutter codebase for Android, iOS and the web
- **AI:** pluggable. Use OpenAI (or any OpenAI-compatible API), Anthropic Claude, local Ollama, or no AI at all
- **Deploy:** one Docker container that serves the API and the website

```
 Flutter app (Android / iOS / Web)
        │  REST + bearer token
        ▼
 ┌────────────────────────── linkvault container ──────────────────────────┐
 │  Hono API  ─────────────►  SQLite (bookmarks, tags, lists, FTS5 index)  │
 │     │ enqueue                    ▲                                       │
 │     ▼                            │                                       │
 │  Job queue (in SQLite) ──► crawl worker ──► summarize worker ──► AI API  │
 │                            fetch page,      summary, key points,  (OpenAI │
 │                            Readability,     auto-tags             Claude, │
 │                            save images                            Ollama) │
 │  Static files: Flutter web build at  /                                   │
 └──────────────────────────────────────────────────────────────────────────┘
```

## What it does

| | Linkvault (this MVP) | Karakeep |
|---|---|---|
| Save links from web / Android share sheet / installed web app | ✅ | ✅ |
| Fetch title, description, banner image, favicon | ✅ | ✅ |
| Readable text extraction (Mozilla Readability) | ✅ | ✅ |
| AI summary + key points | ✅ | ✅ (summary) |
| AI auto-tagging that reuses your existing tags | ✅ | ✅ |
| OpenAI / OpenAI-compatible / Claude / Ollama / no-AI | ✅ | OpenAI-compatible, Ollama |
| Full-text search (titles, summaries, notes, page text) | ✅ SQLite FTS5 | ✅ Meilisearch |
| Favourites, archive, notes, lists, tag rename/merge | ✅ | ✅ |
| Multi-user with email/password, per-device tokens | ✅ | ✅ (+ SSO) |
| Import from Karakeep / browsers / Pocket / Raindrop (HTML), JSON, URL lists | ✅ | ✅ |
| JSON export | ✅ | ✅ |
| Notes/images/PDF bookmarks, highlights, RSS, OCR, browser extension, full-page archive, rules, sharing | Roadmap | ✅ |

## Quick start (Docker)

```bash
cp .env.example .env          # then pick an AI provider (optional)
docker compose up -d --build
```

Open http://localhost:3000 and create an account. **The first account becomes the admin.** Once your accounts exist, set `DISABLE_SIGNUPS=true` in `.env` and restart.

To turn on AI summaries, edit `.env`. Here's Claude as an example:

```env
AI_PROVIDER=anthropic
ANTHROPIC_API_KEY=sk-ant-...
```

Or OpenAI: `AI_PROVIDER=openai` + `OPENAI_API_KEY`. Or local and free with Ollama:

```bash
docker compose --profile ollama up -d
docker compose exec ollama ollama pull llama3.2
# .env: AI_PROVIDER=ollama  OLLAMA_BASE_URL=http://ollama:11434
docker compose up -d
```

Put it behind a reverse proxy with HTTPS (Caddy, Traefik, nginx) before using it over the internet.

## Mobile app (Android / iOS)

You need the [Flutter SDK](https://docs.flutter.dev/get-started/install) (3.24 or newer).

```bash
cd app
./tool/setup_platforms.sh      # Windows: ./tool/setup_platforms.ps1
flutter run                    # on a connected phone or emulator
flutter build apk --release    # Android APK in build/app/outputs/flutter-apk/
```

`setup_platforms` runs `flutter create` to generate the `android/`, `ios/` and `web/` scaffolding, then applies Linkvault's Android changes: **Share → Linkvault** from any app, the INTERNET permission for release builds, and plain-http access to LAN servers.

On first launch, enter your server address (e.g. `links.example.com`, or `192.168.1.20:3000` on your home network) and sign in.

**Sharing on iOS** needs a Share Extension target, added in Xcode. It's on the roadmap. Until then, iOS users can copy a link: the "Save link" dialog fills itself from the clipboard.

## Development

**Server** (Node 22+):

```bash
cd server
npm install
npm run dev          # http://localhost:3000, data in ./data
npm test             # auth, crawling, AI providers & tagging, search, lists, import, static web app
npm run typecheck
```

**Web app against the dev server:**

```bash
cd app
./tool/setup_platforms.sh
flutter run -d chrome      # enter http://localhost:3000 as the server address
```

To serve your own web build from the Node server: `flutter build web` and then copy `app/build/web` to `server/public`.

**Create a user from the command line** (useful when sign-ups are off):

```bash
cd server && npm run create-user -- alice@example.com 'a-long-password' Alice --admin
# Docker: docker compose exec linkvault node dist/cli/createUser.js alice@example.com 'pw' Alice
```

## Configuration

All settings are environment variables (see `.env.example`).

| Variable | Default | |
|---|---|---|
| `PORT` | `3000` | |
| `DATA_DIR` | `./data` (`/data` in Docker) | SQLite database + downloaded images |
| `DISABLE_SIGNUPS` | `false` | The first account can always be created |
| `CORS_ORIGINS` | `*` | Comma-separated list, for browsers calling the API from another origin |
| `AI_PROVIDER` | `none` | `none`, `openai`, `anthropic`, `ollama`, `claude-code` |
| `AI_SUMMARY_LANGUAGE` | `English` | Language of summaries and key points |
| `AI_MAX_TAGS` | `5` | |
| `AI_MAX_INPUT_CHARS` | `12000` | Page text sent to the model. Lower is cheaper. |
| `OPENAI_API_KEY` / `OPENAI_MODEL` / `OPENAI_BASE_URL` | – / `gpt-5-mini` / OpenAI | Set the base URL for OpenRouter, Groq, LM Studio, vLLM… |
| `ANTHROPIC_API_KEY` / `ANTHROPIC_MODEL` | – / `claude-haiku-5-5` | |
| `CLAUDE_CODE_OAUTH_TOKEN` / `CLAUDE_CODE_MODEL` / `CLAUDE_CODE_BIN` | – / `sonnet` / `claude` | Claude subscription via Claude Code; token from `claude setup-token`. Docker also needs `INSTALL_CLAUDE_CODE=true` |
| `HOST_PORT` | `3000` | Docker Compose only |
| `REEL_TRANSCRIBE` / `REEL_PYTHON` / `WHISPER_MODEL` | `false` / `python3` / `small` | Instagram reels: caption and speech transcript. Docker also needs `INSTALL_REEL_TOOLS=true` and `REEL_PYTHON=/opt/reel/bin/python` |
| `X_OEMBED_URL` | `https://publish.x.com/oembed` | Where posts on X are read from. Long posts come back cut off |
| `OLLAMA_BASE_URL` / `OLLAMA_MODEL` | `http://localhost:11434` / `llama3.2` | |
| `WORKER_CONCURRENCY` | `2` | Pages crawled/summarized in parallel |
| `RUN_WORKERS` | `true` | Set `false` to run API-only replicas |
| `CRAWLER_TIMEOUT_MS` | `20000` | |
| `CRAWLER_BLOCK_PRIVATE_IPS` | `true` | Refuses links that resolve to LAN/localhost addresses |
| `CRAWLER_DOWNLOAD_IMAGES` | `true` | Stores banner images and favicons locally |

## API

Every endpoint except `server-info`, `register`, `login` and `assets` needs `Authorization: Bearer <token>`. You get a token from `register` or `login`.

| Method | Path | |
|---|---|---|
| GET | `/api/health` | Liveness |
| GET | `/api/v1/server-info` | Version, whether sign-ups are open, AI provider |
| POST | `/api/v1/auth/register` | `{email, password, name, deviceName?}` → `{token, user}` |
| POST | `/api/v1/auth/login` | `{email, password, deviceName?}` → `{token, user}` |
| GET | `/api/v1/auth/me` · `/auth/tokens` | Current user · signed-in devices |
| POST | `/api/v1/auth/logout` · `/auth/password` | Revoke this token · change password (signs out other devices) |
| GET | `/api/v1/bookmarks` | `?q=&tagId=&listId=&favourited=&archived=&limit=&cursor=` → `{items, nextCursor}` |
| POST | `/api/v1/bookmarks` | `{url, title?, note?, tags?, listId?}`. Returns the existing bookmark (`alreadyExists: true`) for duplicates |
| GET/PATCH/DELETE | `/api/v1/bookmarks/:id` | PATCH `{title?, note?, favourited?, archived?}` |
| POST | `/api/v1/bookmarks/:id/read` | Record that you opened the link (`lastReadAt`) |
| POST | `/api/v1/bookmarks/:id/refresh` | Re-crawl and re-summarize |
| POST | `/api/v1/bookmarks/:id/summarize` | New summary and AI tags (keeps your own tags) |
| POST | `/api/v1/bookmarks/:id/tags` | `{add: [names], remove: [ids or names]}` |
| PUT | `/api/v1/bookmarks/:id/lists` | `{listIds: [...]}` |
| GET / PATCH / DELETE | `/api/v1/tags`, `/api/v1/tags/:id` | Renaming onto an existing tag merges the two |
| GET / POST / PATCH / DELETE | `/api/v1/lists`, `/api/v1/lists/:id` | `{name, icon}` |
| POST / DELETE | `/api/v1/lists/:id/bookmarks/:bookmarkId` | |
| POST | `/api/v1/import` | Multipart `file`, or the raw file as the body |
| GET | `/api/v1/export` | Everything as JSON |
| GET | `/api/v1/assets/:id` | Stored banner/favicon images |

Save a link from a script or an iOS Shortcut:

```bash
curl -X POST https://links.example.com/api/v1/bookmarks \
  -H "Authorization: Bearer $TOKEN" -H 'content-type: application/json' \
  -d '{"url":"https://example.com/article"}'
```

## Moving from Karakeep

1. In Karakeep, go to **Settings → Import / Export** and export your bookmarks (HTML or JSON).
2. In Linkvault, go to **Settings → Import bookmarks** and pick the file.

Titles, tags, notes, archived state and save dates are kept. In browser HTML exports, folder names become tags. Every imported link is crawled and summarized in the background. Imports queue behind links you save by hand, so new saves never wait.

## How it works

1. **Save:** `POST /bookmarks` normalises the URL (adds `https://`, drops the `#fragment`) and returns the existing bookmark for duplicates. Otherwise it stores the link and queues a `crawl` job.
2. **Crawl:** the page is fetched with a timeout and a size cap. Redirects are followed manually so each hop can be checked against private address ranges. Metadata comes from OpenGraph, Twitter cards and JSON-LD, and the article text from Mozilla Readability. Banner images and favicons are downloaded, so cards don't depend on third-party hotlinking. A `summarize` job is queued next.
3. **Summarize:** the title, description, the first 12k characters of text and your 60 most-used tags go to the configured model. It must answer in strict JSON: `{summary, keyPoints, tags}`. Replies are validated and tags are normalised. Re-summarizing replaces only AI-added tags; tags you added or confirmed are kept.
4. **Jobs** live in SQLite, so they survive restarts. Failures retry with backoff (15s, 30s, 60s). Permanent errors (HTTP 404, bad API key) stop immediately and show on the card.
5. **Search** uses an FTS5 index kept in sync by triggers. Results are ranked with BM25 and weighted toward title, summary and note.

## Project layout

```
server/
  migrations/0001_init.sql   schema + FTS5 triggers (add 0002_*.sql for changes)
  src/index.ts               entry: config, DB, worker, HTTP server
  src/app.ts                 routes, CORS, errors, static web app
  src/routes/                auth, bookmarks, tags & lists, import/export, assets
  src/services/bookmarks.ts  create / list / search / tag logic
  src/queue.ts               durable SQLite job queue + worker
  src/crawler/               safe fetch + metadata/Readability extraction
  src/ai/                    prompt + OpenAI / Anthropic / Ollama / extractive summarizers
  src/importers/             Netscape HTML, Karakeep/Omnivore JSON, URL lists
  test/                      end-to-end tests against a local test website
app/
  lib/api/                   REST client + models
  lib/state/                 session (server, token, user) and library (tags, lists)
  lib/screens/               login, home shell, feed, detail, search, tags, lists, settings
  lib/widgets/               bookmark card, add-link dialog, shared bits
  platform_overrides/        Android manifest + share-sheet MainActivity
  tool/setup_platforms.*     generates platform folders and applies the overrides
```

## Security notes

- Passwords are hashed with scrypt. API tokens are random 256-bit values, and only their SHA-256 hash is stored.
- The crawler refuses private/LAN addresses by default. DNS rebinding is not fully prevented, so keep `CRAWLER_BLOCK_PRIVATE_IPS=true` on shared servers.
- Stored images are served without auth under random, unguessable IDs (like a share link), so `<img>` tags work everywhere. Page text and summaries always require auth.
- There is no rate limiting on login yet. Put the server behind a reverse proxy that limits requests if it's exposed to the internet.

## Roadmap

1. iOS Share Extension, and a browser extension (Chrome/Firefox) that calls `POST /bookmarks`
2. Headless-browser crawling (Playwright) for JavaScript-heavy sites, plus PDF text extraction
3. Notes and image bookmarks, highlights, and offline reading on mobile
4. RSS feeds that auto-save new items, and rules (e.g. "tag everything from github.com as #code")
5. Semantic search with embeddings (sqlite-vec), and "ask your library" Q&A
6. SSO (OIDC), shared lists, an admin page

## License

This is an original implementation, not a copy of Karakeep's code (Karakeep is AGPL-3.0). Pick whatever license suits you. If you ever copy code from Karakeep, your project has to be AGPL-3.0 as well.
