import { jsonResponse } from '../responses.js';

/** 控制器：GET /api/local/status。 */
export class StatusController {
  constructor({ getStatus }) {
    this.getStatus = getStatus;
  }

  get() {
    return jsonResponse(200, this.getStatus.execute());
  }
}
