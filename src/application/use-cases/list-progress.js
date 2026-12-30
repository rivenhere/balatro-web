import {
  buildProgressEntry,
  compareProgressEntries,
} from '../../domain/entities/progress.js';

/** Use case: read the progress board (latest snapshot per player, by completion descending). */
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
