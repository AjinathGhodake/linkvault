# Linkvault

<img src="docs/logo.svg" width="96" alt="Linkvault logo">

**Save any link. Get an AI summary. Keep it on your own server.**

[![CI](https://github.com/AjinathGhodake/linkvault/actions/workflows/ci.yml/badge.svg)](https://github.com/AjinathGhodake/linkvault/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/AjinathGhodake/linkvault)](https://github.com/AjinathGhodake/linkvault/releases/latest)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE)

Linkvault is a self-hosted read-it-later app. Share a link from your phone or browser, and it saves the page, writes a summary with key points, tags it, and makes it searchable. One container, one SQLite file, no other services.

![Linkvault inbox with AI summaries and tags](docs/screenshots/desktop.png)

<p align="center">
  <img src="docs/screenshots/mobile.png" width="260" alt="Inbox on a phone">
  &nbsp;&nbsp;
  <img src="docs/screenshots/detail.png" width="260" alt="A saved link with its summary">
</p>

<sub>Screenshots show demo data from Wikipedia (CC BY-SA), summarized by Claude.</sub>

## Try it in one command

```bash
docker run -d --name linkvault -p 3000:3000 -v linkvault:/data ghcr.io/ajinathghodake/linkvault:latest
```

Open http://localhost:3000 and create the first account, which becomes the admin. Without an AI key you get short summaries taken from the page itself. Add one for real summaries and tags:

```bash
docker run -d --name linkvault -p 3000:3000 -v linkvault:/data \
  -e AI_PROVIDER=anthropic -e ANTHROPIC_API_KEY=sk-ant-... -e DISABLE_SIGNUPS=true \
  ghcr.io/ajinathghodake/linkvault:latest
```

**Android:** download the APK from the [latest release](https://github.com/AjinathGhodake/linkvault/releases/latest), then enter your server's address.

## Features

- **AI summaries, key points and tags** with Claude (API key, or your subscription through Claude Code), OpenAI and compatible APIs, local **Ollama**, or no AI at all
- **Instagram reels:** summarizes the caption and, using local Whisper, what is *said* in the video
- **Posts on X:** read through X's public embed service
- **Share → Linkvault** from Android apps
- **Full-text search** across titles, summaries, notes and page text
- Lists, favourites, archive, notes, multi-select delete, "last read" dates
- **Import** from Karakeep, browsers, Pocket or Raindrop; **export** as JSON
- Multiple users, a REST API, and a single SQLite file to back up

## Why another one?

[Karakeep](https://github.com/karakeep-app/karakeep) is excellent and does much more (highlights, RSS, full-page archiving, a browser extension). Linkvault is for people who want something smaller: save, summarize, find. It is written from scratch.

## How it fits together

```
 Android app / Web ──REST──► Linkvault (Hono + SQLite + job queue) ──► your AI provider
                              crawl → extract → summarize → tag
```

## Run from source (Docker Compose)

```bash
git clone https://github.com/AjinathGhodake/linkvault && cd linkvault
cp .env.example .env          # pick an AI provider (optional)
docker compose up -d --build
```

The published image leaves out the optional tools. For Claude Code or reel transcripts, set these in `.env` and build as above:

```env
INSTALL_CLAUDE_CODE=true       # AI_PROVIDER=claude-code
INSTALL_REEL_TOOLS=true        # REEL_TRANSCRIBE=true, REEL_PYTHON=/opt/reel/bin/python
```

> Instagram's terms do not allow automated downloading, and reading reels may stop working at any time. It is off by default; turn it on at your own risk.

Put Linkvault behind a reverse proxy with HTTPS before exposing it to the internet.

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

## Security notes

- Passwords are hashed with scrypt. API tokens are random 256-bit values, and only their SHA-256 hash is stored.
- The crawler refuses private and LAN addresses, and connects only to the address it checked.
- Ten wrong passwords from one address block it for 15 minutes.
- Page text is untrusted, so Claude Code runs with all tools turned off.
- See [SECURITY.md](SECURITY.md) for known limitations and how to report a problem.

## Roadmap

1. Browser extension (Chrome/Firefox)
2. iOS Share Extension (the iOS app itself is untested)
3. Headless-browser crawling for JavaScript-heavy sites, plus PDF text extraction
4. Notes and image bookmarks, highlights, offline reading
5. RSS feeds and rules
6. Semantic search and "ask your library"

## Contributing

Issues and pull requests are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md).

If Linkvault is useful to you, a ⭐ helps other people find it.

## License

[MIT](LICENSE)
