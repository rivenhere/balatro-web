import { OnlineBoard } from '../../application/ports/online-board.js';

/**
 * The public online leaderboard always lives at the official site; the address is a fixed
 * deployment constant (not configurable from the admin panel, no environment variables).
 */
export const ONLINE_API_BASE = 'https://balatro.025060.xyz';

/**
 * HTTP adapter for the public online leaderboard service (Official site).
 * The `online_board_enabled` database setting only switches forwarding on/off: when it is off
 * every request fails as "not configured" so callers treat the board as unavailable.
 * Used by the local server for account-linked rename/leave forwarding and for the
 * /api/local/online/* proxy, so browsers only ever talk to their own self-hosted origin.
 */
export function createHttpOnlineBoard({ settings, fetchImpl = globalThis.fetch, timeoutMs = 8000 }) {
  function baseUrl() {
    const raw = typeof settings?.get === 'function' ? settings.get('online_board_enabled') : '1';
    const disabled = raw === '0' || raw === 0 || raw === false || raw === 'false';
    return disabled ? '' : ONLINE_API_BASE;
  }

  async function request(method, path, { query, body } = {}) {
    const base = baseUrl();
    if (!base || typeof fetchImpl !== 'function') throw new Error('online board is not configured');
    let url = base + path;
    if (query) {
      const params = new URLSearchParams();
      for (const [key, value] of Object.entries(query)) {
        if (value !== undefined && value !== null && value !== '') params.set(key, String(value));
      }
      const qs = params.toString();
      if (qs) url += `?${qs}`;
    }
    const init = { method, headers: {} };
    if (body !== undefined) {
      init.headers['Content-Type'] = 'application/json';
      init.body = JSON.stringify(body);
    }
    if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function') {
      init.signal = AbortSignal.timeout(timeoutMs);
    }
    const response = await fetchImpl(url, init);
    let data = null;
    try {
      data = await response.json();
    } catch {
      data = null;
    }
    return { status: response.status, data };
  }

  return Object.assign(new OnlineBoard(), {
    isEnabled: () => baseUrl() !== '',
    checkName: (name) => request('GET', '/api/name', { query: { name } }),
    rename: ({ cid, name }) => request('POST', '/api/rename', { body: { cid, new: name } }),
    leave: ({ cid, deleteScores = true }) => request('POST', '/api/leave', {
      body: { cid, deleteScores: deleteScores === true },
    }),
    listLeaderboard: (query) => request('GET', '/api/leaderboard', { query }),
    submitScore: (input) => request('POST', '/api/leaderboard', { body: input }),
    getProgress: () => request('GET', '/api/progress'),
    submitProgress: (input) => request('POST', '/api/progress', { body: input }),
  });
}
