import {
  buildProgressEntry,
  compareProgressEntries,
} from '../../domain/entities/progress.js';

/** 用例：读取进度榜（每人最新快照，按完成度降序）。 */
export class ListProgress {
  constructor({ progressRepository }) {
    this.progressRepository = progressRepository;
  }

  execute() {
    const players = this.progressRepository
      .listPayloads()
      .map(buildProgressEntry)
      .filter((entry) => entry !== null)
      .sort(compareProgressEntries);
    return { ok: true, players };
  }
}
