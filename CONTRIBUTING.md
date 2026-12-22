# Contributing

Bug reports, ideas and pull requests are welcome. For anything large, open an issue first.

```bash
cd server && npm ci && npm test && npm run typecheck
cd app && flutter pub get && flutter analyze --no-fatal-infos && flutter test
```

Add a test for the behaviour you change. `CLAUDE.md` has notes on the architecture.

Good places to start are the items in the [roadmap](README.md#roadmap).
