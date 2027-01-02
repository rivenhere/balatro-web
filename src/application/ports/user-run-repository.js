/** Port: account-owned ante-run records (user_runs table, one best per (uid, slot)). */
export class UserRunRepository {
  /** Save the best run per (uid, slot); returns { improved, best, rank } (rank among account bests). */
  saveBest(_run) {
    throw new Error('UserRunRepository.saveBest is not implemented');
  }

  /** Board rows: per-uid best across slots, joined with the account nickname. */
  listTop(_limit) {
    throw new Error('UserRunRepository.listTop is not implemented');
  }

  /** Number of accounts on the board. */
  count() {
    throw new Error('UserRunRepository.count is not implemented');
  }

  /** Every account best for the admin panel: [{ uid, slot, nickname, ...run }]. */
  listAll() {
    throw new Error('UserRunRepository.listAll is not implemented');
  }

  /** Career totals for one account: { rounds, wins } summed across all slots. */
  careerStats(_uid) {
    throw new Error('UserRunRepository.careerStats is not implemented');
  }

  /** Delete one account best (admin score management). */
  remove(_uid, _slot) {
    throw new Error('UserRunRepository.remove is not implemented');
  }
}
