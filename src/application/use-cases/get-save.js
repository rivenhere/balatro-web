import {
  SAVE_SLOTS,
  parseSaveFiles,
} from '../../domain/entities/save-snapshot.js';

/** Use case: read every slot's save snapshot (file table) and its revision (ETag). */
export async function getSave({ saves }) {
  const result = [];
  for (const slot of SAVE_SLOTS) {
    const { payload, revision } = await saves.read(slot);
    result.push({ slot, files: parseSaveFiles(payload), revision });
  }
  return result;
}
