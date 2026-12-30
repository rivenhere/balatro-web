/**
 * 接口适配器层的响应 DTO：与具体 HTTP 框架无关，由 infrastructure/http 写出。
 * 形如 { status, headers, body: Buffer|null }。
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
