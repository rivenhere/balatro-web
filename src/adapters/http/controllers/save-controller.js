import { ValidationError } from '../../../domain/errors.js';
import {
  MAX_SAVE_BYTES,
  parseSlot,
} from '../../../domain/entities/save-snapshot.js';
import { errorResponse } from '../responses.js';

function isJsonContentType(value) {
  if (typeof value !== 'string') return false;
  return value.split(';')[0].trim().toLowerCase() === 'application/json';
}

/**
 * Controller: GET /api/local/save reads all slots (each with its own ETag);
 *        PUT /api/local/save/:slot writes a given slot (If-Match optimistic locking).
 */
export class SaveController {
  constructor({ getSave, putSave, logger }) {
    this.getSave = getSave;
    this.putSave = putSave;
    this.logger = logger;
  }

  get() {
    let buckets;
    try {
      buckets = this.getSave.execute();
    } catch (error) {
      this.logger.error(`save read failed: ${error.stack || error.message}`);
      return errorResponse(503, 'save unavailable');
    }
    const slots = {};
    for (const bucket of buckets) {
      slots[String(bucket.slot)] = { etag: bucket.revision, files: bucket.files };
    }
    const body = Buffer.from(JSON.stringify({ version: 2, slots }), 'utf8');
    return {
      status: 200,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Length': String(body.length),
        'Cache-Control': 'no-store',
      },
      body,
    };
  }

  put({ slot, headers, body }) {
    if (!isJsonContentType(headers['content-type'])) return errorResponse(415, 'unsupported media type');

    const expectedRevision = headers['if-match'];
    if (expectedRevision === undefined) return errorResponse(428, 'If-Match required');

    const slotNumber = parseSlot(slot);
    if (slotNumber === null) return errorResponse(400, 'invalid slot');

    if (body.length > MAX_SAVE_BYTES) return errorResponse(413, 'too large');
    if (body.length === 0) return errorResponse(400, 'invalid save data');

    let result;
    try {
      result = this.putSave.execute({ slot: slotNumber, expectedRevision, payload: body });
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
