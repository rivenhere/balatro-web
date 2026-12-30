import express from 'express';

import { errorResponse } from '../../adapters/http/responses.js';

// 传输层硬上限：略高于领域层上限（存档 8 MiB），让领域校验先给出统一错误；
// 只有真正超出硬上限的请求才由 body-parser 直接拒绝。
const HARD_BODY_LIMIT = 9 * 1024 * 1024;

// 已知接口路径与允许的方法：方法不在 GET/HEAD/POST/PUT 内时返回 405，其余未匹配返回 404。
const KNOWN_PATHS = new Set(['/status', '/leaderboard', '/progress', '/save']);
const KNOWN_METHODS = new Set(['GET', 'HEAD', 'POST', 'PUT']);

/** Sec-Fetch-Site 同源校验：缺失（老浏览器/非浏览器客户端）或 same-origin/none 放行。 */
function isSameOrigin(headers) {
  const site = headers['sec-fetch-site'];
  return site === undefined || site === 'same-origin' || site === 'none';
}

function rawBody(req) {
  return Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
}

/** 把与框架无关的响应 DTO { status, headers, body } 写到 Express 响应上。 */
function sendDto(res, dto) {
  res.status(dto.status);
  for (const [name, value] of Object.entries(dto.headers || {})) res.setHeader(name, value);
  if (dto.body === null || dto.body === undefined) res.end();
  else res.end(dto.body);
}

function plain(res, status, text) {
  res.status(status);
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache');
  res.end(text);
}

/** /api/local/* 子路由：Express 负责路由与请求体读取，控制器保持框架无关。 */
function createApiRouter({ controllers, logger, bodyLimit }) {
  const api = express.Router();

  api.use(express.raw({ type: () => true, limit: bodyLimit }));
  api.use((req, res, next) => {
    if (req.method === 'GET' || req.method === 'HEAD') return next();
    if (!isSameOrigin(req.headers)) return sendDto(res, errorResponse(403, 'forbidden'));
    return next();
  });

  api.get('/status', (req, res) => sendDto(res, controllers.status.get()));
  api.get('/leaderboard', (req, res) => sendDto(res, controllers.leaderboard.get()));
  api.post('/leaderboard', (req, res) => sendDto(res, controllers.leaderboard.post({ body: rawBody(req) })));
  api.get('/progress', (req, res) => sendDto(res, controllers.progress.get()));
  api.post('/progress', (req, res) => sendDto(res, controllers.progress.post({ body: rawBody(req) })));
  api.get('/save', (req, res) => sendDto(res, controllers.save.get()));
  api.put('/save/:slot', (req, res) => sendDto(
    res,
    controllers.save.put({ slot: req.params.slot, headers: req.headers, body: rawBody(req) }),
  ));

  api.use((req, res) => {
    // 存档单槽位路径只支持 PUT，其余方法一律 405
    if (/^\/save\/[^/]+$/.test(req.path)) return sendDto(res, errorResponse(405, 'method not allowed'));
    if (KNOWN_PATHS.has(req.path) && !KNOWN_METHODS.has(req.method)) {
      return sendDto(res, errorResponse(405, 'method not allowed'));
    }
    return sendDto(res, errorResponse(404, 'not found'));
  });

  // eslint-disable-next-line no-unused-vars
  api.use((error, req, res, next) => {
    if (error && error.type === 'entity.too.large') return sendDto(res, errorResponse(413, 'too large'));
    if (error && error.status === 400) return sendDto(res, errorResponse(400, 'bad request'));
    logger.error(`api request failed: ${error?.stack || error?.message || error}`);
    return sendDto(res, errorResponse(500, 'server error'));
  });

  return api;
}

/**
 * Express 应用装配（基础设施层）：
 *   1. 通用响应头与访问日志（仅记录 4xx/5xx）
 *   2. /api/local/* 接口
 *   3. public 静态站点（不列目录、不放行点文件、无 index 的目录 404）
 *   4. 兜底：GET/HEAD 404，其余方法 405
 */
export function createExpressApp({ controllers, webDir, logger, bodyLimit = HARD_BODY_LIMIT }) {
  const app = express();
  app.disable('x-powered-by');
  app.set('etag', false);

  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.on('finish', () => {
      if (res.statusCode >= 400) {
        logger.error(`${req.socket.remoteAddress || '-'} "${req.method} ${req.originalUrl}" ${res.statusCode}`);
      }
    });
    next();
  });

  app.use('/api/local', createApiRouter({ controllers, logger, bodyLimit }));

  const site = express.Router();
  site.use(express.static(webDir, {
    index: 'index.html',
    redirect: false,
    dotfiles: 'ignore',
    setHeaders: (res) => res.setHeader('Cache-Control', 'no-cache'),
  }));
  site.use((req, res) => {
    if (req.method === 'GET' || req.method === 'HEAD') return plain(res, 404, 'Not Found');
    return plain(res, 405, 'Method Not Allowed');
  });
  // eslint-disable-next-line no-unused-vars
  site.use((error, req, res, next) => {
    // send/serve-static 对非法路径（路径穿越、坏编码等）返回 400/403，这里统一按 404 处理
    return plain(res, 404, 'Not Found');
  });
  app.use(site);

  return app;
}
