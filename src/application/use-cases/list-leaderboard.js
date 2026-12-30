import { toLeaderboardRow } from '../../domain/entities/run.js';

export const LEADERBOARD_SIZE = 20;

/** 用例：读取底注征程榜（前 20 + 总人数）。 */
export class ListLeaderboard {
  constructor({ runRepository }) {
    this.runRepository = runRepository;
  }

  execute() {
    const top = this.runRepository.listTop(LEADERBOARD_SIZE).map(toLeaderboardRow);
    return { ok: true, top, total: this.runRepository.count() };
  }
}
