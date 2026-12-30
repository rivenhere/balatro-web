import { ValidationError } from '../../domain/errors.js';
import {
  SAVE_SLOTS,
  revisionOf,
  validateSavePayload,
} from '../../domain/entities/save-snapshot.js';

/**
 * Use case: write back a slot's save snapshot (optimistic lock on that slot's revision).
 * Business rules:
 *   - Content identical to the current slot snapshot → idempotent success (retry after a lost response);
 *   - Otherwise expectedRevision must equal the slot's current revision, or it is a conflict (no write);
 *   - On success return the new revision; slots never affect each other.
 */
export class PutSave {
  constructor({ saveRepository, clock }) {
    this.saveRepository = saveRepository;
    this.clock = clock;
  }

  execute({ slot, expectedRevision, payload }) {
    if (!SAVE_SLOTS.includes(slot)) throw new ValidationError('invalid slot');
    validateSavePayload(payload);

    const current = this.saveRepository.read(slot);
    const revision = revisionOf(payload);

    if (current.payload.equals(payload)) {
      return { status: 'saved', revision };
    }
    if (expectedRevision !== current.revision) {
      return { status: 'conflict' };
    }

    this.saveRepository.write({
      slot,
      payload,
      revision,
      updatedAt: this.clock.nowIso(),
    });
    return { status: 'saved', revision };
  }
}
