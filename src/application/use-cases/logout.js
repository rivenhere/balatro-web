import { UnauthorizedError } from '../../domain/errors.js';

/** Use case: log out the current session (idempotent — unknown tokens just return ok). */
export async function logout({ sessionToken, sessions, identity }) {
  if (sessionToken) {
    const tokenHash = identity.hashToken(sessionToken);
    if ((await sessions.findByTokenHash(tokenHash)) === null) {
      throw new UnauthorizedError('invalid credentials', 'invalid credentials');
    }
    sessions.delete(tokenHash);
  }
  return { ok: true };
}
