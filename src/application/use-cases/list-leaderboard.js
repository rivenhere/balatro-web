import { LEADERBOARD_SIZE, toLeaderboardRow } from '../../domain/entities/run.js';

/**
 * Use case: read the ante-run board (top 20 + total players).
 * The board merges account rows (per-uid best across slots, display nickname from users) with
 * legacy pre-v1 anonymous rows, so nothing disappears after the upgrade.
 */
export async function listLeaderboard({ runs, userRuns, limit = LEADERBOARD_SIZE }) {
  const rows = [
    ...(await runs.listTop(limit)).map(toLeaderboardRow),
    ...(await userRuns.listTop(limit)).map(toLeaderboardRow),
  ]
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);
  return { ok: true, top: rows, total: (await runs.count()) + (await userRuns.count()) };
}
