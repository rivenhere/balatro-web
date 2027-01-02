import { DomainError, ValidationError } from '../../../domain/errors.js';
import { cleanText } from '../../../domain/text.js';
import { createRateLimiter } from '../../../application/rate-limit.js';
import { MAX_SAVE_BYTES, parseSlot } from '../../../domain/entities/save-snapshot.js';
import { errorResponse, failResponse, jsonResponse } from '../responses.js';

export const MAX_JSON_BYTES = 64 * 1024;

const utf8 = new TextDecoder('utf-8', { fatal: true });

const SESSION_COOKIE = 'bl_session';
const SESSION_MAX_AGE = 30 * 86400; // seconds
// Credential endpoints: per-IP fixed window (a wrong password stays counted; success resets)
const LOGIN_WINDOW_MS = 10 * 60_000;
const LOGIN_MAX_ATTEMPTS = 10;
const REGISTER_WINDOW_MS = 60 * 60_000;
const REGISTER_MAX_ATTEMPTS = 10;
const TICKET_WINDOW_MS = 10 * 60_000;
const TICKET_MAX_ATTEMPTS = 20;
const TICKET_VIEW_WINDOW_MS = 10 * 60_000;
const TICKET_VIEW_MAX_ATTEMPTS = 20;
const RESET_WINDOW_MS = 10 * 60_000;
const RESET_MAX_ATTEMPTS = 10;

/** Parse a raw request body into a JSON object; return null for non-UTF-8, invalid JSON, or non-objects. */
function parseJsonObject(buffer) {
  try {
    const data = JSON.parse(utf8.decode(buffer));
    if (data === null || typeof data !== 'object' || Array.isArray(data)) return null;
    return data;
  } catch {
    return null;
  }
}

function isJsonContentType(value) {
  if (typeof value !== 'string') return false;
  return value.split(';')[0].trim().toLowerCase() === 'application/json';
}

function accountDto(account) {
  if (!account) return null;
  const role = account.role || (account.isAdmin ? 'admin' : 'player');
  return {
    uid: account.uid,
    username: account.username,
    nickname: account.nickname,
    email: account.email,
    is_admin: !!account.isAdmin || role !== 'player',
    is_owner: role === 'owner',
    role,
    permissions: Array.isArray(account.permissions) ? account.permissions : [],
    purge_at: account.purgeAt ?? null,
    last_rename_at: account.lastRenameAt ?? null,
    online_linked: !!account.onlineCid,
  };
}

function sessionCookie(token, secure) {
  return `${SESSION_COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Strict; `
    + `Max-Age=${SESSION_MAX_AGE}${secure ? '; Secure' : ''}`;
}

function clearedSessionCookie(secure) {
  return `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0${secure ? '; Secure' : ''}`;
}

/**
 * Framework-agnostic async API controller for the local service (/api/local/*).
 * Takes normalized requests (raw body, headers, session token, client ip) and returns response
 * DTOs; Express routes, body reading and cookie transmission live in infrastructure/http.
 */
export function createLocalApiController({ useCases, clock, logger }) {
  const loginLimiter = createRateLimiter({ windowMs: LOGIN_WINDOW_MS, max: LOGIN_MAX_ATTEMPTS });
  const registerLimiter = createRateLimiter({ windowMs: REGISTER_WINDOW_MS, max: REGISTER_MAX_ATTEMPTS });
  const ticketLimiter = createRateLimiter({ windowMs: TICKET_WINDOW_MS, max: TICKET_MAX_ATTEMPTS });
  const ticketViewLimiter = createRateLimiter({ windowMs: TICKET_VIEW_WINDOW_MS, max: TICKET_VIEW_MAX_ATTEMPTS });
  const forgotLimiter = createRateLimiter({ windowMs: RESET_WINDOW_MS, max: RESET_MAX_ATTEMPTS });
  const resetLimiter = createRateLimiter({ windowMs: RESET_WINDOW_MS, max: RESET_MAX_ATTEMPTS });

  async function resolveUid(sessionToken) {
    const account = await useCases.getSession({ sessionToken, now: clock.nowIso() });
    return account?.uid ?? null;
  }

  async function resolveAccount(sessionToken) {
    return useCases.getSession({ sessionToken, now: clock.nowIso() });
  }

  function ipKey(ip) {
    return cleanText(ip, 64) || 'unknown';
  }

  function retryAfter(resetAt) {
    return String(Math.max(1, Math.ceil((resetAt - Date.parse(clock.nowIso())) / 1000)));
  }

  /** Shared POST handler: optional JSON body + optional per-IP rate limit + uniform DomainError mapping. */
  async function guardedAction({ body, ip, limiter, limitLabel, run }) {
    if (body !== undefined && body.length > MAX_JSON_BYTES) return failResponse(413, 'too large');
    const input = body === undefined ? {} : parseJsonObject(body);
    if (input === null) return failResponse(400, 'invalid json');

    if (limiter !== undefined) {
      const verdict = limiter.check(limitLabel + ':' + ipKey(ip), Date.parse(clock.nowIso()));
      if (!verdict.allowed) {
        return failResponse(429, 'too many requests', { 'Retry-After': retryAfter(verdict.resetAt) });
      }
    }

    try {
      return await run(input);
    } catch (error) {
      if (error instanceof DomainError) return errorResponse(error);
      logger.error(`local api action failed: ${error.stack || error.message}`);
      return failResponse(500, 'server error');
    }
  }

  function onlineResponse(res) {
    if (!res || typeof res.status !== 'number' || res.data === null || res.data === undefined) {
      return failResponse(502, 'online unavailable');
    }
    return jsonResponse(res.data, res.status);
  }

  async function onlineCall(run) {
    try {
      return onlineResponse(await run());
    } catch (error) {
      if (error instanceof DomainError) return errorResponse(error);
      logger.error(`online proxy failed: ${error.stack || error.message}`);
      return failResponse(502, 'online unavailable');
    }
  }

  async function submitBoard({ body, submit }) {
    if (body.length > MAX_JSON_BYTES) return failResponse(413, 'too large');
    const input = parseJsonObject(body);
    if (input === null) return failResponse(400, 'invalid json');
    try {
      return jsonResponse(await submit({ input, now: clock.nowIso() }));
    } catch (error) {
      if (error instanceof DomainError) return errorResponse(error);
      logger.error(`leaderboard submit failed: ${error.stack || error.message}`);
      return failResponse(500, 'server error');
    }
  }

  return {
    status: async ({ sessionToken }) => {
      const account = await resolveAccount(sessionToken);
      return jsonResponse(await useCases.getStatus({ account: accountDto(account) }));
    },

    session: {
      get: async ({ sessionToken }) => {
        const account = await resolveAccount(sessionToken);
        return jsonResponse({ ok: true, account: accountDto(account) });
      },

      register: ({ body, ip, secure }) => guardedAction({
        body,
        ip,
        limiter: registerLimiter,
        limitLabel: 'register',
        run: async (input) => {
          const result = await useCases.register({ input, now: clock.nowIso() });
          registerLimiter.reset('register:' + ipKey(ip));
          return jsonResponse(
            { ok: true, account: accountDto(result.account) },
            201,
            { 'Set-Cookie': sessionCookie(result.token, secure) },
          );
        },
      }),

      login: ({ body, ip, secure }) => guardedAction({
        body,
        ip,
        limiter: loginLimiter,
        limitLabel: 'login',
        run: async (input) => {
          const result = await useCases.login({ input, now: clock.nowIso() });
          loginLimiter.reset('login:' + ipKey(ip));
          return jsonResponse(
            {
              ok: true,
              account: accountDto(result.account),
              deletion_cancelled: result.deletionCancelled,
            },
            200,
            { 'Set-Cookie': sessionCookie(result.token, secure) },
          );
        },
      }),

      logout: async ({ sessionToken, secure }) => {
        try {
          await useCases.logout({ sessionToken });
        } catch (error) {
          if (error instanceof DomainError) return errorResponse(error);
          logger.error(`logout failed: ${error.stack || error.message}`);
          return failResponse(500, 'server error');
        }
        return jsonResponse({ ok: true }, 200, { 'Set-Cookie': clearedSessionCookie(secure) });
      },

      changePassword: ({ body, sessionToken }) => guardedAction({
        body,
        run: async (input) => {
          const uid = await resolveUid(sessionToken);
          if (uid === null) return failResponse(401, 'unauthorized');
          return jsonResponse(await useCases.changePassword({ uid, input, now: clock.nowIso() }));
        },
      }),

      rename: ({ body, sessionToken }) => guardedAction({
        body,
        run: async (input) => {
          const uid = await resolveUid(sessionToken);
          if (uid === null) return failResponse(401, 'unauthorized');
          await useCases.renameAccount({ uid, input, now: clock.nowIso() });
          const account = await resolveAccount(sessionToken);
          return jsonResponse({ ok: true, account: accountDto(account) });
        },
      }),

      email: ({ body, sessionToken }) => guardedAction({
        body,
        run: async (input) => {
          const uid = await resolveUid(sessionToken);
          if (uid === null) return failResponse(401, 'unauthorized');
          return jsonResponse(await useCases.changeEmail({ uid, input, now: clock.nowIso() }));
        },
      }),

      requestDeletion: async ({ sessionToken, secure }) => {
        const uid = await resolveUid(sessionToken);
        if (uid === null) return failResponse(401, 'unauthorized');
        const result = await useCases.requestAccountDeletion({ uid, now: clock.nowIso() });
        return jsonResponse(
          { ok: true, purge_at: result.purgeAt },
          200,
          { 'Set-Cookie': clearedSessionCookie(secure) },
        );
      },

      cancelDeletion: async ({ sessionToken }) => {
        const uid = await resolveUid(sessionToken);
        if (uid === null) return failResponse(401, 'unauthorized');
        await useCases.cancelAccountDeletion({ uid, now: clock.nowIso() });
        return jsonResponse({ ok: true });
      },
    },

    password: {
      forgot: ({ body, ip }) => guardedAction({
        body,
        ip,
        limiter: forgotLimiter,
        limitLabel: 'forgot',
        run: async (input) => jsonResponse(await useCases.requestPasswordReset({ input, now: clock.nowIso() })),
      }),

      reset: ({ body, ip }) => guardedAction({
        body,
        ip,
        limiter: resetLimiter,
        limitLabel: 'reset',
        run: async (input) => jsonResponse(await useCases.resetPassword({ input, now: clock.nowIso() })),
      }),
    },

    leaderboard: {
      get: async () => jsonResponse(await useCases.listLeaderboard()),
      post: async ({ body, sessionToken }) => {
        const uid = await resolveUid(sessionToken);
        return submitBoard({ body, submit: (args) => useCases.submitRun({ ...args, uid }) });
      },
    },

    progress: {
      get: async () => jsonResponse(await useCases.listProgress()),
      post: async ({ body, sessionToken }) => {
        const uid = await resolveUid(sessionToken);
        return submitBoard({ body, submit: (args) => useCases.submitProgress({ ...args, uid }) });
      },
    },

    save: {
      get: async ({ sessionToken }) => {
        const uid = await resolveUid(sessionToken);
        let buckets;
        try {
          buckets = await useCases.getSave({ uid });
        } catch (error) {
          logger.error(`save read failed: ${error.stack || error.message}`);
          return failResponse(503, 'save unavailable');
        }
        const slots = {};
        for (const bucket of buckets) {
          const meta = { etag: bucket.revision, files: bucket.files };
          if (bucket.updatedAt) meta.updated_at = bucket.updatedAt;
          if (bucket.deviceId) meta.device_id = bucket.deviceId;
          slots[String(bucket.slot)] = meta;
        }
        return jsonResponse({ version: 2, slots });
      },

      put: async ({ slot, headers, body, sessionToken }) => {
        if (!isJsonContentType(headers['content-type'])) return failResponse(415, 'unsupported media type');

        const expectedRevision = headers['if-match'];
        if (expectedRevision === undefined) return failResponse(428, 'If-Match required');

        const slotNumber = parseSlot(slot);
        if (slotNumber === null) return failResponse(400, 'invalid slot');

        if (body.length > MAX_SAVE_BYTES) return failResponse(413, 'too large');
        if (body.length === 0) return failResponse(400, 'invalid save data');

        const uid = await resolveUid(sessionToken);
        let result;
        try {
          result = await useCases.putSave({
            slot: slotNumber,
            expectedRevision,
            payload: body,
            uid,
            now: clock.nowIso(),
            deviceId: typeof headers['x-device-id'] === 'string' ? headers['x-device-id'].slice(0, 64) || null : null,
          });
        } catch (error) {
          if (error instanceof ValidationError) return failResponse(400, 'invalid save data');
          logger.error(`save write failed: ${error.stack || error.message}`);
          return failResponse(503, 'save unavailable');
        }

        if (result.status === 'conflict') return failResponse(412, 'conflict');
        return {
          status: 204,
          headers: { ETag: result.revision, 'Cache-Control': 'no-store' },
          body: null,
        };
      },
    },

    // Online leaderboard proxy: the browser only talks to this server; requests are forwarded to the
    // official service with the account's bound cloud ID and nickname (account-linked online identity).
    online: {
      bind: ({ body, sessionToken }) => guardedAction({
        body,
        run: async (input) => {
          const uid = await resolveUid(sessionToken);
          if (uid === null) return failResponse(401, 'unauthorized');
          return jsonResponse(await useCases.bindOnlineCid({ uid, input, now: clock.nowIso() }));
        },
      }),

      leaderboard: {
        get: ({ sessionToken, query }) => onlineCall(async () => {
          const account = await resolveAccount(sessionToken);
          return useCases.onlineListLeaderboard({ account, query });
        }),
        post: ({ body, sessionToken }) => guardedAction({
          body,
          run: async (input) => {
            const uid = await resolveUid(sessionToken);
            if (uid === null) return failResponse(401, 'unauthorized');
            return onlineResponse(await useCases.onlineSubmitBoard({ kind: 'runs', uid, input, now: clock.nowIso() }));
          },
        }),
      },

      progress: {
        get: () => onlineCall(() => useCases.onlineListProgress()),
        post: ({ body, sessionToken }) => guardedAction({
          body,
          run: async (input) => {
            const uid = await resolveUid(sessionToken);
            if (uid === null) return failResponse(401, 'unauthorized');
            return onlineResponse(await useCases.onlineSubmitBoard({ kind: 'progress', uid, input, now: clock.nowIso() }));
          },
        }),
      },

      leave: {
        post: ({ body, sessionToken }) => guardedAction({
          body,
          run: async (input) => {
            const uid = await resolveUid(sessionToken);
            if (uid === null) return failResponse(401, 'unauthorized');
            return onlineResponse(await useCases.onlineLeave({ uid, input, now: clock.nowIso() }));
          },
        }),
      },
    },

    tickets: {
      list: async ({ sessionToken, query }) => {
        const uid = await resolveUid(sessionToken);
        const cid = cleanText(query?.cid, 64);
        return jsonResponse(await useCases.listMyTickets({ uid, cid }));
      },

      unread: async ({ sessionToken, query }) => {
        const uid = await resolveUid(sessionToken);
        const cid = cleanText(query?.cid, 64);
        return jsonResponse(await useCases.countUnreadTickets({ uid, cid }));
      },

      submit: ({ body, ip, sessionToken }) => guardedAction({
        body,
        ip,
        limiter: ticketLimiter,
        limitLabel: 'ticket',
        run: async (input) => {
          const uid = await resolveUid(sessionToken);
          const cid = cleanText(input.cid, 64);
          return jsonResponse(await useCases.submitTicket({ input, uid, cid, now: clock.nowIso() }), 201);
        },
      }),

      read: ({ body, sessionToken }) => guardedAction({
        body,
        run: async (input) => {
          const uid = await resolveUid(sessionToken);
          const cid = cleanText(input.cid, 64);
          if (typeof input.id !== 'string' || input.id === '') return failResponse(400, 'invalid json');
          return jsonResponse(await useCases.markTicketRead({ id: input.id, uid, cid, now: clock.nowIso() }));
        },
      }),

      view: ({ body, ip }) => guardedAction({
        body,
        ip,
        limiter: ticketViewLimiter,
        limitLabel: 'ticket-view',
        run: async (input) => jsonResponse(await useCases.viewTicketByCode({ input, now: clock.nowIso() })),
      }),
    },
  };
}
