# Balatro web v1.0 - local server (static site + local PK leaderboard + shared save sync)
#
# Install dependencies in the $BUILDPLATFORM stage: express and its deps are pure JS with no install scripts,
# so bun install runs once on the build machine and node_modules is copied into the target image (no qemu for arm64 cross-builds).
FROM --platform=$BUILDPLATFORM oven/bun:1-alpine AS deps
WORKDIR /app
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile --production

FROM oven/bun:1-alpine

LABEL org.opencontainers.image.title="Balatro web v1.0" \
      org.opencontainers.image.description="Balatro web build with local server: shared save sync and local PK leaderboards (official 15-language localization)" \
      org.opencontainers.image.version="1.0"

WORKDIR /app

# Local server: Bun + Express (SQLite via built-in bun:sqlite)
COPY --from=deps /app/node_modules ./node_modules
COPY package.json bun.lock ./
COPY src ./src

# Static site (the repo's public/ directory is the site root).
# public/game/love is excluded via .dockerignore: the image ships WITHOUT game.love and the
# server checks for it at startup (game.love or game.love.part1 + game.love.part2 in
# /app/public/game/love), refusing to start when missing. Mount it there at runtime.
COPY public /app/public

# Saves, leaderboard, tickets and all settings (single SQLite file balatro.db) live in /data,
# mounted for persistence in container deployments. Application settings are stored in this DB,
# not in environment variables.
VOLUME ["/data"]
EXPOSE 3000

# The public online leaderboard is enabled by default; append --no-online-board to disconnect.
CMD ["bun", "src/main.js", "--data-dir", "/data"]
