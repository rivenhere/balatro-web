/**
 * Response DTO of the HTTP adapter layer: framework-agnostic, written out by infrastructure/http.
 * Shape: { status, headers, body: Buffer|null }.
 */
export function jsonResponse(status, payload, extraHeaders = {}) {
  const body = Buffer.from(JSON.stringify(payload), 'utf8');
  return {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Length': String(body.length),
      'Cache-Control': 'no-store',
      ...extraHeaders,
    },
    body,
  };
}

export function errorResponse(status, error) {
  return jsonResponse(status, { ok: false, error });
}
