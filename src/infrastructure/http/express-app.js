import express from 'express';

import { errorResponse, failResponse } from '../../adapters/http/responses.js';
import { SECURITY_HEADERS } from './security-headers.js';

// Transport hard limit: slightly above the domain limit (8 MiB save), so domain validation gives the uniform error first;
// only requests truly over the hard limit are rejected directly by body-parser.
const HARD_BODY_LIMIT = 9 * 1024 * 1024;

const SESSION_COOKIE_NAME = 'bl_session';

// Known API paths and allowed methods: methods outside GET/HEAD/POST/PUT return 405; other unmatched requests return 404.
const KNOWN_PATHS = new Set([
  '/status',
  '/leaderboard',
  '/progress',
  '/save',
  '/session',
  '/session/register',
  '/session/login',
  '/session/logout',
  '/session/password',
  '/session/nickname',
  '/session/email',
  '/session/delete',
  '/session/delete/cancel',
  '/password/forgot',
  '/password/reset',
  '/online/bind',
  '/online/leaderboard',
  '/online/progress',
  '/online/leave',
  '/tickets',
  '/tickets/unread',
  '/tickets/read',
  '/tickets/view',
]);
const KNOWN_METHODS = new Set(['GET', 'HEAD', 'POST', 'PUT', 'DELETE']);
// Exact-match public paths plus admin prefixes (the admin surface has parameter-free routes only)
const ADMIN_PREFIXES = ['/admin/session', '/admin/invites', '/admin/accounts', '/admin/scores', '/admin/settings', '/admin/tickets'];

/** Read the session cookie (bl_session) set by the account endpoints; null when absent. */
function sessionTokenOf(req) {
  const cookie = req.headers.cookie;
  if (typeof cookie !== 'string') return null;
  const match = new RegExp(`(?:^|;\\s*)${SESSION_COOKIE_NAME}=([^;]+)`).exec(cookie);
  if (match === null) return null;
  try {
    return decodeURIComponent(match[1]);
  } catch {
    return match[1];
  }
}

/** Sec-Fetch-Site same-origin check: missing (old browsers/non-browser clients) or same-origin/none are allowed. */
function isSameOrigin(headers) {
  const site = headers['sec-fetch-site'];
  return site === undefined || site === 'same-origin' || site === 'none';
}

function rawBody(req) {
  return Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
}

/** Write a framework-agnostic response DTO { status, headers, body } to the Express response. */
function sendDto(res, dto) {
  res.status(dto.status);
  for (const [name, value] of Object.entries(dto.headers || {})) res.setHeader(name, value);
  if (dto.body === null || dto.body === undefined) res.end();
  else res.end(dto.body);
}

/** Adapt an async controller call to an Express handler, forwarding rejections to the error middleware. */
function via(res, next, run) {
  Promise.resolve()
    .then(run)
    .then((dto) => sendDto(res, dto))
    .catch(next);
}

function plain(res, status, text) {
  res.status(status);
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache');
  res.end(text);
}

/** Normalized request context handed to controllers: body/headers + session token + client info. */
function requestContext(req) {
  return {
    body: rawBody(req),
    headers: req.headers,
    query: req.query,
    sessionToken: sessionTokenOf(req),
    ip: req.ip || req.socket?.remoteAddress || '',
    secure: req.secure || req.protocol === 'https',
  };
}

/** Stand-in when no admin controller is wired (createAdminApiController also self-guards with 401/403). */
function disabledAdminControllers() {
  const notFound = () => failResponse(404, 'not found');
  return {
    session: { get: notFound },
    invites: { get: notFound, post: notFound },
    accounts: { get: notFound, purge: notFound, cancelDeletion: notFound, update: notFound, lock: notFound, setRole: notFound, transferOwner: notFound },
    scores: { get: notFound, delete: notFound },
    settings: { get: notFound, put: notFound },
    tickets: { get: notFound, reply: notFound, delete: notFound },
  };
}

/** /api/local/* sub-router: Express handles routing and body reading; controllers stay framework-agnostic. */
function createApiRouter({ controllers, adminControllers, logger, bodyLimit }) {
  const api = express.Router();

  api.use(express.raw({ type: () => true, limit: bodyLimit }));
  api.use((req, res, next) => {
    if (req.method === 'GET' || req.method === 'HEAD') return next();
    if (!isSameOrigin(req.headers)) return sendDto(res, failResponse(403, 'forbidden'));
    return next();
  });

  api.get('/status', (req, res, next) => via(res, next, () => controllers.status(requestContext(req))));
  api.get('/leaderboard', (req, res, next) => via(res, next, () => controllers.leaderboard.get()));
  api.post('/leaderboard', (req, res, next) => via(res, next, () => controllers.leaderboard.post(requestContext(req))));
  api.get('/progress', (req, res, next) => via(res, next, () => controllers.progress.get()));
  api.post('/progress', (req, res, next) => via(res, next, () => controllers.progress.post(requestContext(req))));
  api.get('/save', (req, res, next) => via(res, next, () => controllers.save.get(requestContext(req))));
  api.put('/save/:slot', (req, res, next) => via(res, next, () => controllers.save.put({
    ...requestContext(req),
    slot: req.params.slot,
  })));

  api.get('/session', (req, res, next) => via(res, next, () => controllers.session.get(requestContext(req))));
  api.post('/session/register', (req, res, next) => via(res, next, () => controllers.session.register(requestContext(req))));
  api.post('/session/login', (req, res, next) => via(res, next, () => controllers.session.login(requestContext(req))));
  api.post('/session/logout', (req, res, next) => via(res, next, () => controllers.session.logout(requestContext(req))));
  api.post('/session/password', (req, res, next) => via(res, next, () => controllers.session.changePassword(requestContext(req))));
  api.post('/session/nickname', (req, res, next) => via(res, next, () => controllers.session.rename(requestContext(req))));
  api.post('/session/email', (req, res, next) => via(res, next, () => controllers.session.email(requestContext(req))));
  api.post('/session/delete', (req, res, next) => via(res, next, () => controllers.session.requestDeletion(requestContext(req))));
  api.post('/session/delete/cancel', (req, res, next) => via(res, next, () => controllers.session.cancelDeletion(requestContext(req))));
  api.post('/password/forgot', (req, res, next) => via(res, next, () => controllers.password.forgot(requestContext(req))));
  api.post('/password/reset', (req, res, next) => via(res, next, () => controllers.password.reset(requestContext(req))));

  api.post('/online/bind', (req, res, next) => via(res, next, () => controllers.online.bind(requestContext(req))));
  api.get('/online/leaderboard', (req, res, next) => via(res, next, () => controllers.online.leaderboard.get(requestContext(req))));
  api.post('/online/leaderboard', (req, res, next) => via(res, next, () => controllers.online.leaderboard.post(requestContext(req))));
  api.get('/online/progress', (req, res, next) => via(res, next, () => controllers.online.progress.get(requestContext(req))));
  api.post('/online/progress', (req, res, next) => via(res, next, () => controllers.online.progress.post(requestContext(req))));
  api.post('/online/leave', (req, res, next) => via(res, next, () => controllers.online.leave.post(requestContext(req))));

  api.get('/tickets', (req, res, next) => via(res, next, () => controllers.tickets.list(requestContext(req))));
  api.get('/tickets/unread', (req, res, next) => via(res, next, () => controllers.tickets.unread(requestContext(req))));
  api.post('/tickets', (req, res, next) => via(res, next, () => controllers.tickets.submit(requestContext(req))));
  api.post('/tickets/read', (req, res, next) => via(res, next, () => controllers.tickets.read(requestContext(req))));
  api.post('/tickets/view', (req, res, next) => via(res, next, () => controllers.tickets.view(requestContext(req))));

  api.get('/admin/session', (req, res, next) => via(res, next, () => adminControllers.session.get(requestContext(req))));

  api.get('/admin/invites', (req, res, next) => via(res, next, () => adminControllers.invites.get(requestContext(req))));
  api.post('/admin/invites', (req, res, next) => via(res, next, () => adminControllers.invites.post(requestContext(req))));

  api.get('/admin/accounts', (req, res, next) => via(res, next, () => adminControllers.accounts.get(requestContext(req))));
  api.post('/admin/accounts/purge', (req, res, next) => via(res, next, () => adminControllers.accounts.purge(requestContext(req))));
  api.post('/admin/accounts/cancel-delete', (req, res, next) => via(res, next, () => adminControllers.accounts.cancelDeletion(requestContext(req))));
  api.post('/admin/accounts/update', (req, res, next) => via(res, next, () => adminControllers.accounts.update(requestContext(req))));
  api.post('/admin/accounts/lock', (req, res, next) => via(res, next, () => adminControllers.accounts.lock(requestContext(req))));
  api.post('/admin/accounts/role', (req, res, next) => via(res, next, () => adminControllers.accounts.setRole(requestContext(req))));
  api.post('/admin/accounts/transfer-owner', (req, res, next) => via(res, next, () => adminControllers.accounts.transferOwner(requestContext(req))));

  api.get('/admin/scores', (req, res, next) => via(res, next, () => adminControllers.scores.get(requestContext(req))));
  api.post('/admin/scores/delete', (req, res, next) => via(res, next, () => adminControllers.scores.delete(requestContext(req))));

  api.get('/admin/settings', (req, res, next) => via(res, next, () => adminControllers.settings.get(requestContext(req))));
  api.put('/admin/settings', (req, res, next) => via(res, next, () => adminControllers.settings.put(requestContext(req))));

  api.get('/admin/tickets', (req, res, next) => via(res, next, () => adminControllers.tickets.get(requestContext(req))));
  api.post('/admin/tickets/reply', (req, res, next) => via(res, next, () => adminControllers.tickets.reply(requestContext(req))));
  api.post('/admin/tickets/delete', (req, res, next) => via(res, next, () => adminControllers.tickets.delete(requestContext(req))));

  api.use((req, res) => {
    // The single-slot save path only supports PUT; all other methods return 405
    if (/^\/save\/[^/]+$/.test(req.path)) return sendDto(res, failResponse(405, 'method not allowed'));
    const isAdminPath = ADMIN_PREFIXES.some((p) => req.path === p || req.path.startsWith(p + '/'));
    if (isAdminPath && !KNOWN_METHODS.has(req.method)) {
      return sendDto(res, failResponse(405, 'method not allowed'));
    }
    if (KNOWN_PATHS.has(req.path) && !KNOWN_METHODS.has(req.method)) {
      return sendDto(res, failResponse(405, 'method not allowed'));
    }
    return sendDto(res, failResponse(404, 'not found'));
  });

  // eslint-disable-next-line no-unused-vars
  api.use((error, req, res, next) => {
    if (error && error.type === 'entity.too.large') return sendDto(res, failResponse(413, 'too large'));
    if (error && error.status === 400) return sendDto(res, failResponse(400, 'bad request'));
    logger.error(`api request failed: ${error?.stack || error?.message || error}`);
    return sendDto(res, errorResponse(error));
  });

  return api;
}

/**
 * Express app assembly (infrastructure layer):
 *   1. Security headers and access logging (only 4xx/5xx)
 *   2. /api/local/* API
 *   3. public static site (no directory listings, no dotfiles, 404 for directories without index)
 *   4. Fallback: GET/HEAD 404, other methods 405
 */
export function createExpressApp({ controllers, adminControllers = null, webDir, logger, bodyLimit = HARD_BODY_LIMIT }) {
  const app = express();
  app.disable('x-powered-by');
  app.set('etag', false);

  app.use((req, res, next) => {
    for (const [name, value] of Object.entries(SECURITY_HEADERS)) res.setHeader(name, value);
    res.on('finish', () => {
      if (res.statusCode >= 400) {
        logger.error(`${req.socket.remoteAddress || '-'} "${req.method} ${req.originalUrl}" ${res.statusCode}`);
      }
    });
    next();
  });

  app.use('/api/local', createApiRouter({ controllers, adminControllers: adminControllers ?? disabledAdminControllers(), logger, bodyLimit }));

  const site = express.Router();
  // Directory pages live in folders (e.g. /admin/); redirect the bare path so the trailing slash is kept.
  site.get('/admin', (req, res, next) => {
    if (req.path !== '/admin') return next();
    return res.redirect(301, `${req.path}/`);
  });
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
    // send/serve-static returns 400/403 for illegal paths (traversal, bad encoding, etc.); normalize them to 404
    return plain(res, 404, 'Not Found');
  });
  app.use(site);

  return app;
}
