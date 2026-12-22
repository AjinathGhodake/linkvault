# One image: the Node API + background workers, serving the Flutter web app at "/".

# ---- 1. Flutter web build ----
FROM --platform=$BUILDPLATFORM ghcr.io/cirruslabs/flutter:stable AS web
WORKDIR /app
COPY app/pubspec.yaml ./
RUN flutter pub get
COPY app/ ./
RUN flutter build web --release

# ---- 2. Server build ----
FROM node:22-bookworm-slim AS server
WORKDIR /srv
# Build tools are only a fallback in case better-sqlite3 has no prebuilt binary for this platform.
RUN apt-get update \
 && apt-get install -y --no-install-recommends python3 make g++ \
 && rm -rf /var/lib/apt/lists/*
COPY server/package.json server/package-lock.json ./
RUN npm ci
COPY server/tsconfig.json server/tsconfig.build.json ./
COPY server/src ./src
RUN npm run build && npm prune --omit=dev

# ---- 3. Runtime ----
FROM node:22-bookworm-slim
# Optional, for REEL_TRANSCRIBE=true: yt-dlp, faster-whisper and the speech model.
ARG INSTALL_REEL_TOOLS=false
ARG WHISPER_MODEL=small
ENV WHISPER_MODEL=$WHISPER_MODEL WHISPER_DIR=/opt/whisper
RUN if [ "$INSTALL_REEL_TOOLS" = "true" ]; then \
      apt-get update && apt-get install -y --no-install-recommends python3 python3-venv ca-certificates \
      && rm -rf /var/lib/apt/lists/* \
      && python3 -m venv /opt/reel && /opt/reel/bin/pip install --no-cache-dir yt-dlp faster-whisper \
      && /opt/reel/bin/python -c "from faster_whisper import WhisperModel; WhisperModel('$WHISPER_MODEL', device='cpu', compute_type='int8', download_root='/opt/whisper')"; \
    fi
# Optional, for AI_PROVIDER=claude-code.
ARG INSTALL_CLAUDE_CODE=false
RUN if [ "$INSTALL_CLAUDE_CODE" = "true" ]; then npm install -g @anthropic-ai/claude-code; fi
ENV NODE_ENV=production \
    DATA_DIR=/data \
    WEB_DIR=/srv/public \
    PORT=3000
WORKDIR /srv
COPY --from=server /srv/node_modules ./node_modules
COPY --from=server /srv/dist ./dist
COPY server/package.json ./
COPY server/migrations ./migrations
COPY server/scripts ./scripts
COPY --from=web /app/build/web ./public
RUN mkdir -p /data && chown node:node /data
VOLUME /data
EXPOSE 3000
USER node
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s \
  CMD node -e "fetch('http://127.0.0.1:3000/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "dist/index.js"]
