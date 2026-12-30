import {
  SAVE_SLOTS,
  parseSaveFiles,
} from '../../domain/entities/save-snapshot.js';

/** Use case: read every slot's save snapshot (file table) and its revision (ETag). */
export class GetSave {
  constructor({ saveRepository }) {
    this.saveRepository = saveRepository;
  }

  execute() {
    return SAVE_SLOTS.map((slot) => {
      const { payload, revision } = this.saveRepository.read(slot);
      return { slot, files: parseSaveFiles(payload), revision };
    });
  }
}
