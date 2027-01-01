import { DomainError } from '../../../domain/errors.js';
import { hasPermission, permissionsOf, roleOf, ROLE_OWNER } from '../../../domain/roles.js';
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
 * Auth is the regular account session (bl_session cookie): the caller must hold the permission
 * the endpoint requires — the owner (site owner / main admin) has every permission, co-admins
 * only their assigned set. Anonymous callers get 401, accounts without the permission get 403.
 */
export function createAdminApiController({ useCases, clock, logger }) {
  /** Resolve the session into an account, or null when there is no valid session. */
  async function currentAccount(sessionToken) {
    if (!sessionToken) return null;
    return useCases.getSession({ sessionToken, now: clock.nowIso() });
  }

  /**
   * Uniform wrapper: 401 anonymous, 403 non-admin or missing permission, DomainError mapping otherwise.
   * `permission` is one key or a list of acceptable keys (any of them grants access).
   */
  async function guarded(sessionToken, permission, run) {
    const account = await currentAccount(sessionToken);
    if (account === null) return failResponse(401, 'unauthorized');
    if (roleOf(account) === 'player') return failResponse(403, 'forbidden');
    const needed = Array.isArray(permission) ? permission : [permission];
    if (!needed.some((item) => hasPermission(account, item))) return failResponse(403, 'forbidden');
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
      /** Session probe for the panel: role, ownership and effective permissions of the caller. */
      get: async ({ sessionToken }) => {
        const account = await currentAccount(sessionToken);
        if (account === null) return jsonResponse({ ok: false });
        const role = roleOf(account);
        return jsonResponse({
          ok: true,
          admin: role !== 'player',
          owner: role === ROLE_OWNER,
          role,
          permissions: permissionsOf(account),
        });
      },
    },

    invites: {
      get: ({ sessionToken }) => guarded(sessionToken, 'invites', () => useCases.listInvites()),
      post: ({ sessionToken }) => guarded(sessionToken, 'invites', () => useCases.issueInvite({ now: clock.nowIso() })),
    },

    accounts: {
      // Admins holding `admins` permission also need the account list to manage co-admins.
      get: ({ sessionToken }) => guarded(sessionToken, ['accounts', 'admins'], () => useCases.listAccounts()),
      purge: ({ sessionToken, body }) => guarded(sessionToken, 'accounts', (account) => {
        const input = parseJsonObject(body);
        if (input === null || typeof input.uid !== 'string' || input.uid === '') return failResponse(400, 'invalid json');
        return useCases.adminPurgeAccount({ uid: input.uid, actorUid: account.uid, actor: account });
      }),
      cancelDeletion: ({ sessionToken, body }) => guarded(sessionToken, 'accounts', () => {
        const input = parseJsonObject(body);
        if (input === null || typeof input.uid !== 'string' || input.uid === '') return failResponse(400, 'invalid json');
        return useCases.cancelAccountDeletion({ uid: input.uid, now: clock.nowIso() });
      }),
      update: ({ sessionToken, body }) => guarded(sessionToken, 'accounts', (account) => {
        const input = parseJsonObject(body);
        if (input === null || typeof input.uid !== 'string' || input.uid === '') return failResponse(400, 'invalid json');
        return useCases.adminUpdateAccount({ uid: input.uid, input, actor: account, now: clock.nowIso() });
      }),
      lock: ({ sessionToken, body }) => guarded(sessionToken, 'accounts', (account) => {
        const input = parseJsonObject(body);
        if (input === null || typeof input.uid !== 'string' || input.uid === '') return failResponse(400, 'invalid json');
        return useCases.adminSetAccountLocked({
          uid: input.uid,
          locked: input.locked,
          actorUid: account.uid,
          actor: account,
          now: clock.nowIso(),
        });
      }),
      setRole: ({ sessionToken, body }) => guarded(sessionToken, 'admins', (account) => {
        const input = parseJsonObject(body);
        if (input === null || typeof input.uid !== 'string' || input.uid === '') return failResponse(400, 'invalid json');
        return useCases.adminSetAccountRole({
          uid: input.uid,
          role: input.role,
          permissions: input.permissions,
          actor: account,
          now: clock.nowIso(),
        });
      }),
      transferOwner: ({ sessionToken, body }) => guarded(sessionToken, 'admins', (account) => {
        if (roleOf(account) !== ROLE_OWNER) return failResponse(403, 'forbidden');
        const input = parseJsonObject(body);
        if (input === null || typeof input.uid !== 'string' || input.uid === '') return failResponse(400, 'invalid json');
        return useCases.adminTransferOwner({ uid: input.uid, actor: account, now: clock.nowIso() });
      }),
    },

    scores: {
      get: ({ sessionToken }) => guarded(sessionToken, 'scores', () => useCases.adminListScores()),
      delete: ({ sessionToken, body }) => guarded(sessionToken, 'scores', () => {
        const input = parseJsonObject(body);
        if (input === null) return failResponse(400, 'invalid json');
        return useCases.adminDeleteScore({ input });
      }),
    },

    settings: {
      get: ({ sessionToken }) => guarded(sessionToken, 'settings', () => useCases.getSettings()),
      put: ({ sessionToken, body }) => guarded(sessionToken, 'settings', () => {
        const input = parseJsonObject(body);
        if (input === null) return failResponse(400, 'invalid json');
        return useCases.updateSettings({ input, now: clock.nowIso() });
      }),
    },

    tickets: {
      get: ({ sessionToken }) => guarded(sessionToken, 'tickets', () => useCases.adminListTickets()),
      reply: ({ sessionToken, body }) => guarded(sessionToken, 'tickets', () => {
        const input = parseJsonObject(body);
        if (input === null) return failResponse(400, 'invalid json');
        return useCases.adminReplyTicket({ input, now: clock.nowIso() });
      }),
      delete: ({ sessionToken, body }) => guarded(sessionToken, 'tickets', () => {
        const input = parseJsonObject(body);
        if (input === null || typeof input.id !== 'string' || input.id === '') return failResponse(400, 'invalid json');
        return useCases.adminDeleteTicket({ id: input.id });
      }),
    },
  };
}
