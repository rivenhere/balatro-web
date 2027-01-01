/** Port: account storage (users table). The identity columns hold ciphertext only. */
export class UserRepository {
  /** Create an account { uid, nickname, email, isAdmin, pubkey, privkeyEnc, recoveryHash, createdAt, updatedAt }. */
  create(_user) {
    throw new Error('UserRepository.create is not implemented');
  }

  /** Number of admin accounts (used to bootstrap the first registered account as admin). */
  countAdmins() {
    throw new Error('UserRepository.countAdmins is not implemented');
  }

  /** True when the nickname is already taken (case-insensitive per normalization upstream). */
  existsNickname(_nickname) {
    throw new Error('UserRepository.existsNickname is not implemented');
  }

  findByNickname(_nickname) {
    throw new Error('UserRepository.findByNickname is not implemented');
  }

  findByUid(_uid) {
    throw new Error('UserRepository.findByUid is not implemented');
  }

  /** Replace identity material after a recovery-code regeneration: { uid, privkeyEnc, recoveryHash, updatedAt }. */
  updateIdentity(_change) {
    throw new Error('UserRepository.updateIdentity is not implemented');
  }

  /** Schedule or reschedule deletion: { uid, purgeAt, updatedAt }; purgeAt null cancels. */
  setPurgeAt(_change) {
    throw new Error('UserRepository.setPurgeAt is not implemented');
  }

  /** Accounts whose purge deadline has passed (purge_at <= nowIso). */
  listPurgeDue(_nowIso) {
    throw new Error('UserRepository.listPurgeDue is not implemented');
  }

  /** Delete the account and all its owned data (runs/progress/saves/sessions). */
  purge(_uid) {
    throw new Error('UserRepository.purge is not implemented');
  }

  /** Every account for the admin panel: [{ uid, nickname, email, isAdmin, createdAt, purgeAt }]. */
  listAll() {
    throw new Error('UserRepository.listAll is not implemented');
  }
}
