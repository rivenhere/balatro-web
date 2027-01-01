import {
  SAVE_SLOTS,
  parseSaveFiles,
} from '../../domain/entities/save-snapshot.js';

/**
 * Use case: read every slot's save snapshot (file table) and its revision (ETag).
 * Logged-in accounts read their own slots; anonymous requests read the shared machine slots.
 */
export async function getSave({ saves, userSaves, uid }) {
  const store = uid ? userSaves : saves;
  const result = [];
  for (const slot of SAVE_SLOTS) {
    const { payload, revision, updatedAt, deviceId } = uid
      ? await store.read(uid, slot)
      : await store.read(slot);
    result.push({ slot, files: parseSaveFiles(payload), revision, updatedAt, deviceId });
  }
  return result;
}
