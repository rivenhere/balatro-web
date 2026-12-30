import { toLeaderboardRow } from '../../domain/entities/run.js';

export const LEADERBOARD_SIZE = 20;

/** Use case: read the ante-run board (top 20 + total players). */
export class ListLeaderboard {
  constructor({ runRepository }) {
    this.runRepository = runRepository;
  }

  execute() {
    const top = this.runRepository.listTop(LEADERBOARD_SIZE).map(toLeaderboardRow);
    return { ok: true, top, total: this.runRepository.count() };
  }
}
