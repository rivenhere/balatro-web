import { DomainError } from '../../../domain/errors.js';
import { errorResponse, failResponse, jsonResponse } from '../responses.js';
import { createRateLimiter } from '../../../application/rate-limit.js';
import { MAX_JSON_BYTES } from './local-api-controller.js';

const utf8 = new TextDecoder('utf-8', { fatal: true });

const ADMIN_COOKIE = 'bl_admin';
const ADMIN_MAX_AGE = 8 * 3600; // seconds — admin sessions are shorter-lived than player sessions
const LOGIN_WINDOW_MS = 10 * 60_000;
const LOGIN_MAX_ATTEMPTS = 10;

function parseJsonObject(buffer) {
  try {
    const data = JSON.parse(utf8.decode(buffer));
    if (data === null || typeof data !== 'object' || Array.isArray(data)) return null;
    return data;
  } catch {
    return null;
  }
}

function adminCookie(expectedHash, secure) {
  return `${ADMIN_COOKIE}=${encodeURIComponent(expectedHash)}; Path=/; HttpOnly; SameSite=Strict; `
    + `Max-Age=${ADMIN_MAX_AGE}${secure ? '; Secure' : ''}`;
}

function clearedAdminCookie(secure) {
  return `${ADMIN_COOKIE}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0${secure ? '; Secure' : ''}`;
}

function adminTokenOf(req) {
  const cookie = req.headers.cookie;
  if (typeof cookie !== 'string') return null;
  const match = new RegExp(`(?:^|;\\s*)${ADMIN_COOKIE}=([^;]+)`).exec(cookie);
  if (match === null) return null;
  try {
    return decodeURIComponent(match[1]);
  } catch {
    return match[1];
  }
}

/**
 * Framework-agnostic admin API controller (/api/local/admin/*).
 * Auth is a single shared token from BALATRO_ADMIN_TOKEN: logging in exchanges the token for an
 * HttpOnly cookie holding tokenHash(token); every other endpoint just compares cookies in constant
 * time. When the token is not configured the whole admin surface answers 404 (deployments without
 * an admin panel never reveal one).
 */
export function createAdminApiController({ useCases, identity, clock, logger, adminToken }) {
  const expectedHash = adminToken === null ? null : identity.hashToken(adminToken);
  const loginLimiter = createRateLimiter({ windowMs: LOGIN_WINDOW_MS, max: LOGIN_MAX_ATTEMPTS });

  function authorized(headers) {
    if (expectedHash === null) return false;
    const presented = adminTokenOf({ headers });
    return presented !== null && identity.hexTokensEqual(presented, expectedHash);
  }

  /** Uniform wrapper: 404 when unconfigured, 401 when unauthorized, DomainError mapping otherwise. */
  async function guarded(headers, run) {
    if (expectedHash === null) return failResponse(404, 'not found');
    if (!authorized(headers)) return failResponse(401, 'unauthorized');
    try {
      return jsonResponse(await run());
    } catch (error) {
      if (error instanceof DomainError) return errorResponse(error);
      logger.error(`admin api action failed: ${error.stack || error.message}`);
      return failResponse(500, 'server error');
    }
  }

  return {
    session: {
      get: ({ headers }) => {
        if (expectedHash === null) return failResponse(404, 'not found');
        return jsonResponse({ ok: authorized(headers) });
      },

      login: ({ headers, body, ip, secure }) => {
        if (expectedHash === null) return failResponse(404, 'not found');
        if (body.length > MAX_JSON_BYTES) return failResponse(413, 'too large');
        const input = parseJsonObject(body);
        if (input === null) return failResponse(400, 'invalid json');

        const verdict = loginLimiter.check('admin-login:' + (ip || 'unknown'), Date.parse(clock.nowIso()));
        if (!verdict.allowed) return failResponse(429, 'too many requests');

        const presented = typeof input.token === 'string' ? identity.hashToken(input.token) : '';
        if (!identity.hexTokensEqual(presented, expectedHash)) return failResponse(401, 'unauthorized');

        loginLimiter.reset('admin-login:' + (ip || 'unknown'));
        return jsonResponse({ ok: true }, 200, { 'Set-Cookie': adminCookie(expectedHash, secure) });
      },

      logout: ({ secure }) => {
        if (expectedHash === null) return failResponse(404, 'not found');
        return jsonResponse({ ok: true }, 200, { 'Set-Cookie': clearedAdminCookie(secure) });
      },
    },

    invites: {
      get: ({ headers }) => guarded(headers, () => useCases.listInvites()),
      post: ({ headers }) => guarded(headers, () => useCases.issueInvite({ now: clock.nowIso() })),
    },

    accounts: {
      get: ({ headers }) => guarded(headers, () => useCases.listAccounts()),
      purge: ({ headers, body }) => guarded(headers, () => {
        const input = parseJsonObject(body);
        if (input === null || typeof input.uid !== 'string' || input.uid === '') return failResponse(400, 'invalid json');
        return useCases.adminPurgeAccount({ uid: input.uid });
      }),
      cancelDeletion: ({ headers, body }) => guarded(headers, () => {
        const input = parseJsonObject(body);
        if (input === null || typeof input.uid !== 'string' || input.uid === '') return failResponse(400, 'invalid json');
        return useCases.cancelAccountDeletion({ uid: input.uid, now: clock.nowIso() });
      }),
    },

    scores: {
      get: ({ headers }) => guarded(headers, () => useCases.adminListScores()),
      delete: ({ headers, body }) => guarded(headers, () => {
        const input = parseJsonObject(body);
        if (input === null) return failResponse(400, 'invalid json');
        return useCases.adminDeleteScore({ input });
      }),
    },
  };
}
