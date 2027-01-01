import { DomainError } from '../../domain/errors.js';

/**
 * Response DTO of the HTTP adapter layer: framework-agnostic, written out by infrastructure/http.
 * Shape: { status, headers, body: string|null }.
 */
export function jsonResponse(data, status = 200, extraHeaders = {}) {
  return {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      ...extraHeaders,
    },
    body: JSON.stringify(data),
  };
}

export function errorResponse(error) {
  const status = error?.status >= 400 && error.status < 600 ? error.status : 500;
  const code = status >= 500
    ? (error instanceof DomainError ? error.code : 'server error')
    : (error?.code || 'bad request');
  const extra = error?.details && typeof error.details === 'object' ? error.details : {};
  return jsonResponse({ ok: false, error: code, ...extra }, status);
}

export function failResponse(status, code, extraHeaders = {}) {
  return jsonResponse({ ok: false, error: code }, status, extraHeaders);
}
