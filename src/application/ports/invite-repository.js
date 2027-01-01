/** Port: one-time registration invite codes (used when REG_MODE=invite). */
export class InviteRepository {
  /** Return { code, usedBy, usedAt } | null. */
  findByCode(_code) {
    throw new Error('InviteRepository.findByCode is not implemented');
  }

  /** Mark an invite as used inside the caller's transaction scope. */
  markUsed(_code, _uid, _nowIso) {
    throw new Error('InviteRepository.markUsed is not implemented');
  }

  /** Issue a new invite code (admin panel / tests). */
  create(_code, _nowIso) {
    throw new Error('InviteRepository.create is not implemented');
  }

  /** All invites for the admin panel: [{ code, createdAt, usedBy, usedAt }]. */
  list() {
    throw new Error('InviteRepository.list is not implemented');
  }
}
