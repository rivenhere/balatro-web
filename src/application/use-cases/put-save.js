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
export async function putSave({ slot, expectedRevision, payload, now, saves, userSaves, uid }) {
  if (!SAVE_SLOTS.includes(slot)) throw new ValidationError('invalid slot', 'invalid slot');
  validateSavePayload(payload);

  const store = uid ? userSaves : saves;
  const key = uid ? { uid, slot } : slot;
  const current = await store.read(key);
  const revision = revisionOf(payload);

  if (current.payload.equals(payload)) {
    return { status: 'saved', revision };
  }
  if (expectedRevision !== current.revision) {
    return { status: 'conflict' };
  }

  await store.write({
    uid,
    slot,
    payload,
    revision,
    updatedAt: now,
  });
  return { status: 'saved', revision };
}
