import { parseProgressInput } from '../../domain/entities/progress.js';

/** 用例：同步一名玩家的进度快照（白名单字段）。 */
export class SubmitProgress {
  constructor({ progressRepository, clock }) {
    this.progressRepository = progressRepository;
    this.clock = clock;
  }

  execute(input) {
    const record = parseProgressInput(input, this.clock.nowIso());
    this.progressRepository.upsert(record);
    return { ok: true };
  }
}
