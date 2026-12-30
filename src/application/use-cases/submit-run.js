import { parseRunInput } from '../../domain/entities/run.js';

/** Use case: submit a run, keeping one best record per player. */
export class SubmitRun {
  constructor({ runRepository, clock }) {
    this.runRepository = runRepository;
    this.clock = clock;
  }

  execute(input) {
    const run = parseRunInput(input, this.clock.nowIso());
    const { improved, best, rank } = this.runRepository.saveBest(run);
    return { ok: true, rank, best, improved };
  }
}
