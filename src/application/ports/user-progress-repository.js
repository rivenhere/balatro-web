/** Port: account-owned progress snapshots (user_progress table, per (uid, slot)). */
export class UserProgressRepository {
  /** Store/replace the snapshot of (uid, slot). */
  put(_record) {
    throw new Error('UserProgressRepository.put is not implemented');
  }

  /** All snapshots joined with nicknames: [{ uid, slot, nickname, payload }]. */
  listAll() {
    throw new Error('UserProgressRepository.listAll is not implemented');
  }

  /** Delete one account snapshot (admin score management). */
  remove(_uid, _slot) {
    throw new Error('UserProgressRepository.remove is not implemented');
  }
}
