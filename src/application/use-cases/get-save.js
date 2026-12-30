import {
  SAVE_SLOTS,
  parseSaveFiles,
} from '../../domain/entities/save-snapshot.js';

/** 用例：读取全部槽位的存档快照（文件表）与各自版本标识（ETag）。 */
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
