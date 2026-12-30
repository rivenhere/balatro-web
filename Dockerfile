# Balatro web v0.2 - local server (static site + local PK leaderboard + shared save sync)
#
# 依赖安装放在 $BUILDPLATFORM 阶段：express 及其依赖均为纯 JS、无安装脚本，
# 在构建机架构上 npm ci 一次，再把 node_modules 复制进目标架构镜像（arm64 交叉构建无需 qemu）。
FROM --platform=$BUILDPLATFORM node:24-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund

FROM node:24-alpine

LABEL org.opencontainers.image.title="Balatro web v0.2" \
      org.opencontainers.image.description="Balatro web build with local server: shared save sync and local PK leaderboards (official 15-language localization)" \
      org.opencontainers.image.version="0.2"

WORKDIR /app

# 本地服务器：Node.js ESM + Express（SQLite 用内置 node:sqlite）
COPY --from=deps /app/node_modules ./node_modules
COPY package.json package-lock.json ./
COPY src ./src

# 静态站点（仓库 public/ 目录即站点根）
COPY public /app/web

# 存档与榜单数据（SQLite 单文件 balatro.db）落在 /data，容器部署时挂载持久化
ENV NODE_ENV=production \
    BALATRO_WEB_DIR=/app/web \
    BALATRO_DATA_DIR=/data
VOLUME ["/data"]
EXPOSE 8080

CMD ["node", "--disable-warning=ExperimentalWarning", "/app/src/main.js"]
