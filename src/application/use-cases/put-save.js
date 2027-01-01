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
 *   - Logged-in accounts write their own (uid, slot) rows; anonymous requests write the shared slots.
 */
export async function putSave({ slot, expectedRevision, payload, now, saves, userSaves, uid, deviceId = null }) {
  if (!SAVE_SLOTS.includes(slot)) throw new ValidationError('invalid slot', 'invalid slot');
  validateSavePayload(payload);

  const revision = revisionOf(payload);

  // Account slots are keyed by (uid, slot); anonymous slots by slot alone. Read with the
  // same signature each repository exposes so the optimistic lock compares against the real row.
  const current = uid
    ? await userSaves.read(uid, slot)
    : await saves.read(slot);

  if (current.payload.equals(payload)) {
    return { status: 'saved', revision };
  }
  if (expectedRevision !== current.revision) {
    return { status: 'conflict' };
  }

  if (uid) {
    await userSaves.write({
      uid,
      slot,
      payload,
      revision,
      updatedAt: now,
      deviceId,
    });
  } else {
    await saves.write({
      slot,
      payload,
      revision,
      updatedAt: now,
    });
  }
  return { status: 'saved', revision };
}
