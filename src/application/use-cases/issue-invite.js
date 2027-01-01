import { ValidationError } from '../../domain/errors.js';

/**
 * Use case: issue a fresh one-time registration invite code (admin panel).
 * Collisions against an existing code are retried; the alphabet is large enough
 * that retries never matter in practice.
 */
export async function issueInvite({ now, invites, identity }) {
  for (let attempt = 0; attempt < 5; attempt++) {
    const code = identity.createInviteCode();
    if (invites.findByCode(code) !== null) continue;
    invites.create(code, now);
    return { ok: true, code };
  }
  throw new ValidationError('invite generation failed', 'invite generation failed');
}
