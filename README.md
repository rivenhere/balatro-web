# Balatro Web

**English** | [简体中文](README.zh.md)

A web version of Balatro powered by LÖVE wasm (love.js), bundled with a Bun + Express local server: static hosting, slot-based save syncing, and local PK leaderboards.

> **About the game itself**: This repository does **not** include `game.love`. It comes from the web port [`W0W53R/web-balatro`](https://github.com/W0W53R/web-balatro) (built in the browser from your own `Balatro.exe`; whether a `.love` can be downloaded directly is subject to that project). This repository only contains the web shell, the local server, and the patching script. Balatro is copyrighted by LocalThunk.

## Features

- **Play directly in the browser**: LÖVE 11 compiled to wasm, the game logic runs as-is; the loading screen, clipboard bridge, save import/export and other web-shell pieces live in `public/game/js/`.
- **15 official languages**: `en-us`, `de`, `es_419`, `es_ES`, `fr`, `id`, `it`, `ja`, `ko`, `nl`, `pl`, `pt_BR`, `ru`, `zh_CN`, `zh_TW`, switchable from the main menu; Chinese/Japanese/Korean use Noto Sans CJK fonts.
- **Slot-based save sync**: the server's `saves` table stores slot `0` (root shared files such as `settings.jkr`, `metrics.jkr`) and slots `1/2/3` (profiles P1/P2/P3, each with its own ETag). Whoever plays a profile only writes that slot; `If-Match` optimistic locking returns 412 on conflict, never silently overwriting.
- **Local PK leaderboards**: Ante Run leaderboard and progress leaderboard (`/api/local/leaderboard`, `/api/local/progress`); cheat profiles (`all_unlocked`) are excluded, and progress snapshots that report full discovery with essentially no play record (no wins, <5 rounds) are flagged **suspicious** in the admin panel (voluntary fun board — admins decide, the public board is unchanged).
- **Accounts: username + nickname**: every account has a login **username** (3–20 characters, starts with a letter, letters/digits/underscore, chosen at registration, unique case-insensitively) and a **nickname** (unique display name shown on boards and in tickets). Players can change their nickname in the personal center but never their username — only an admin can change a username in the admin panel. Login accepts the username or the email address plus the password; the nickname is not a login identifier.
- **Inline rename and email edit in the personal center (rename has a cooldown)**: the nickname heading and the email row show a pencil button — clicking turns them into an input that saves on Enter and cancels on Esc. Renames are rate-limited (default 7 days, the admin can set 0 to disable) and the new name cannot collide with an existing account. Linked accounts rename on the online board first; an online cooldown, taken name or outage blocks the local rename so both names never drift apart. When the server is started with `--no-online-board`, renaming stays purely local.
- **Self-service email change**: the personal center also lets you add, change or clear the email on your account (login email); email addresses stay unique across accounts.
- **Forgot password**: both the login screen and the change-password screen offer a "Forgot password?" entry. When SMTP is configured, the player receives a one-time 10-character code by email (15-minute expiry, five wrong attempts invalidate it) and can set a new password, which signs out every session; without SMTP the screen tells the player to contact an administrator.
- **Anonymous ticket lookup codes**: every submitted feedback ticket returns a one-time lookup code (`TK-XXXXX-XXXXX-XXXXX`, only its SHA256 hash is stored). Save the code to read the admin's reply later while logged out via "Check a ticket by code"; account tickets also ask for the login username (a mistype safeguard, not a secret), while guest tickets need only the code. The response contains no email, uid or cloud ID, and lookups are per-IP rate limited. Tickets created before this feature have no code and remain readable only by their owner.
- **Roles and permissions (site owner / co-admins / players)**: every account is a `player`, a co-admin (`admin`) or the single **site owner** (`owner`). The first registered account automatically becomes the owner; only one owner exists at a time. There are six permissions — `accounts` (edit / lock / delete accounts), `invites`, `tickets` (feedback inbox), `scores` (leaderboards), `settings` and `admins` (grant / revoke co-admins) — and the owner holds all of them. The owner grants a co-admin a chosen subset inside the account's **Edit** dialog; the admin panel then only shows the tabs a caller has permission for, and every admin API enforces the permission server-side. Co-admins can never touch the owner: editing, locking, unlocking, deleting, changing the role of or transferring ownership from the owner are all refused (`409 cannot modify owner` / `cannot delete owner`), and nobody can change their own role. A co-admin with the `admins` permission may manage other co-admins but can only grant permissions they hold themselves (`409 cannot grant permission`). The owner can **transfer ownership** to any active account (double confirmation): the old owner becomes a player and the target becomes the protected owner. The owner's account cannot be deleted from the personal center either (`409 cannot delete owner`, the delete button is disabled with a note). If the database is ever left with no owner (e.g. an older database), on startup the earliest co-admin — or, when there is none, the earliest account — is promoted to owner so the site never loses its admin.
- **Admin account management**: in the admin panel's Accounts tab an admin with the `accounts` permission can **edit** any account (username, nickname, email, reset password — the password field can be filled manually or filled with a **Generate** button that creates a 16-character WebCrypto password, shown once after saving so the admin can copy and pass it to the player; resetting a password or locking an account immediately signs that account out everywhere) and **lock / unlock** it. A locked account cannot log in (a correct password gets 403 `account locked`; a wrong password still gets 401) and any existing session of it is rejected; an admin cannot lock or delete their own account (self-deletion stays in the personal center with its grace period) and can never modify the owner. Admins can rename regardless of the cooldown (the account's rename timer is left untouched).
- **Online leaderboard integration**: on first login an account binds the browser cloud ID (`users.online_cid`; an ID already bound elsewhere is never stolen — a fresh `bal-xxxx-xxxx-xxxx` is generated instead). Every online board read/write from the browser goes through the local server proxy `/api/local/online/*` (name = account nickname, identity = bound cloud ID) on the same origin, so no CORS. Deleting an account (grace-period purge or admin delete) first calls the official `/api/leave` to remove that cloud ID's online scores and progress; on failure the account is kept for the next attempt. The online board address is a fixed constant (the official site `https://balatro.025060.xyz`), and the board is enabled by default; start the server with `--no-online-board` to disconnect this instance from it. While disconnected the server forwards no online request (`/api/local/status` reports `online_board_enabled: false`, the game hides the online tab and shows a closed notice), and renaming, deleting, local accounts and the local PK board keep working without the online service. When the local server itself is unreachable, the leaderboard popup pings the official `/api/ping` (unless `--no-online-board` was cached from a previous status probe) to distinguish a reachable online board from "Network connection failed".
- **Automatic fallback for static-only deploys**: when only `public/` is deployed, the frontend cannot reach `/api/local/status` and silently enters `nosync` mode; saves stay in the browser's IndexedDB.
- **Docker (multi-arch image from GitHub Actions)**: the `oven/bun:1-alpine` image is built by GitHub Actions for `linux/amd64` + `linux/arm64` and pushed to GHCR (`ghcr.io/rivenhere/balatro-web`). The image **does not ship the game package**: at startup the server checks `<web-dir>/game/love/` for `game.love` or both `game.love.part1` + `game.love.part2` and refuses to start when they are missing; `compose.yaml` pulls the image and bind-mounts `./public/game/love` read-only.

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
├── tools/                  patch scripts
│   └── patch-love.mjs      patches a ported base game.love into public/game/love/game.love + parts
├── .github/workflows/
│   └── docker.yml          builds the multi-arch image and pushes it to GHCR
├── Dockerfile
└── compose.yaml
```

## Quick start

Requires [Bun](https://bun.sh/) >= 1.3.

```bash
bun install

# Prepare game.love: build the base from the port W0W53R/web-balatro (see below),
# then apply the patches to generate public/game/love/game.love before running
bun run patch:love -- <base-game.love>

bun run dev      # http://127.0.0.1:3000
bun test         # 150 test cases
```

Before starting, the server checks `public/game/love/` (or the `--web-dir` equivalent) for a non-empty `game.love`, or both non-empty `game.love.part1` and `game.love.part2`; if none is found it prints a hint and exits instead of serving a site without the game package.

Production mode: `bun start`. **No environment variables are used** — startup options (paths, listen address, public online board) come from CLI flags, and every application setting is stored in the SQLite `settings` table:

| Flag | Default | Description |
|---|---|---|
| `--data-dir <path>` | `<repo>/data` | SQLite data directory (`balatro.db`) |
| `--web-dir <path>` | `<repo>/public` | static site directory |
| `--host <addr>` | `0.0.0.0` | listen address |
| `--port <number>` | `3000` | listen port (`0` picks a random port) |
| `--no-online-board` | *(absent: board enabled)* | disconnect from the public online leaderboard: nothing is forwarded to the official site, the game hides the online tab |

**Register or log in before playing**: on page load the server session is checked; when signed out,
a login/register gate blocks the game until authentication succeeds. Accounts use a username (the
login handle, chosen at registration) + a unique display nickname (prefilled with a random name that
the player can edit) + optional email + password (salted PBKDF2-SHA256 hash in SQLite), with an
HttpOnly `bl_session` cookie. Logging in accepts the username or the email address; the nickname is
never a login identifier. Saves and local PK board scores are stored per account `(uid, slot)` and restore when you
log in on another device. Recovery codes belong to the online leaderboard
(`balatro.025060.xyz` / operator side) for encrypting browser private keys, not to local accounts.

The personal center shows your username (read-only for players: only an admin can change it), nickname,
uid and email, and lets you change your password, **change your nickname**, **change your email**, log out
or request account deletion. The **Delete account** button is disabled for the site owner (its request
is refused with 409 `cannot delete owner`); to hand over the site, the owner transfers ownership to
another account first. The email is optional and used as a login identifier; clearing the field
removes it, and an address already used by another account is rejected. Renames have a cooldown (default 7 days, admin-configurable, 0 disables it) and a rename during
the cooldown reports the remaining days. Unlinked accounts rename locally; linked accounts rename on the
online board first and then locally, and an online rejection (cooldown / name taken / outage) leaves the
local name unchanged. Local boards and tickets join accounts by `uid`, so they show the new nickname
automatically. See "Features" above for cloud-ID binding and the online proxy; `/api/local/online/*`
writes and binding require login, public board reads do not.

There is no admin token: the **first registered account automatically becomes the site owner**
(`owner`; in a database created before roles, the earliest `is_admin` account is migrated to owner
on startup) and gets an admin panel button in the personal center, which opens the full-page admin
panel at `/admin/` in a new tab. In `invite` mode that first registration is exempt from the invite
requirement. The owner holds all six permissions and is the only role that can transfer ownership;
an older admin who is not the owner becomes a co-admin with the full permission set during the
migration. If a database is left without any admin (e.g. restored from an old backup), startup
promotes the earliest co-admin, or the earliest account, to owner.

In the **Accounts** tab each row shows the nickname, username, uid, email, status and creation time, a badge
for the owner or a co-admin, and offers **Edit** (change username, nickname, email or reset the password;
empty password leaves it unchanged; every local field is validated before anything is applied — a
username must be 3–20 letters/digits/underscores starting with a letter and stays unique
case-insensitively; callers with the `admins` permission also get the role & permissions section:
pick `admin` / `player` and tick the allowed permissions, a non-owner caller can only grant
permissions they hold; the owner additionally gets the **Transfer ownership** action inside the
dialog, double confirmation; turns the caller into a player and the target into the new owner),
**Lock / Unlock** (locking requires a second click
to confirm and immediately invalidates all sessions of that account) and **Delete**; locked accounts
show a "locked" badge. Rows of
accounts a caller cannot touch have their buttons disabled with an explanatory tooltip (the caller's
own row cannot be locked, deleted or have its role changed; a co-admin cannot edit, lock, delete or
re-role the owner). The admin panel only shows the tabs the caller has permission for (the Accounts
tab is visible to `accounts` and `admins` holders; **Settings** needs `settings`, **Scores**
`scores`, **Invites** `invites`, **Feedback** `tickets`), and every admin API checks the same
permission on the server. The admin panel's
**Settings** tab edits the database directly (effective immediately): registration
mode (`open` / `invite`), deletion grace period, rename cooldown days (`rename_cooldown_days`, 0 = no
limit), whether the admin feedback form collects an email address, and optional
SMTP settings for email notifications on ticket replies and self-service password reset. The public online leaderboard is not a
setting: its address is the fixed official site `https://balatro.025060.xyz`, it is enabled by default,
and `--no-online-board` disconnects the instance — the proxy endpoints then answer 503
`online unavailable`, online rename/leave forwarding is skipped (renaming and deleting accounts work
locally), and the game hides the online tab. In the About popup,
the single **Feedback** button opens a recipient picker: **Message the admin** opens the local
inbox panel backed by the `tickets` table (players leave a message for the server admin, get a one-time
lookup code to read replies even while logged out, read replies below, and unread replies show a red
dot on the button); **Message Riven** opens the
classic one-way form that posts the message and a required email to the official site's
`/api/feedback` together with the device cloud ID. The `rivenhere` credit in About also links to
the official site (`https://www.025060.xyz`).

The admin panel's **Feedback** tab is laid out like a mail inbox: folders on the left (All / Awaiting
reply / Replied, with counts), the message list in the middle (sender, time, preview, gold dot for
awaiting reply), and a reading pane on the right showing the player's message and the admin's reply as
a thread, with a reply box and delete button pinned below. Unsent drafts are kept while switching
between messages; after sending a reply the ticket moves to the Replied folder and stays selected.

## Getting game.love and the build script

This project's `game.love` is based on the web port package from [`W0W53R/web-balatro`](https://github.com/W0W53R/web-balatro) (with the `web_patches.lua` web bridge), plus the necessary web patches applied by this project. Neither the port package itself nor the patched output is included in this repository.

**Get the port**: go to [`W0W53R/web-balatro`](https://github.com/W0W53R/web-balatro) and follow its README to provide a `Balatro.exe` and Build in the browser to obtain the ported `game.love` (whether that project offers a ready-made `.love` download is subject to its documentation). Built this way from a legitimate copy, the package already carries all original features (15 languages, official CJK fonts, P1/P2/P3 profile tabs, nickname input, unlock all, etc.); you must then run `patch:love` below to patch it into `public/game/love/game.love` before running.

**Apply patches (required before running)**: the script adds the web-shell patches and the personal-center entry (leaderboard/progress reporting, save flush notification, language bridge, main-menu leaderboard and profile entries, hiding the video tab, 15 languages with main-menu switcher, P1/P2/P3 defaults and profile tabs, nickname input, unlock all). Run:

```bash
bun run patch:love -- <base-game.love> [--assets <full-game.love>]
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

The image is built by GitHub Actions and pushed to GHCR; `compose.yaml` uses the prebuilt multi-arch image (`linux/amd64` + `linux/arm64`):

```bash
# Patch public/game/love/game.love with patch:love first (required before running; the image does not ship it)
docker compose up -d
```

- Service `balatro-web`: image `ghcr.io/rivenhere/balatro-web:latest`, ports `3000:3000`, volume `./data:/data`, the game package mounted read-only at `./public/game/love:/app/public/game/love:ro`, `restart: unless-stopped`. The public online leaderboard is on by default; uncomment the `command:` line in `compose.yaml` to start with `--no-online-board`.
- **Startup check**: `src/main.js` first looks in `/app/public/game/love/` for `game.love` or a matching `game.love.part1` + `game.love.part2`; when missing it logs an error and exits (the container keeps restarting) rather than serving a site without the game.
- **Image contents**: `Dockerfile` is multi-stage — the `$BUILDPLATFORM` stage runs `bun install --frozen-lockfile --production`, then copies `node_modules` into the target-arch `oven/bun:1-alpine` (no qemu needed for arm64 cross-builds). `.dockerignore` excludes `public/game/love`, so the image never contains the game package.
- **Workflow**: `.github/workflows/docker.yml` builds and pushes `ghcr.io/<owner>/<repo>` with buildx on pushes to `main` / `v1` / `v*` tags (or manual dispatch); tags include `latest` (default branch), the branch name, version tags and the short commit sha.
- To build locally instead (swap `image:` in `compose.yaml` for `build: { context: . }`, or use `docker build` directly):

```bash
docker build -t balatro-web:v1.0 .
docker run -d --name balatro-web -p 3000:3000 \
  -v "$PWD/data:/data" -v "$PWD/public/game/love:/app/public/game/love:ro" \
  balatro-web:v1.0
```

## Local server API

Everything lives under `/api/local` with JSON requests/responses; `Cache-Control: no-store`, `X-Content-Type-Options: nosniff`. Write requests validate `Sec-Fetch-Site` (cross-site 403), non-JSON 415, and saves over 8 MiB 413.

| Method & path | Description |
|---|---|
| `GET /api/local/status` | `{ ok: true, local: true, version, save: true, rename_cooldown_days, online_board_enabled }`; the frontend uses it to decide whether to enable sync/local leaderboards and whether to show the public online board |
| `POST /api/local/session/nickname` | Rename (login required): `{ nickname }`; during cooldown 409 `{ error: "rename cooldown", remain_days }`, taken 409 `nickname taken`, taken online 409 `online name taken`, online outage 503 `online unavailable`; success returns `{ ok: true, account }` |
| `POST /api/local/session/email` | Change email (login required): `{ email }`; empty string / `null` clears it, an omitted field is a no-op; invalid 400 `invalid email`, taken 409 `email taken`; success returns `{ ok: true, email }` |
| `POST /api/local/password/forgot` | Email a one-time reset code (SMTP must be configured): `{ email }`; always `{ ok: true }` for a valid address so account existence is not disclosed; 400 `smtp not configured` / `invalid email` / `mail delivery failed` |
| `POST /api/local/password/reset` | Redeem the code: `{ email, code, password }`; on success sets the new password, drops all sessions and burns the code; 400 `invalid reset code` / `invalid password`; both password endpoints are per-IP rate limited |
| `POST /api/local/tickets/view` | Anonymous ticket lookup: `{ code, username? }` with the `TK-XXXXX-XXXXX-XXXXX` code returned by `POST /api/local/tickets`; account tickets require the matching login username, guest tickets do not; returns `{ ok: true, ticket }` (message, reply, timestamps, sender display name — no email/uid/cid) and marks a replied ticket read; 400 `invalid ticket code`; per-IP rate limited |
| `POST /api/local/admin/accounts/update` | Admin (`accounts`): edit an account `{ uid, username?, nickname?, email?, password? }`; only supplied fields change; 404 `account not found`, 409 `username taken` / `email taken` / `nickname taken` / `online name taken` / `rename cooldown` / `cannot modify owner` (non-owner targeting the owner), 400 `invalid username` / `invalid name` / `invalid email` / `invalid password` / `invalid json`; resetting the password signs the account out everywhere; returns `{ ok: true }` |
| `POST /api/local/admin/accounts/lock` | Admin (`accounts`): lock or unlock an account `{ uid, locked }`; locking deletes all sessions; 409 `cannot lock self` / `cannot modify owner`; unknown account 404; returns `{ ok: true, locked }` |
| `POST /api/local/admin/accounts/purge` | Admin (`accounts`): immediately delete an account `{ uid }` (skips the grace period, clears linked online records first); 409 `cannot delete self` / `cannot delete owner`; unknown account 404; returns `{ ok: true }` |
| `POST /api/local/admin/accounts/role` | Admin (`admins`): set a co-admin role and permissions `{ uid, role: "admin" \| "player", permissions: ["accounts" \| "invites" \| "tickets" \| "scores" \| "settings" \| "admins"] }`; 404 `account not found`, 409 `cannot modify owner` / `cannot modify self` / `cannot grant permission` (non-owner granting a permission it lacks), 400 `invalid role` / `invalid permission` / `invalid json`; returns `{ ok: true, role, permissions }` |
| `POST /api/local/admin/accounts/transfer-owner` | Owner only: transfer site ownership `{ uid }`; the caller becomes a player, the target becomes the owner; 403 `forbidden` for non-owners, 404 `account not found`, 409 `cannot transfer to self` / `target unavailable` (target locked, pending deletion or already the owner); returns `{ ok: true, owner_uid }` |
| `POST /api/local/online/bind` | Bind a cloud ID (login required): `{ cid }` adopts a free valid browser cloud ID, otherwise generates a new one; idempotent (keeps the first binding) |
| `GET /api/local/online/leaderboard` | Proxy the online leaderboard (passes `n`, `expand`; adds `me=<nickname>` when logged in) |
| `POST /api/local/online/leaderboard` | Proxy an online run submission (login required; `name`/`cid` are filled in from the account) |
| `GET /api/local/online/progress` | Proxy the online progress board |
| `POST /api/local/online/progress` | Proxy an online progress submission (login required; `name`/`cid` are filled in from the account) |
| `POST /api/local/online/leave` | Proxy leaving the online board (login required; `deleteScores` defaults to `true`) |
| `GET /api/local/leaderboard` | Ante Run leaderboard: `{ ok: true, top: [...top 20], total }` |
| `POST /api/local/leaderboard` | Submit a run: `{ name, score, cid, ante, dollars, rounds, deck, win, date, slot, profile_name, all_unlocked }`; `all_unlocked: true` returns `{ ok: true, skipped: true }` |
| `GET /api/local/progress` | Progress leaderboard: `{ ok: true, players: [...] }` (latest snapshot per player, sorted by completion) |
| `POST /api/local/progress` | Submit progress: `{ name, cid, synced_at, progress: { discovered, challenges, joker_stickers, deck_stakes } }` (whitelisted fields) |
| `GET /api/local/save` | Aggregated saves: `{ version: 2, slots: { "0".."3": { etag, files, updated_at?, device_id? } } }`; `files` is `{ relative path: base64 }`. Account slots report `updated_at` / `device_id` metadata once written |
| `PUT /api/local/save/:slot` | Update a single slot (`slot` is `0`–`3`). `If-Match` is required: missing 428, mismatch 412 `conflict`, identical content 204 (idempotent), invalid slot 400 `invalid slot`. Body is a snapshot `{ version: 1, files: { relative path: base64 } }`. An optional `X-Device-Id` header (≤ 64 chars) is stored as the slot's writer device |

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

### Offline progress protection

The last agreed per-slot ETags are kept in `localStorage` (`balatro_save_baseline`, keyed by account uid), plus a device label (`balatro_device_id`) and the uid the server last saw playing on this device (`balatro_sync_last_uid`). At boot — before hydration overwrites the local FS — every slot is fingerprinted (sha256, same canonical form as the ETags):

- server unchanged since the baseline + local ahead → the local (offline) save is kept and uploaded right after boot;
- local unchanged + server changed → the server save hydrates as before (another device played);
- both changed (or the local progress belongs to a foreign identity, e.g. the user forgot to log back in) → the server slot wins and the local content is copied into an empty profile slot (P2/P3), so nothing is silently lost — the offline progress is playable from the game's profile menu;
- slot 0 (shared meta) always lets the server win on conflict.

The save management dialog lists all four server slots with `updated_at` / writer device and offers per-slot export and clear. Fingerprinting needs `crypto.subtle` (HTTPS / localhost); without it the legacy behavior applies (server save wins at boot).

## Offline play / PWA (frontend)

`public/sw.js` + `public/manifest.webmanifest` make the game installable and playable offline:

1. `game/js/sw-register.js` registers the service worker on secure contexts only (HTTPS, or `localhost` for dev). Plain-HTTP LAN deployments (`http://192.168.x.x:3000`) cannot register; the game keeps working online as before.
2. The service worker precaches the small shell (HTML/CSS/JS/manifest/icons) at install; afterwards small assets are served **network-first** (a plain reload always ships the latest code, the cache is the offline fallback), while the big binaries (engine JS/WASM, `game.love*`, fonts) are served **cache-first** (instant, offline-friendly) and **revalidated in the background** with a conditional request — unchanged binaries cost one tiny 304, changed ones are re-downloaded once and replace the cache entry for the next reload (stale `?v=` variants of the same path are pruned automatically).
3. Navigations are network-first with a cached `index.html` fallback; `/api/*` is never cached — the existing front-end degradation applies offline (`nosync` saves stay in the browser's IndexedDB).
4. No manual `VERSION` bumps: small assets refresh through network-first, big binaries refresh through the background conditional revalidation (the engine also version-busts `game.love*` with `?v=<sha>`).
5. Caveats: iOS Safari purges website storage after ~7 days unless the game is added to the home screen; first load downloads ~45 MB.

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
- Balatro itself and its official text/art assets: copyright LocalThunk, **not in this repository**; `tools/patch-love.mjs` contains only patching logic
