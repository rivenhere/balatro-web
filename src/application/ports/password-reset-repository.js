/** Port: one-time email password-reset codes, keyed by hash of the normalized code. */
export class PasswordResetRepository {
  /** Store a code { codeHash, uid, expiresAt, createdAt }; any prior code for uid is removed first. */
  create(_record) {
    throw new Error('PasswordResetRepository.create is not implemented');
  }

  /** Return the active code row for an account (at most one), or null. */
  findByUid(_uid) {
    throw new Error('PasswordResetRepository.findByUid is not implemented');
  }

  bumpAttempts(_codeHash) {
    throw new Error('PasswordResetRepository.bumpAttempts is not implemented');
  }

  deleteByUid(_uid) {
    throw new Error('PasswordResetRepository.deleteByUid is not implemented');
  }

  deleteByCodeHash(_codeHash) {
    throw new Error('PasswordResetRepository.deleteByCodeHash is not implemented');
  }
}
