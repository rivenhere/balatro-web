import { ValidationError } from '../../../domain/errors.js';
import { errorResponse, failResponse, jsonResponse } from '../responses.js';
import { MAX_SAVE_BYTES, parseSlot } from '../../../domain/entities/save-snapshot.js';

export const MAX_JSON_BYTES = 64 * 1024;

const utf8 = new TextDecoder('utf-8', { fatal: true });

/** Parse a raw request body into a JSON object; return null for non-UTF-8, invalid JSON, or non-objects. */
function parseJsonObject(buffer) {
  try {
    const data = JSON.parse(utf8.decode(buffer));
    if (data === null || typeof data !== 'object' || Array.isArray(data)) return null;
    return data;
  } catch {
    return null;
  }
}

function isJsonContentType(value) {
  if (typeof value !== 'string') return false;
  return value.split(';')[0].trim().toLowerCase() === 'application/json';
}

/**
 * Framework-agnostic async API controller for the local service (/api/local/*).
 * Takes normalized requests and returns response DTOs; Express routes and body reading live in infrastructure/http.
 */
export function createLocalApiController({ useCases, clock, logger }) {
  async function submitBoard({ body, submit }) {
    if (body.length > MAX_JSON_BYTES) return failResponse(413, 'too large');
    const input = parseJsonObject(body);
    if (input === null) return failResponse(400, 'invalid json');
    try {
      return jsonResponse(await submit({ input, now: clock.nowIso() }));
    } catch (error) {
      if (error instanceof ValidationError) return errorResponse(error);
      logger.error(`leaderboard submit failed: ${error.stack || error.message}`);
      return failResponse(500, 'server error');
    }
  }

  return {
    status: async () => jsonResponse(await useCases.getStatus()),

    leaderboard: {
      get: async () => jsonResponse(await useCases.listLeaderboard()),
      post: ({ body }) => submitBoard({ body, submit: useCases.submitRun }),
    },

    progress: {
      get: async () => jsonResponse(await useCases.listProgress()),
      post: ({ body }) => submitBoard({ body, submit: useCases.submitProgress }),
    },

    save: {
      get: async () => {
        let buckets;
        try {
          buckets = await useCases.getSave();
        } catch (error) {
          logger.error(`save read failed: ${error.stack || error.message}`);
          return failResponse(503, 'save unavailable');
        }
        const slots = {};
        for (const bucket of buckets) {
          slots[String(bucket.slot)] = { etag: bucket.revision, files: bucket.files };
        }
        return jsonResponse({ version: 2, slots });
      },

      put: async ({ slot, headers, body }) => {
        if (!isJsonContentType(headers['content-type'])) return failResponse(415, 'unsupported media type');

        const expectedRevision = headers['if-match'];
        if (expectedRevision === undefined) return failResponse(428, 'If-Match required');

        const slotNumber = parseSlot(slot);
        if (slotNumber === null) return failResponse(400, 'invalid slot');

        if (body.length > MAX_SAVE_BYTES) return failResponse(413, 'too large');
        if (body.length === 0) return failResponse(400, 'invalid save data');

        let result;
        try {
          result = await useCases.putSave({
            slot: slotNumber,
            expectedRevision,
            payload: body,
            now: clock.nowIso(),
          });
        } catch (error) {
          if (error instanceof ValidationError) return failResponse(400, 'invalid save data');
          logger.error(`save write failed: ${error.stack || error.message}`);
          return failResponse(503, 'save unavailable');
        }

        if (result.status === 'conflict') return failResponse(412, 'conflict');
        return {
          status: 204,
          headers: { ETag: result.revision, 'Cache-Control': 'no-store' },
          body: null,
        };
      },
    },
  };
}
