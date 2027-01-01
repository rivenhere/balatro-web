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
}
