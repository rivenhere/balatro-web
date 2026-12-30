/** Port: per-slot save snapshot storage (slots 0..3 each have their own revision). */
export class SaveRepository {
  /** Read a slot snapshot, returning { payload: Buffer, revision: string }; return an empty snapshot when absent. */
  read(_slot) {
    throw new Error('SaveRepository.read is not implemented');
  }

  /** Unconditionally write a slot snapshot { slot, payload, revision, updatedAt } (concurrency control is the application layer's job). */
  write(_snapshot) {
    throw new Error('SaveRepository.write is not implemented');
  }
}
