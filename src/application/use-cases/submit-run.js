import { parseRunInput } from '../../domain/entities/run.js';

/** 用例：提交一局成绩，保留每人最佳一条。 */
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
