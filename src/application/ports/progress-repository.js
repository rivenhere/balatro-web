/** Port: progress snapshot storage. */
export class ProgressRepository {
  /** Insert or overwrite a progress record { name, cid, payload, updatedAt }. */
  upsert(_record) {
    throw new Error('ProgressRepository.upsert is not implemented');
  }

  /** Return all stored payload strings (JSON text). */
  listPayloads() {
    throw new Error('ProgressRepository.listPayloads is not implemented');
  }

  /** Every stored snapshot for the admin panel (guest rows, keyed by name). */
  listAll() {
    throw new Error('ProgressRepository.listAll is not implemented');
  }

  /** Delete one guest snapshot (admin score management). */
  remove(_name) {
    throw new Error('ProgressRepository.remove is not implemented');
  }
}
