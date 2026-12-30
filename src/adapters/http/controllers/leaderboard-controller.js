import { ValidationError } from '../../../domain/errors.js';
import { parseJsonObject } from '../json-body.js';
import { errorResponse, jsonResponse } from '../responses.js';

export const MAX_API_BYTES = 64 * 1024;

/** 控制器：GET / POST /api/local/leaderboard（底注征程榜）。 */
export class LeaderboardController {
  constructor({ listLeaderboard, submitRun, logger }) {
    this.listLeaderboard = listLeaderboard;
    this.submitRun = submitRun;
    this.logger = logger;
  }

  get() {
    return jsonResponse(200, this.listLeaderboard.execute());
  }

  post({ body }) {
    if (body.length > MAX_API_BYTES) return errorResponse(413, 'too large');

    let data;
    try {
      data = parseJsonObject(body);
    } catch {
      return errorResponse(400, 'invalid json');
    }

    // 作弊档（解锁全部）四榜排除：客户端已不上报，服务端再兜底一次
    if (data.all_unlocked === true) return jsonResponse(200, { ok: true, skipped: true });

    try {
      return jsonResponse(200, this.submitRun.execute(data));
    } catch (error) {
      if (error instanceof ValidationError) return errorResponse(400, error.message);
      this.logger.error(`leaderboard submit failed: ${error.stack || error.message}`);
      return errorResponse(500, 'server error');
    }
  }
}
