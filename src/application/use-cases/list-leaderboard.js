import { LEADERBOARD_SIZE, toLeaderboardRow } from '../../domain/entities/run.js';

/** Use case: read the ante-run board (top 20 + total players). */
export async function listLeaderboard({ runs, limit = LEADERBOARD_SIZE }) {
  const top = (await runs.listTop(limit)).map(toLeaderboardRow);
  return { ok: true, top, total: await runs.count() };
}
