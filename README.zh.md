# Balatro Web

[English](README.md) | **简体中文**

基于 LÖVE wasm（love.js）的 Balatro 网页版，自带一个 Bun + Express 本地服务器：静态托管、按槽位同步存档、本地 PK 排行榜。

> **关于游戏本体**：本仓库**不包含** `game.love`。它来自网页移植版 [`W0W53R/web-balatro`](https://github.com/W0W53R/web-balatro)（用自备的 `Balatro.exe` 在浏览器里构建，是否能直接下载 `.love` 以该项目为准）；本仓库只包含网页外壳、本地服务器与补丁脚本。Balatro 版权归 LocalThunk 所有。

## 功能

- **浏览器直接游玩**：LÖVE 11 编译为 wasm，游戏逻辑原样运行；加载页、剪贴板桥、存档导入导出等网页外壳在 `public/game/js/`。
- **15 种官方语言**：`en-us`、`de`、`es_419`、`es_ES`、`fr`、`id`、`it`、`ja`、`ko`、`nl`、`pl`、`pt_BR`、`ru`、`zh_CN`、`zh_TW`，可在主菜单切换；中文/日文/韩文使用 Noto Sans CJK 字体。
- **存档同步（按槽位）**：服务器端 `saves` 表保存槽位 `0`（`settings.jkr`、`metrics.jkr` 等根目录共享文件）与 `1/2/3`（P1/P2/P3 三个档案，各自独立 ETag）。谁玩哪个档案就只写对应槽位；`If-Match` 乐观锁，冲突返回 412，不会静默覆盖。
- **本地 PK 排行榜**：底注征程榜与进度榜（`/api/local/leaderboard`、`/api/local/progress`），作弊档（`all_unlocked`）不上榜；进度快照若报告满发现但几乎没有实战记录（0 胜且累计 <5 局）会在管理面板标为**可疑**（自愿娱乐榜——是否处置由管理员决定，公开榜展示不变）。
- **账号：username + 昵称**：每个账号有一个用于登录的**用户名（username）**（3–20 位，字母开头，仅字母/数字/下划线，注册时由玩家自己填写，查重不区分大小写）和一个**昵称**（唯一的显示名，本地榜与工单中展示）。玩家可以在个人中心改昵称，但不能改用户名——只有管理员能在管理面板里改用户名。登录支持「用户名或邮箱 + 密码」，昵称不能用于登录。
- **个人中心就地改昵称 / 邮箱（改名含冷却）**：昵称与邮箱行旁有铅笔图标，点击后原地变输入框，回车保存、Esc 取消。改名受冷却限制（默认 7 天，管理员可设为 0 关闭），新昵称不能与现有账号重名；已绑定在线榜的账号改名会先同步在线榜昵称，在线侧冷却/重名/不可用会阻止本地改名，两边名字不会漂移。以 `--no-online-board` 启动时改名只走本地。
- **个人中心自助改邮箱**：个人中心还可以添加、修改或清除账号邮箱（作为登录邮箱），邮箱在全站账号间保持唯一。
- **忘记密码**：登录页与「修改密码」页均有「忘记密码？」入口。配置 SMTP 后，玩家通过绑定邮箱收到一次性 10 位验证码（15 分钟有效，输错 5 次作废），输入验证码即可设置新密码并清空该账号所有登录态；未配置 SMTP 时提示联系管理员重置密码。
- **匿名凭查询码查站内信**：每次提交给管理员的留言都会返回一次性查询码（`TK-XXXXX-XXXXX-XXXXX`，数据库只存 SHA256），未登录时点「凭查询码查看回复」输入查询码即可取回该条留言与管理员回复；账号留言还需填写登录用户名（仅防手误，不算密钥），游客留言只需查询码。返回内容不含邮箱、uid 或云 ID，查询按 IP 限流；此功能之前创建的旧留言没有查询码，仍只能由原拥有者查看。
- **角色与权限（主管理员 / 副管理员 / 玩家）**：账号分为 `player`（玩家）、`admin`（副管理员）和全站唯一的 `owner`（主管理员）；第一个注册的账号自动成为主管理员。权限共 6 项：`accounts`（编辑/锁定/删除账号）、`invites`（邀请码）、`tickets`（反馈收件箱）、`scores`（排行榜成绩）、`settings`（设置）、`admins`（任免副管理员），主管理员拥有全部权限。主管理员在账号的「编辑」弹窗里给副管理员勾选权限；管理面板只显示当前账号有权限的页签，所有管理接口在服务端同样校验权限。副管理员永远不能碰主管理员（编辑、锁定、解锁、删除、改角色、转让都会被拒绝：`409 cannot modify owner` / `cannot delete owner`），任何人不能改自己的角色；持有 `admins` 权限的副管理员可以任免其他副管理员，但只能授予自己拥有的权限（`409 cannot grant permission`）。主管理员可以把主管理员身份**转让**给任意可用账号（二次确认）：原主管理员变回玩家，目标账号成为受保护的新主管理员。主管理员账号在个人中心也不能删除（`409 cannot delete owner`，删除按钮禁用并给出提示）。若数据库里没有任何管理员（例如旧库），启动时会把最早的副管理员（没有则最早的账号）提升为主管理员，站点不会失去管理员。
- **管理员编辑与锁定账号**：管理面板「账号」页中有 `accounts` 权限的管理员可以**编辑**任意账号（改昵称、改邮箱、重置密码——重置密码或锁定账号会立即让该账号所有登录态失效），也可以**锁定 / 解锁**；被锁定的账号无法登录（密码正确返回 403 `account locked`，密码错误仍返回 401），已有的残留会话也会被拒绝；管理员不能锁定或删除自己的账号（自家删号仍走个人中心的冷静期流程），也永远不能修改主管理员。管理员改昵称不受冷却限制（也不改写该账号的改名计时）。
- **在线榜打通**：本地账号首次登录自动绑定浏览器云 ID（`users.online_cid`；已被其他账号占用的云 ID 不会被抢占，冲突时生成新的 `bal-xxxx-xxxx-xxxx`）。在线榜的读写在浏览器侧一律走本地服务器 `/api/local/online/*` 代理（署名 = 账号昵称，身份 = 绑定的云 ID），同源请求、无 CORS；删号（冷静期到期清理或管理员直接删除）会先调用官方站 `/api/leave` 清除该云 ID 的在线成绩与进度，失败则保留账号等待下次重试。在线榜地址固定为官方站 `https://balatro.025060.xyz`，默认启用；以 `--no-online-board` 启动即断开本实例与在线榜的连接，此后服务端不再转发任何在线请求（`/api/local/status` 返回 `online_board_enabled: false`，游戏内隐藏在线榜页签并提示已关闭），改名、删号、本地账号与本地 PK 榜不依赖在线服务照常工作。本地服务器本身不可达时，排行榜弹窗会 ping 官方 `/api/ping`（若此前状态探测缓存了 `--no-online-board` 则跳过），以区分「在线榜可用」与「网络连接失败」。
- **纯静态部署自动降级**：只部署 `public/` 时，前端探测不到 `/api/local/status` 就静默进入 `nosync` 模式，存档只落浏览器 IndexedDB。
- **Docker（GitHub Actions 多架构镜像）**：`oven/bun:1-alpine` 镜像由 GitHub Actions 构建 `linux/amd64` + `linux/arm64` 并推送到 GHCR（`ghcr.io/rivenhere/balatro-web`）；**镜像不含游戏包**，启动前检查 `<web-dir>/game/love/` 下是否有 `game.love` 或 `game.love.part1` + `game.love.part2`，缺失则直接报错退出；`compose.yaml` 直接拉取镜像并只读挂载 `./public/game/love`。

## 目录结构

```
/
├── public/                 静态站点（站点根）
│   ├── index.html
│   ├── shared/
│   │   ├── theme.css       独立页面主题变量
│   │   └── fonts/          balatro-cjk.ttf · m6x11plus.ttf · OFL.txt
│   └── game/
│       ├── css/style.css
│       ├── js/             ES 模块：main.js（入口）· core · clipboard · player · leaderboard ·
│       │                   about · privacy · save-backup · pointer-fix · debug · idb-patch；
│       │                   经典脚本：save_sync.js · server_sync.js · ui_lang.js
│       ├── engine/         love.min.js · love.wasm（love.js 运行时）
│       └── love/           移植版 game.love 目录（.gitignore 保留，不入库）
│           ├── game.love
│           ├── game.love.part1
│           └── game.love.part2
├── src/                    本地服务器（Clean Architecture）
│   ├── domain/             纯业务规则（存档快照/槽位、榜单、进度实体）
│   ├── application/        ports + use-cases
│   ├── adapters/           HTTP 控制器（框架无关 DTO）+ SQLite 仓储
│   ├── infrastructure/     Express 装配、http.Server、config、clock、logger
│   └── main.js             组合根
├── test/                   bun:test 用例（domain / use-cases / integration / architecture）
├── tools/                  补丁脚本
│   └── patch-love.mjs      把移植版 base game.love 打补丁生成 public/game/love/game.love + 分片
├── .github/workflows/
│   └── docker.yml          多架构镜像构建并推送到 GHCR
├── Dockerfile
└── compose.yaml
```

## 快速开始

要求 [Bun](https://bun.sh/) >= 1.3。

```bash
bun install

# 准备 game.love：从移植版 W0W53R/web-balatro 构建得到 base（见下节），
# 运行前必须先打补丁生成 public/game/love/game.love
bun run patch:love -- <base-game.love>

bun run dev      # http://127.0.0.1:3000
bun test         # 150 个用例
```

启动前会检查 `public/game/love/`（或 `--web-dir` 对应目录）里是否存在 `game.love`，或同时存在非空的 `game.love.part1` 与 `game.love.part2`；找不到就打印提示并退出，不会带着缺失游戏包的站点空跑。

生产模式：`bun start`。**不使用任何环境变量**——启动选项（路径、监听地址、公开在线榜）由命令行参数给出，所有应用设置都保存在 SQLite 的 `settings` 表中：

| 参数 | 默认值 | 说明 |
|---|---|---|
| `--data-dir <path>` | `<repo>/data` | SQLite 数据目录（`balatro.db`） |
| `--web-dir <path>` | `<repo>/public` | 静态站点目录 |
| `--host <addr>` | `0.0.0.0` | 监听地址 |
| `--port <number>` | `3000` | 监听端口（`0` 为随机端口） |
| `--no-online-board` | *（不写即启用）* | 断开公开在线榜：不再向官方站转发任何请求，游戏内隐藏在线榜页签 |

**玩游戏前先注册/登录**：打开页面时先检查本地会话，未登录则显示注册/登录门禁，登录成功后再载入游戏。
账号由「用户名（注册时自填的登录名）+ 唯一昵称（系统随机预填、玩家可改的显示名）+ 选填邮箱 + 密码」（PBKDF2-SHA256 加盐入库）组成，登录态用 HttpOnly `bl_session` cookie；登录时填用户名或邮箱，昵称不能用于登录；
存档与本地 PK 榜成绩按账号 `(uid, slot)` 归属，换设备登录同一账号即可恢复。恢复码只用于在线榜
（`balatro.025060.xyz` / Riven 侧）加密浏览器私钥，不属于本地服务器账号。

个人中心会显示用户名（玩家只读，仅管理员可改）、昵称、uid 与邮箱，可以修改密码、**修改昵称**、**修改邮箱**、退出或申请删号。主管理员账号不能删除（「删除账号」按钮禁用并提示，接口返回 409 `cannot delete owner`），要移交站点请先转让主管理员。邮箱为选填，也可作为登录账号；留空即清除，已被其他账号占用的邮箱会被拒绝。改昵称有冷却（默认 7 天，管理员可调，0 表示不限制），
冷却中再改会提示剩余天数；未绑定在线榜的账号只在本地改名，已绑定的账号会先改在线榜昵称再改本地，
在线侧拒绝（冷却/重名/服务不可用）时本地名字保持不变。本地榜与工单都按 `uid` 关联账号，改名后自动显示新昵称。
在线榜的云 ID 绑定与代理见上文「功能」；`/api/local/online/*` 的写入与绑定需要登录，公开榜读取不需要。

没有管理员令牌：**第一个注册的账号自动成为主管理员**（`owner`；旧库里的最早一个管理员会在启动迁移为主管理员），
个人中心里会出现「管理员面板」按钮，点击后在新标签页打开整页式管理面板 `/admin/`。
`invite` 模式下首个注册同样豁免邀请码要求（否则没人能发出第一枚邀请码）。主管理员拥有全部 6 项权限，
也是唯一能转让主管理员的角色；旧库中其余管理员迁移为拥有全部权限的副管理员。
如果数据库里一个管理员都没有（例如从旧备份恢复），启动时会把最早的副管理员（没有则最早的账号）提升为主管理员，
站点不会失去管理员。

管理面板「账号」页每行会显示昵称、用户名、uid、邮箱、状态与创建时间，并带主管理员 / 副管理员徽章，提供**编辑**（改用户名、改昵称、改邮箱、重置密码；密码可手动输入，也可点「生成密码」由 WebCrypto 生成 16 位强密码，保存成功后一次性显示明文供复制转告；密码留空则不改；所有本地字段先全部校验再写入——用户名为 3–20 位字母/数字/下划线、字母开头、查重不区分大小写；持有 `admins` 权限的管理员在编辑弹窗里还能看到角色与权限区：选择 `admin` / `player` 并勾选允许的权限，非主管理员只能授予自己拥有的权限；主管理员还会在弹窗底部看到**转让主管理员**按钮，二次确认后自己变回玩家、对方成为新的主管理员）、**锁定 / 解锁**（锁定需再点一次确认，并立即清空该账号的所有登录态）、**删除**；被锁定的账号显示「已锁定」徽章。当前账号无权操作的账号行会禁用按钮并给出提示（自己那一行不能锁定、删除或改角色；副管理员不能编辑、锁定、删除或改主管理员的角色）。
管理面板只显示当前账号有权限的页签（「账号」页对持有 `accounts` 或 `admins` 权限者可见，「设置」需 `settings`，「成绩」需 `scores`，「邀请」需 `invites`，「反馈」需 `tickets`），服务端接口也会校验同一套权限。管理员面板的「设置」页直接修改数据库（保存后立即生效）：注册模式（`open` / `invite`）、
删号冷静期、改名冷却天数（`rename_cooldown_days`，0 = 不限制）、给管理员的反馈表单是否允许填写邮箱、以及可选的 SMTP 邮件通知（回复反馈时发信、忘记密码自助重置）。公开在线榜不是设置项：地址固定为官方站 `https://balatro.025060.xyz`，默认启用，启动时加 `--no-online-board` 即断开——代理接口返回 503 `online unavailable`，改名与删号跳过在线同步（只在本地生效），游戏内隐藏在线榜页签并显示已关闭提示。
「关于」弹窗里只有一个**反馈**按钮，点击后选择收件人：**反馈给管理员**打开本地站内信面板（数据在 `tickets` 表，玩家给本服务器管理员留言、保存一次性查询码以便未登录时查看回复，未读回复在按钮上显示小红点）；**反馈给 Riven**打开经典表单向官方站的 `/api/feedback` 提交（邮箱必填，附带云 ID，回复通过邮箱联系）。「关于」里的 `rivenhere` 也可以点击打开官方站（`https://www.025060.xyz`）。

管理面板的「反馈」页采用邮件式布局：左侧文件夹（全部 / 待回复 / 已回复，带数量），中间邮件列表（发件人、时间、正文预览，待回复项带金色圆点），右侧阅读窗格以对话形式展示玩家留言与管理员回复，底部固定回复框与删除按钮；切换消息时未发送的草稿会保留，发送回复后该条反馈自动归入「已回复」并保持选中。

## 获取 game.love 与构建脚本

本项目的 `game.love` 是在网页移植版 [`W0W53R/web-balatro`](https://github.com/W0W53R/web-balatro) 的移植包（带 `web_patches.lua` 网页桥）基础上，打上本项目必要的 web 补丁得到的。仓库不提供移植包本身，也不提供补丁后的成品。

**获取移植版**：前往 [`W0W53R/web-balatro`](https://github.com/W0W53R/web-balatro)，按它的 README 提供 `Balatro.exe` 在浏览器里 Build 得到移植版 `game.love`（该项目是否提供现成 `.love` 下载以其说明为准）。正版玩家这样构建出的包自带原版全部功能（15 语、官方 CJK 字体、P1/P2/P3 档案标签页、昵称输入、解锁全部等）；拿到后必须先运行下面的 `patch:love` 打补丁生成 `public/game/love/game.love` 才能运行。

**打补丁（运行前必须执行）**：脚本会自动补齐网页外壳所需的补丁与个人中心入口（排行榜/进度上报、存档落盘通知、语言桥、主菜单排行榜入口与个人中心入口、隐藏视频页签、15 语与主菜单语言切换、P1/P2/P3 默认名与三档档案标签、昵称输入、解锁全部），执行：

```bash
bun run patch:love -- <base-game.love> [--assets <full-game.love>]
```

若 base 只带 `en-us` / `zh_CN` 两种语言，用 `--assets` 指向一份完整官方语言包，脚本会补入其余 13 个语言文件和 TC/JP/KR 字体。

选项：

- `--assets <path>`：补充语言/字体条目的参考 `game.love`
- `--out <path>`：输出路径，默认 `public/game/love/game.love`
- `--no-split`：不生成 `game.love.part1` / `game.love.part2`
- `-h, --help`：帮助

脚本会先校验 base 必须是带 `web_patches.lua` 的移植版且尚未打过补丁，然后打上：

1. **排行榜/进度上报**：若 base 的 `web_patches.lua` 已自带 `web_submit_score`、`web_leaderboard_open` 与 `fs-dirty` 存档落盘通知，只补 `slot`/`profile_name`/`all_unlocked` 字段与语言桥；否则往 `web_patches.lua` 追加这些钩子，并由 `functions/state_events.lua` 在败局/通关时调用上报。payload 附带 `slot`、`profile_name`、`all_unlocked`。
2. **主菜单排行榜入口**：把主菜单的「退出」按钮换成「排行榜」（`web_leaderboard`），文案走 `b_web_leaderboard` 本地化，并往 base 自带的语言文件注入该文案。
3. **语言桥**：游戏内语言变化时通知页面（`web-balatro:lang`），DOM 弹窗文案跟随切换。
4. **隐藏视频页签**：`F_VIDEO_SETTINGS = false`（网页版全屏/窗口模式不可用）。
5. 不修改任何外链。

构建产物：

- `public/game/love/game.love`：完整包；若未指定 `--no-split`，同时按两半切成 `game.love.part1` / `game.love.part2`（单文件 25 MiB 限制的静态托管用；`main.js` 先请求整包，404 时回退分片）。
- 自动把 `public/game/js/main.js` 的 `GAME_VER` 更新为产物 SHA-256 前 10 位。
- 构建是确定性的：同一份 base + 同一版本 Bun 得到相同字节与哈希。

## Docker / Compose

镜像由 GitHub Actions 构建并推送到 GHCR，`compose.yaml` 直接使用预构建的多架构镜像（`linux/amd64` + `linux/arm64`）：

```bash
# 先用 patch:love 打补丁生成 public/game/love/game.love（运行前必须执行，镜像里不含游戏包）
docker compose up -d
```

- 服务 `balatro-web`：镜像 `ghcr.io/rivenhere/balatro-web:latest`，映射 `3000:3000`，数据卷 `./data:/data`，游戏包只读挂载 `./public/game/love:/app/public/game/love:ro`，`restart: unless-stopped`。公开在线榜默认开启；取消 `compose.yaml` 里 `command:` 那行的注释即可带 `--no-online-board` 启动。
- **启动检查**：容器启动后 `src/main.js` 先检查 `/app/public/game/love/` 下有没有 `game.love` 或成对的 `game.love.part1` + `game.love.part2`；没有就报错退出（容器反复重启），不会提供缺游戏包的站点。
- **镜像内容**：`Dockerfile` 多阶段构建，`$BUILDPLATFORM` 阶段 `bun install --frozen-lockfile --production`，再把 `node_modules` 拷入目标架构的 `oven/bun:1-alpine`（arm64 交叉构建无需 qemu）；`.dockerignore` 排除 `public/game/love`，因此镜像永远不含游戏包。
- **工作流**：`.github/workflows/docker.yml` 在推送 `main` / `v1` / `v*` 标签（或手动触发）时用 buildx 构建并推送 `ghcr.io/<owner>/<repo>`，标签包含 `latest`（默认分支）、分支名、版本标签与短 commit sha。
- 需要本地构建时（把 `compose.yaml` 里的 `image:` 换成 `build: { context: . }`，或直接 `docker build`）：

```bash
docker build -t balatro-web:v1.0 .
docker run -d --name balatro-web -p 3000:3000 \
  -v "$PWD/data:/data" -v "$PWD/public/game/love:/app/public/game/love:ro" \
  balatro-web:v1.0
```

## 本地服务器 API

全部在 `/api/local` 下，JSON 请求/响应；`Cache-Control: no-store`、`X-Content-Type-Options: nosniff`。写请求校验 `Sec-Fetch-Site`（跨站 403），非 JSON 415，超过 8 MiB 的存档 413。

| 方法与路径 | 说明 |
|---|---|
| `GET /api/local/status` | `{ ok: true, local: true, version, save: true, rename_cooldown_days, online_board_enabled }`，前端据此判断是否启用同步/本地榜以及是否显示公开在线榜 |
| `POST /api/local/session/nickname` | 改昵称（需登录）：`{ nickname }`；冷却中 409 `{ error: "rename cooldown", remain_days }`、重名 409 `nickname taken`、在线侧重名 409 `online name taken`、在线不可用 503 `online unavailable`；成功返回 `{ ok: true, account }` |
| `POST /api/local/session/email` | 改邮箱（需登录）：`{ email }`；空串/`null` 清除，缺省该字段则不改；非法 400 `invalid email`、被占用 409 `email taken`；成功返回 `{ ok: true, email }` |
| `POST /api/local/password/forgot` | 邮件发送一次性重置验证码（需配置 SMTP）：`{ email }`；对合法邮箱一律返回 `{ ok: true }`，不泄露账号是否存在；400 `smtp not configured` / `invalid email` / `mail delivery failed` |
| `POST /api/local/password/reset` | 用验证码设置新密码：`{ email, code, password }`；成功即改密码、清空全部登录态并作废验证码；400 `invalid reset code` / `invalid password`；两个密码端点均按 IP 限流 |
| `POST /api/local/tickets/view` | 匿名查单：`{ code, username? }`，使用 `POST /api/local/tickets` 返回的 `TK-XXXXX-XXXXX-XXXXX` 查询码；账号留言需匹配登录用户名，游客留言无需用户名；返回 `{ ok: true, ticket }`（留言、回复、时间、显示名，不含邮箱/uid/cid）并将已回复留言标为已读；400 `invalid ticket code`；按 IP 限流 |
| `POST /api/local/admin/accounts/update` | 管理员（`accounts` 权限）编辑账号：`{ uid, username?, nickname?, email?, password? }`，只改提供的字段；404 `account not found`、409 `username taken` / `email taken` / `nickname taken` / `online name taken` / `rename cooldown` / `cannot modify owner`（非主管理员操作主管理员），400 `invalid username` / `invalid name` / `invalid email` / `invalid password` / `invalid json`；重置密码会让该账号所有登录态失效；返回 `{ ok: true }` |
| `POST /api/local/admin/accounts/lock` | 管理员（`accounts` 权限）锁定/解锁账号：`{ uid, locked }`；锁定时删除该账号全部会话；409 `cannot lock self` / `cannot modify owner`；账号不存在 404；返回 `{ ok: true, locked }` |
| `POST /api/local/admin/accounts/purge` | 管理员（`accounts` 权限）立即删除账号：`{ uid }`（跳过删号冷静期，先清理绑定的在线榜数据）；409 `cannot delete self` / `cannot delete owner`；账号不存在 404；返回 `{ ok: true }` |
| `POST /api/local/admin/accounts/role` | 管理员（`admins` 权限）设置副管理员角色与权限：`{ uid, role: "admin" \| "player", permissions: ["accounts" \| "invites" \| "tickets" \| "scores" \| "settings" \| "admins"] }`；404 `account not found`、409 `cannot modify owner` / `cannot modify self` / `cannot grant permission`（非主管理员授予自己没有的权限）、400 `invalid role` / `invalid permission` / `invalid json`；返回 `{ ok: true, role, permissions }` |
| `POST /api/local/admin/accounts/transfer-owner` | 仅主管理员：转让主管理员 `{ uid }`；调用者变回玩家，目标成为主管理员；非主管理员 403 `forbidden`、404 `account not found`、409 `cannot transfer to self` / `target unavailable`（目标被锁定、待删除或已是主管理员）；返回 `{ ok: true, owner_uid }` |
| `POST /api/local/online/bind` | 绑定云 ID（需登录）：`{ cid }`，采用未被占用的合法浏览器云 ID，否则生成新的；可重复调用（保持首次绑定） |
| `GET /api/local/online/leaderboard` | 代理在线榜列表（透传 `n`、`expand`；已登录时附带 `me=昵称`） |
| `POST /api/local/online/leaderboard` | 代理在线榜成绩提交（需登录；`name`/`cid` 由服务器按账号填入） |
| `GET /api/local/online/progress` | 代理在线榜进度榜 |
| `POST /api/local/online/progress` | 代理在线榜进度提交（需登录；`name`/`cid` 由服务器按账号填入） |
| `POST /api/local/online/leave` | 代理退出在线榜（需登录；`deleteScores` 默认 `true`） |
| `GET /api/local/leaderboard` | 底注征程榜：`{ ok: true, top: [...前 20], total }` |
| `POST /api/local/leaderboard` | 提交成绩：`{ name, score, cid, ante, dollars, rounds, deck, win, date, slot, profile_name, all_unlocked }`；`all_unlocked: true` 返回 `{ ok: true, skipped: true }` |
| `GET /api/local/progress` | 进度榜：`{ ok: true, players: [...] }`（每人最新快照，按完成度排序） |
| `POST /api/local/progress` | 提交进度：`{ name, cid, synced_at, progress: { discovered, challenges, joker_stickers, deck_stakes } }`（白名单字段） |
| `GET /api/local/save` | 聚合存档：`{ version: 2, slots: { "0".."3": { etag, files, updated_at?, device_id? } } }`；`files` 为 `{ 相对路径: base64 }`。账号槽位写入后会附带 `updated_at` / `device_id` 元数据 |
| `PUT /api/local/save/:slot` | 更新单个槽位（`slot` 为 `0`–`3`）。必须带 `If-Match`：缺失 428、不匹配 412 `conflict`、内容相同 204（幂等）、槽位非法 400 `invalid slot`。请求体为快照 `{ version: 1, files: { 相对路径: base64 } }`。可选的 `X-Device-Id` 请求头（≤ 64 字符）会作为该槽位的写入设备记录 |

存档槽位约定：

- 槽位 `0`：存档根目录的共享文件（`settings.jkr`、`metrics.jkr`）。
- 槽位 `1` / `2` / `3`：游戏内 P1 / P2 / P3 档案目录（`profile.jkr`、`save.jkr`、`meta.jkr`、`unlock_notify.jkr`），快照内路径相对各自槽位目录，不能再带 `1/`、`2/`、`3/` 前缀。
- 所有人共用这三个档案位；两个页面同时改同一槽位时，后提交方收到 412，前端提示并让用户「载入服务器存档」。

## 存档同步机制（前端）

`public/game/js/server_sync.js`（`window.BalatroServerSync`）：

1. 启动前探测 `/api/local/status`；不可达则 `nosync`（纯静态部署）。
2. 拉取 `GET /api/local/save`，在 wasm FS 启动前（`Module.preRun`）按槽位水合到 `/home/web_user/love/game`：槽位 0 的文件直接放根，槽位 1–3 放 `N/` 下。
3. 游戏写盘触发 `fs-dirty` 后防抖比较各槽位文件，只 `PUT` 变化的槽位；`localStorage` 里的 journal（`balatro_local_sync_journal`）记录每次尝试，刷新后未确认的上传会重试。
4. 收到 412 时全局停止自动上传，提示冲突，并提供「载入服务器存档」按钮（清 journal 后重载）。
5. 导入存档等本地替换操作会先标记 `markLocalReplacement`，避免被误判。

### 离线进度保护

最近一次「两端一致」的各槽位 ETag 会保存在 `localStorage`（`balatro_save_baseline`，按账号 uid 区分），同时记录设备标识（`balatro_device_id`）和服务器最后一次看到的本机登录身份（`balatro_sync_last_uid`）。启动时——在水合覆盖本地 FS 之前——会对每个槽位计算内容指纹（sha256，与 ETag 同一规范化形式）：

- 服务器自基线以来未变 + 本地领先 → 保留本地（离线）存档，启动后立即上传；
- 本地未变 + 服务器已变 → 照常水合服务器存档（另一台设备玩过）；
- 两端都变过（或本地进度属于其他身份，比如忘了重新登录）→ 服务器槽位保留，本地内容完整复制进一个空档案（Profile 2/3），不静默丢档——离线进度可在游戏主菜单切换到对应档案继续玩；
- 槽位 0（共享 meta）冲突时一律以服务器为准。

存档管理弹窗会列出服务器四个槽位的 `updated_at` / 写入设备，并提供单槽导出与清空。指纹计算依赖 `crypto.subtle`（HTTPS / localhost）；不可用时回退旧行为（启动时服务器存档优先）。

## 离线游玩 / PWA（前端）

`public/sw.js` + `public/manifest.webmanifest` 让游戏可安装、可离线游玩：

1. `game/js/sw-register.js` 只在安全上下文注册 Service Worker（HTTPS，开发时 `localhost` 也可以）。局域网纯 HTTP（`http://192.168.x.x:3000`）无法注册，游戏照常在线游玩。
2. Service Worker 在 install 时预缓存小体积外壳（HTML/CSS/JS/manifest/图标）；此后小文件走**网络优先**——普通刷新总是拿到最新代码，缓存只作离线回退；大文件（引擎 JS/WASM、`game.love*`、字体）走**缓存优先**（秒开、离线可用）并**后台条件刷新**——未变化的文件只花一次极小的 304，变化过的文件后台重新下载一次、下次刷新生效（同路径旧 `?v=` 版本条目会自动清理）。
3. 页面导航网络优先、离线回退到缓存的 `index.html`；`/api/*` 永不缓存——离线时走前端既有降级（`nosync`，存档留在浏览器 IndexedDB）。
4. 无需手动递增 `VERSION`：小文件靠网络优先自行刷新，大文件靠后台条件刷新自行更新（引擎也已自带 `?v=<sha>` 版本参数）。
5. 注意：iOS Safari 未「添加到主屏幕」约 7 天会清网站存储；首访需下载约 45 MB。

## 开发与约定


- 架构依赖方向由 `test/architecture.test.js` 强制：`domain` 只允许 `node:crypto`；`application` 不依赖运行时；第三方依赖仅允许 `infrastructure` 使用 `express`；`bun:sqlite` 仅允许 `adapters` 使用。
- SQLite 使用 `bun:sqlite`，WAL 模式；`SqliteDatabase` 统一登记预编译语句，`close()` 前逐个 `finalize()`（避免 Windows 上 WAL/SHM 句柄未释放导致临时目录删除失败）。
- 提交信息使用英文，格式：`<type>: <标题>`（新功能 `feat`，其余按性质用 `fix` / `refactor` / `chore` / `docs`），正文用 `- ` 逐条写用户可见的改动点。

## 许可协议

本项目自有代码（网页外壳、本地服务器、构建脚本）采用 [MIT License](LICENSE)：可以自由使用、修改和再分发，但必须保留版权与许可声明（即标注原作者）。第三方组件仍遵循各自的许可，见下。

## 第三方说明

- `public/game/js/main.js` 加载器：基于 [`W0W53R/web-balatro`](https://github.com/W0W53R/web-balatro) 的 `runVersion.js`（MIT，Copyright (c) 2025 W0W53R）与 `2dengine/love.js` 的 `player.js`（MIT，Copyright (c) 2022 2dengine LLC）
- love.js（`public/game/engine/love.min.js`、`love.wasm`）：MIT
- Noto Sans CJK（`public/shared/fonts/balatro-cjk.ttf`）：SIL Open Font License 1.1，见 `public/shared/fonts/OFL.txt`
- `m6x11plus.ttf`：Daniel Linssen 的 m6x11 字体，免费使用需署名
- Balatro 游戏本体及官方文本/美术资源：版权归 LocalThunk，**不在本仓库中**；`tools/patch-love.mjs` 只包含补丁逻辑
