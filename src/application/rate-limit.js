/**
 * Fixed-window in-memory rate limiter (single process, LAN scope).
 * Used for credential endpoints (login / register / password attempts); storage survives per key.
 */
export function createRateLimiter({ windowMs, max }) {
  const buckets = new Map();

  /** Record one hit for key at nowMs; returns { allowed, remaining, resetAt }. */
  function check(key, nowMs) {
    let bucket = buckets.get(key);
    if (!bucket || nowMs >= bucket.resetAt) {
      bucket = { count: 1, resetAt: nowMs + windowMs };
      buckets.set(key, bucket);
      return { allowed: true, remaining: max - 1, resetAt: bucket.resetAt };
    }
    bucket.count += 1;
    if (bucket.count > max) return { allowed: false, remaining: 0, resetAt: bucket.resetAt };
    return { allowed: true, remaining: max - bucket.count, resetAt: bucket.resetAt };
  }

  /** Clear a key (e.g. after a successful login). */
  function reset(key) {
    buckets.delete(key);
  }

  return { check, reset };
}
