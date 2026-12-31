/** Port: account-owned save snapshots (user_saves table, per (uid, slot 0..3)). */
export class UserSaveRepository {
  /** Read one slot, returning { payload: Buffer, revision } (empty snapshot when absent). */
  read(_uid, _slot) {
    throw new Error('UserSaveRepository.read is not implemented');
  }

  /** Unconditionally write { uid, slot, payload, revision, updatedAt }. */
  write(_snapshot) {
    throw new Error('UserSaveRepository.write is not implemented');
  }
}
