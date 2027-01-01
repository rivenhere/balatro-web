import { DomainError } from '../../../domain/errors.js';
import { errorResponse, failResponse, jsonResponse } from '../responses.js';
import { MAX_JSON_BYTES } from './local-api-controller.js';

const utf8 = new TextDecoder('utf-8', { fatal: true });

function parseJsonObject(buffer) {
  try {
    const data = JSON.parse(utf8.decode(buffer));
    if (data === null || typeof data !== 'object' || Array.isArray(data)) return null;
    return data;
  } catch {
    return null;
  }
}

/**
 * Framework-agnostic admin API controller (/api/local/admin/*).
 * Auth is the regular account session (bl_session cookie): the caller must be logged in as an
 * account whose users row has is_admin = 1 — the first registered account is the admin. Anonymous
 * callers get 401, logged-in non-admins get 403.
 */
export function createAdminApiController({ useCases, clock, logger }) {
  /** Resolve the session into an account, or null when there is no valid session. */
  async function currentAccount(sessionToken) {
    if (!sessionToken) return null;
    return useCases.getSession({ sessionToken, now: clock.nowIso() });
  }

  /** Uniform wrapper: 401 anonymous, 403 non-admin, DomainError mapping otherwise. */
  async function guarded(sessionToken, run) {
    const account = await currentAccount(sessionToken);
    if (account === null) return failResponse(401, 'unauthorized');
    if (!account.isAdmin) return failResponse(403, 'forbidden');
    try {
      const result = await run(account);
      // Handlers that validate their body return a full response DTO; plain data is wrapped as JSON.
      if (result && typeof result.status === 'number' && 'body' in result) return result;
      return jsonResponse(result);
    } catch (error) {
      if (error instanceof DomainError) return errorResponse(error);
      logger.error(`admin api action failed: ${error.stack || error.message}`);
      return failResponse(500, 'server error');
    }
  }

  return {
    session: {
      /** Session probe for the panel entry: reports whether the current session belongs to an admin. */
      get: async ({ sessionToken }) => {
        const account = await currentAccount(sessionToken);
        if (account === null) return jsonResponse({ ok: false });
        return jsonResponse({ ok: true, admin: !!account.isAdmin });
      },
    },

    invites: {
      get: ({ sessionToken }) => guarded(sessionToken, () => useCases.listInvites()),
      post: ({ sessionToken }) => guarded(sessionToken, () => useCases.issueInvite({ now: clock.nowIso() })),
    },

    accounts: {
      get: ({ sessionToken }) => guarded(sessionToken, () => useCases.listAccounts()),
      purge: ({ sessionToken, body }) => guarded(sessionToken, (account) => {
        const input = parseJsonObject(body);
        if (input === null || typeof input.uid !== 'string' || input.uid === '') return failResponse(400, 'invalid json');
        return useCases.adminPurgeAccount({ uid: input.uid, actorUid: account.uid });
      }),
      cancelDeletion: ({ sessionToken, body }) => guarded(sessionToken, () => {
        const input = parseJsonObject(body);
        if (input === null || typeof input.uid !== 'string' || input.uid === '') return failResponse(400, 'invalid json');
        return useCases.cancelAccountDeletion({ uid: input.uid, now: clock.nowIso() });
      }),
      update: ({ sessionToken, body }) => guarded(sessionToken, () => {
        const input = parseJsonObject(body);
        if (input === null || typeof input.uid !== 'string' || input.uid === '') return failResponse(400, 'invalid json');
        return useCases.adminUpdateAccount({ uid: input.uid, input, now: clock.nowIso() });
      }),
      lock: ({ sessionToken, body }) => guarded(sessionToken, (account) => {
        const input = parseJsonObject(body);
        if (input === null || typeof input.uid !== 'string' || input.uid === '') return failResponse(400, 'invalid json');
        return useCases.adminSetAccountLocked({
          uid: input.uid,
          locked: input.locked,
          actorUid: account.uid,
          now: clock.nowIso(),
        });
      }),
    },

    scores: {
      get: ({ sessionToken }) => guarded(sessionToken, () => useCases.adminListScores()),
      delete: ({ sessionToken, body }) => guarded(sessionToken, () => {
        const input = parseJsonObject(body);
        if (input === null) return failResponse(400, 'invalid json');
        return useCases.adminDeleteScore({ input });
      }),
    },

    settings: {
      get: ({ sessionToken }) => guarded(sessionToken, () => useCases.getSettings()),
      put: ({ sessionToken, body }) => guarded(sessionToken, () => {
        const input = parseJsonObject(body);
        if (input === null) return failResponse(400, 'invalid json');
        return useCases.updateSettings({ input, now: clock.nowIso() });
      }),
    },

    tickets: {
      get: ({ sessionToken }) => guarded(sessionToken, () => useCases.adminListTickets()),
      reply: ({ sessionToken, body }) => guarded(sessionToken, () => {
        const input = parseJsonObject(body);
        if (input === null) return failResponse(400, 'invalid json');
        return useCases.adminReplyTicket({ input, now: clock.nowIso() });
      }),
      delete: ({ sessionToken, body }) => guarded(sessionToken, () => {
        const input = parseJsonObject(body);
        if (input === null || typeof input.id !== 'string' || input.id === '') return failResponse(400, 'invalid json');
        return useCases.adminDeleteTicket({ id: input.id });
      }),
    },
  };
}
