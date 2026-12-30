import { ValidationError } from '../../../domain/errors.js';
import { parseJsonObject } from '../json-body.js';
import { errorResponse, jsonResponse } from '../responses.js';
import { MAX_API_BYTES } from './leaderboard-controller.js';

/** Controller: GET / POST /api/local/progress (progress board). */
export class ProgressController {
  constructor({ listProgress, submitProgress, logger }) {
    this.listProgress = listProgress;
    this.submitProgress = submitProgress;
    this.logger = logger;
  }

  get() {
    return jsonResponse(200, this.listProgress.execute());
  }

  post({ body }) {
    if (body.length > MAX_API_BYTES) return errorResponse(413, 'too large');

    let data;
    try {
      data = parseJsonObject(body);
    } catch {
      return errorResponse(400, 'invalid json');
    }

    if (data.all_unlocked === true) return jsonResponse(200, { ok: true, skipped: true });

    try {
      return jsonResponse(200, this.submitProgress.execute(data));
    } catch (error) {
      if (error instanceof ValidationError) return errorResponse(400, error.message);
      this.logger.error(`progress submit failed: ${error.stack || error.message}`);
      return errorResponse(500, 'server error');
    }
  }
}
