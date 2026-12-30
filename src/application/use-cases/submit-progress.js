import { parseProgressInput } from '../../domain/entities/progress.js';

/** Use case: sync one player's progress snapshot (whitelisted fields). */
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
