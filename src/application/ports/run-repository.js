/**
 * Port: the application layer's abstraction of external capabilities, implemented by adapters/persistence.
 * All methods are synchronous (the SQLite adapter is synchronous; a single process serializes naturally, keeping optimistic-lock read-modify-write atomic).
 */
export class RunRepository {
  /** Save a run (overwrite only when the score is higher); returns { improved, best, rank }. */
  saveBest(_run) {
    throw new Error('RunRepository.saveBest is not implemented');
  }

  /** Return the top limit domain records by score descending. */
  listTop(_limit) {
    throw new Error('RunRepository.listTop is not implemented');
  }

  /** Total number of players on the board. */
  count() {
    throw new Error('RunRepository.count is not implemented');
  }

  /** Every stored run for the admin panel (guest rows, keyed by name). */
  listAll() {
    throw new Error('RunRepository.listAll is not implemented');
  }

  /** Delete one guest run (admin score management). */
  remove(_name) {
    throw new Error('RunRepository.remove is not implemented');
  }
}
