import { ValidationError } from '../../../domain/errors.js';
import { MAX_SAVE_BYTES } from '../../../domain/entities/save-snapshot.js';
import { errorResponse, jsonResponse } from '../responses.js';

function isJsonContentType(value) {
  if (typeof value !== 'string') return false;
  return value.split(';')[0].trim().toLowerCase() === 'application/json';
}

/** 控制器：GET / PUT /api/local/save（共享存档快照，If-Match 乐观锁）。 */
export class SaveController {
  constructor({ getSave, putSave, logger }) {
    this.getSave = getSave;
    this.putSave = putSave;
    this.logger = logger;
  }

  get() {
    const { payload, revision } = this.getSave.execute();
    return {
      status: 200,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Length': String(payload.length),
        ETag: revision,
        'Cache-Control': 'no-store',
      },
      body: payload,
    };
  }

  put({ headers, body }) {
    if (!isJsonContentType(headers['content-type'])) return errorResponse(415, 'unsupported media type');

    const expectedRevision = headers['if-match'];
    if (expectedRevision === undefined) return errorResponse(428, 'If-Match required');

    if (body.length > MAX_SAVE_BYTES) return errorResponse(413, 'too large');
    if (body.length === 0) return errorResponse(400, 'invalid save data');

    let result;
    try {
      result = this.putSave.execute({ expectedRevision, payload: body });
    } catch (error) {
      if (error instanceof ValidationError) return errorResponse(400, 'invalid save data');
      this.logger.error(`save write failed: ${error.stack || error.message}`);
      return errorResponse(503, 'save unavailable');
    }

    if (result.status === 'conflict') return errorResponse(412, 'conflict');

    return {
      status: 204,
      headers: { ETag: result.revision, 'Cache-Control': 'no-store' },
      body: null,
    };
  }
}
