# Balatro Web

**English** | [简体中文](README.zh.md)

A web version of Balatro powered by LÖVE wasm (love.js), bundled with a Bun + Express local server: static hosting, slot-based save syncing, and local PK leaderboards.

> **About the game itself**: This repository does **not** include `game.love`. It comes from the web port [`W0W53R/web-balatro`](https://github.com/W0W53R/web-balatro) (built in the browser from your own `Balatro.exe`; whether a `.love` can be downloaded directly is subject to that project). This repository only contains the web shell, the local server, and the patching script. Balatro is copyrighted by LocalThunk.

## Features

- **Play directly in the browser**: LÖVE 11 compiled to wasm, the game logic runs as-is; the loading screen, clipboard bridge, save import/export and other web-shell pieces live in `public/game/js/`.
- **15 official languages**: `en-us`, `de`, `es_419`, `es_ES`, `fr`, `id`, `it`, `ja`, `ko`, `nl`, `pl`, `pt_BR`, `ru`, `zh_CN`, `zh_TW`, switchable from the main menu; Chinese/Japanese/Korean use Noto Sans CJK fonts.
- **Slot-based save sync**: the server's `saves` table stores slot `0` (root shared files such as `settings.jkr`, `metrics.jkr`) and slots `1/2/3` (profiles P1/P2/P3, each with its own ETag). Whoever plays a profile only writes that slot; `If-Match` optimistic locking returns 412 on conflict, never silently overwriting.
- **Local PK leaderboards**: Ante Run leaderboard and progress leaderboard (`/api/local/leaderboard`, `/api/local/progress`); cheat profiles (`all_unlocked`) are excluded.
- **Automatic fallback for static-only deploys**: when only `public/` is deployed, the frontend cannot reach `/api/local/status` and silently enters `nosync` mode; saves stay in the browser's IndexedDB.
- **Docker**: multi-stage `oven/bun:1-alpine` image listening on port 3000; `compose.yaml` builds locally.

## Directory structure

```
/
├── public/                 static site (site root)
│   ├── index.html
│   ├── shared/
│   │   ├── theme.css       standalone-page theme tokens
│   │   └── fonts/          balatro-cjk.ttf · m6x11plus.ttf · OFL.txt
│   └── game/
│       ├── css/style.css
│       ├── js/             ES modules: main.js (entry) · core · clipboard · player · leaderboard ·
│       │                   about · privacy · save-backup · pointer-fix · debug · idb-patch;
│       │                   classic scripts: save_sync.js · server_sync.js · ui_lang.js
│       ├── engine/         love.min.js · love.wasm (love.js runtime)
│       └── love/           ported game.love directory (gitignored, not in repo)
│           ├── game.love
│           ├── game.love.part1
│           └── game.love.part2
├── src/                    local server (Clean Architecture)
│   ├── domain/             pure business rules (save snapshots/slots, leaderboard, progress entities)
│   ├── application/        ports + use-cases
│   ├── adapters/           HTTP controllers (framework-agnostic DTOs) + SQLite repositories
│   ├── infrastructure/     Express wiring, http.Server, config, clock, logger
│   └── main.js             composition root
├── test/                   bun:test suites (domain / use-cases / integration / architecture)
├── tools/                  build scripts
│   └── build-love.mjs      generates public/game/love/game.love + parts from a base game.love
├── Dockerfile
└── compose.yaml
```

## Quick start

Requires [Bun](https://bun.sh/) >= 1.3.

```bash
bun install

# Prepare game.love: build the base from the port W0W53R/web-balatro (see below),
# then apply the patches to generate public/game/love/game.love before running
bun run build:love -- <base-game.love>

bun run dev      # http://127.0.0.1:3000
bun test         # 82 test cases
```

Production mode: `bun start`. **No environment variables are used** — startup paths come from CLI flags, and every application setting is stored in the SQLite `settings` table:

| Flag | Default | Description |
|---|---|---|
| `--data-dir <path>` | `<repo>/data` | SQLite data directory (`balatro.db`) |
| `--web-dir <path>` | `<repo>/public` | static site directory |
| `--host <addr>` | `0.0.0.0` | listen address |
| `--port <number>` | `3000` | listen port (`0` picks a random port) |

**Register or log in before playing**: on page load the server session is checked; when signed out,
a login/register gate blocks the game until authentication succeeds. Accounts use nickname
(optional email) + password (salted PBKDF2-SHA256 hash in SQLite), with an HttpOnly `bl_session`
cookie. Saves and local PK board scores are stored per account `(uid, slot)` and restore when you
log in on another device. Recovery codes belong to the online leaderboard
(`balatro.025060.xyz` / operator side) for encrypting browser private keys, not to local accounts.

There is no admin token: the **first registered account automatically becomes the admin** and gets
an admin panel button in the personal center, which opens the full-page admin panel at `/admin/` in
a new tab. In `invite` mode that first registration is exempt from
the invite requirement. If the admin account is deleted, the next registration becomes the admin.

The admin panel's **Settings** tab edits the database directly (effective immediately): registration
mode (`open` / `invite`), deletion grace period, whether the admin feedback form collects an email
address, and optional SMTP settings for email notifications on ticket replies. In the About popup,
the single **Feedback** button opens a recipient picker: **Message the admin** opens the local
inbox panel backed by the `tickets` table (players leave a message for the server admin, read
replies below, and unread replies show a red dot on the button); **Message Riven** opens the
classic one-way form that posts the message and a required email to the official site's
`/api/feedback` together with the device cloud ID. The `rivenhere` credit in About also links to
the official site (`https://www.025060.xyz`).

## Getting game.love and the build script

This project's `game.love` is based on the web port package from [`W0W53R/web-balatro`](https://github.com/W0W53R/web-balatro) (with the `web_patches.lua` web bridge), plus the necessary web patches applied by this project. Neither the port package itself nor the patched output is included in this repository.

**Get the port**: go to [`W0W53R/web-balatro`](https://github.com/W0W53R/web-balatro) and follow its README to provide a `Balatro.exe` and Build in the browser to obtain the ported `game.love` (whether that project offers a ready-made `.love` download is subject to its documentation). Built this way from a legitimate copy, the package already carries all original features (15 languages, official CJK fonts, P1/P2/P3 profile tabs, nickname input, unlock all, etc.); you must then run `build:love` below to patch it into `public/game/love/game.love` before running.

**Apply patches (required before running)**: the script adds the web-shell patches and the personal-center entry (leaderboard/progress reporting, save flush notification, language bridge, main-menu leaderboard and profile entries, hiding the video tab, 15 languages with main-menu switcher, P1/P2/P3 defaults and profile tabs, nickname input, unlock all). Run:

```bash
bun run build:love -- <base-game.love> [--assets <full-game.love>]
```

If the base only ships `en-us` / `zh_CN`, pass `--assets` pointing to a complete official language package so the other 13 localization files and TC/JP/KR fonts are appended.

Options:

- `--assets <path>`: reference `game.love` supplying extra localization/font entries
- `--out <path>`: output path, defaults to `public/game/love/game.love`
- `--no-split`: do not generate `game.love.part1` / `game.love.part2`
- `-h, --help`: help

The script first verifies the base is a port package containing `web_patches.lua` and has not been patched yet, then applies:

1. **Leaderboard/progress reporting**: if the base's `web_patches.lua` already provides `web_submit_score`, `web_leaderboard_open` and the `fs-dirty` save flush notification, only the `slot`/`profile_name`/`all_unlocked` fields and the language bridge are added; otherwise these hooks are appended to `web_patches.lua` and `functions/state_events.lua` calls the reporter on loss/win. The payload includes `slot`, `profile_name`, `all_unlocked`.
2. **Main-menu leaderboard entry**: replaces the main menu's "Quit" button with "Leaderboard" (`web_leaderboard`), localized via `b_web_leaderboard`, and injects that text into the base's language files.
3. **Language bridge**: notifies the page when the in-game language changes (`web-balatro:lang`) so DOM popups follow the switch.
4. **Hide the video tab**: `F_VIDEO_SETTINGS = false` (fullscreen/window modes are unavailable on the web).
5. No external links are rewritten.

Build output:

- `public/game/love/game.love`: the full package; unless `--no-split` is given, it is also split into `game.love.part1` / `game.love.part2` (for static hosts with a 25 MiB per-file limit; `main.js` requests the full package first and falls back to the parts on 404).
- Updates `GAME_VER` in `public/game/js/main.js` to the first 10 hex chars of the output's SHA-256.
- Builds are deterministic: the same base + the same Bun version yield identical bytes and hashes.

## Docker / Compose

```bash
# Generate public/game/love/game.love with build:love first (required before running)
docker compose up -d --build
```

- Service `balatro-web`: image `balatro-web:v1.0`, ports `3000:3000`, volume `./data:/data`, `restart: unless-stopped`.
- `Dockerfile` is multi-stage: the `$BUILDPLATFORM` stage runs `bun install --frozen-lockfile --production`, then copies `node_modules` into the target-arch `oven/bun:1-alpine` (no qemu needed for arm64 cross-builds).
- Or build and run manually:

```bash
docker build -t balatro-web:v1.0 .
docker run -d --name balatro-web -p 3000:3000 -v "$PWD/data:/data" balatro-web:v1.0
```

## Local server API

Everything lives under `/api/local` with JSON requests/responses; `Cache-Control: no-store`, `X-Content-Type-Options: nosniff`. Write requests validate `Sec-Fetch-Site` (cross-site 403), non-JSON 415, and saves over 8 MiB 413.

| Method & path | Description |
|---|---|
| `GET /api/local/status` | `{ ok: true, local: true, version, save: true }`; the frontend uses it to decide whether to enable sync/local leaderboards |
| `GET /api/local/leaderboard` | Ante Run leaderboard: `{ ok: true, top: [...top 20], total }` |
| `POST /api/local/leaderboard` | Submit a run: `{ name, score, cid, ante, dollars, rounds, deck, win, date, slot, profile_name, all_unlocked }`; `all_unlocked: true` returns `{ ok: true, skipped: true }` |
| `GET /api/local/progress` | Progress leaderboard: `{ ok: true, players: [...] }` (latest snapshot per player, sorted by completion) |
| `POST /api/local/progress` | Submit progress: `{ name, cid, synced_at, progress: { discovered, challenges, joker_stickers, deck_stakes } }` (whitelisted fields) |
| `GET /api/local/save` | Aggregated saves: `{ version: 2, slots: { "0".."3": { etag, files } } }`; `files` is `{ relative path: base64 }` |
| `PUT /api/local/save/:slot` | Update a single slot (`slot` is `0`–`3`). `If-Match` is required: missing 428, mismatch 412 `conflict`, identical content 204 (idempotent), invalid slot 400 `invalid slot`. Body is a snapshot `{ version: 1, files: { relative path: base64 } }` |

Save slot conventions:

- Slot `0`: shared files in the save root (`settings.jkr`, `metrics.jkr`).
- Slots `1` / `2` / `3`: in-game P1 / P2 / P3 profile directories (`profile.jkr`, `save.jkr`, `meta.jkr`, `unlock_notify.jkr`); paths in a snapshot are relative to their slot directory and must not carry a `1/`, `2/`, `3/` prefix.
- Everyone shares these three profile slots; when two pages modify the same slot concurrently, the later submitter receives 412 and the frontend prompts the user to "Load server save".

## Save sync mechanism (frontend)

`public/game/js/server_sync.js` (`window.BalatroServerSync`):

1. Before boot, probes `/api/local/status`; if unreachable, enters `nosync` (static-only deploy).
2. Fetches `GET /api/local/save` and, before the wasm FS boots (`Module.preRun`), hydrates slots into `/home/web_user/love/game`: slot 0 files go to the root, slots 1–3 go under `N/`.
3. After the game writes to disk it fires `fs-dirty`; a debounced diff compares each slot's files and `PUT`s only the changed slots. The `localStorage` journal (`balatro_local_sync_journal`) records every attempt so unconfirmed uploads are retried after a refresh.
4. On 412, automatic uploads stop globally, the conflict is shown, and a "Load server save" button is offered (clears the journal and reloads).
5. Local replacement operations such as save import call `markLocalReplacement` first so they are not misjudged.

## Development & conventions

- Dependency direction is enforced by `test/architecture.test.js`: `domain` may only use `node:crypto`; `application` has no runtime dependencies; third-party deps are only allowed in `infrastructure` (`express`); `bun:sqlite` is only allowed in `adapters`.
- SQLite uses `bun:sqlite` in WAL mode; `SqliteDatabase` tracks prepared statements and `finalize()`s each one before `close()` (avoiding unreleased WAL/SHM handles on Windows that break temp-dir cleanup).
- Commit messages are in English, format: `<type>: <title>` (new features `feat`, otherwise `fix` / `refactor` / `chore` / `docs` as appropriate), with a body listing user-visible changes as `- ` bullets.

## License

This project's own code (web shell, local server, build script) is released under the [MIT License](LICENSE): you are free to use, modify and redistribute it, provided you keep the copyright and permission notice (i.e. credit the author). Third-party components remain under their own licenses, see below.

## Third-party notices

- `public/game/js/main.js` loader: based on [`W0W53R/web-balatro`](https://github.com/W0W53R/web-balatro)'s `runVersion.js` (MIT, Copyright (c) 2025 W0W53R) and `2dengine/love.js`'s `player.js` (MIT, Copyright (c) 2022 2dengine LLC)
- love.js (`public/game/engine/love.min.js`, `love.wasm`): MIT
- Noto Sans CJK (`public/shared/fonts/balatro-cjk.ttf`): SIL Open Font License 1.1, see `public/shared/fonts/OFL.txt`
- `m6x11plus.ttf`: Daniel Linssen's m6x11 font, free to use with attribution
- Balatro itself and its official text/art assets: copyright LocalThunk, **not in this repository**; `tools/build-love.mjs` contains only patching logic
