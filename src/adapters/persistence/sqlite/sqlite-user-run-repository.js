import { UserRunRepository } from '../../../application/ports/user-run-repository.js';

/**
 * SQLite implementation of the UserRunRepository port (user_runs table, best per (uid, slot)).
 * Board rows join users for the display nickname, so renames apply immediately.
 */
export class SqliteUserRunRepository extends UserRunRepository {
  constructor({ db }) {
    super();
    this.db = db;
    this.statements = {
      selectScore: db.prepare('SELECT score FROM user_runs WHERE uid = ? AND slot = ?'),
      upsert: db.prepare(
        'INSERT INTO user_runs(uid, slot, score, ante, dollars, rounds, deck, win, date, profile_name, updated_at) '
        + 'VALUES(?,?,?,?,?,?,?,?,?,?,?) '
        + 'ON CONFLICT(uid, slot) DO UPDATE SET score=excluded.score, ante=excluded.ante, '
        + 'dollars=excluded.dollars, rounds=excluded.rounds, deck=excluded.deck, win=excluded.win, '
        + 'date=excluded.date, profile_name=excluded.profile_name, updated_at=excluded.updated_at '
        + 'WHERE excluded.score > user_runs.score',
      ),
      top: db.prepare(
        'SELECT u.nickname AS name, MAX(r.score) AS score, r.slot, r.ante, r.dollars, r.rounds, '
        + 'r.deck, r.win, r.date, r.profile_name, r.updated_at '
        + 'FROM user_runs r JOIN users u ON u.uid = r.uid '
        + 'GROUP BY r.uid ORDER BY score DESC, r.updated_at ASC LIMIT ?',
      ),
      players: db.prepare('SELECT COUNT(DISTINCT uid) AS n FROM user_runs'),
      betterBests: db.prepare(
        'SELECT COUNT(*) AS n FROM (SELECT uid, MAX(score) AS m FROM user_runs GROUP BY uid) WHERE m > ?',
      ),
      all: db.prepare(
        'SELECT r.uid, r.slot, u.nickname, r.score, r.ante, r.dollars, r.rounds, r.deck, r.win, '
        + 'r.date, r.profile_name, r.updated_at FROM user_runs r '
        + 'LEFT JOIN users u ON u.uid = r.uid ORDER BY r.updated_at DESC',
      ),
      remove: db.prepare('DELETE FROM user_runs WHERE uid = ? AND slot = ?'),
      career: db.prepare('SELECT COALESCE(SUM(rounds), 0) AS rounds, COALESCE(SUM(win), 0) AS wins FROM user_runs WHERE uid = ?'),
    };
  }

  saveBest(run) {
    return this.db.transaction(() => {
      const previous = this.statements.selectScore.get(run.uid, run.slot);
      const improved = previous === null || previous === undefined || run.score > previous.score;

      this.statements.upsert.run(
        run.uid,
        run.slot,
        run.score,
        run.ante,
        run.dollars,
        run.rounds,
        run.deck,
        run.win,
        run.date,
        run.profileName,
        run.updatedAt,
      );

      const best = this.statements.selectScore.get(run.uid, run.slot).score;
      const better = this.statements.betterBests.get(best).n;
      return { improved, best, rank: 1 + Number(better) };
    });
  }

  listTop(limit) {
    return this.statements.top.all(limit).map((row) => ({
      name: row.name,
      score: row.score,
      ante: row.ante,
      dollars: row.dollars,
      rounds: row.rounds,
      deck: row.deck,
      win: Number(row.win) === 1 ? 1 : 0,
      date: row.date,
      slot: row.slot,
      profileName: row.profile_name,
    }));
  }

  count() {
    return Number(this.statements.players.get().n);
  }

  listAll() {
    return this.statements.all.all().map((row) => ({
      uid: row.uid,
      nickname: row.nickname,
      slot: row.slot,
      score: row.score,
      ante: row.ante,
      dollars: row.dollars,
      rounds: row.rounds,
      deck: row.deck,
      win: Number(row.win) === 1 ? 1 : 0,
      date: row.date,
      profileName: row.profile_name,
      updatedAt: row.updated_at,
    }));
  }

  remove(uid, slot) {
    this.statements.remove.run(uid, slot);
  }

  careerStats(uid) {
    const row = this.statements.career.get(uid);
    return { rounds: Number(row.rounds), wins: Number(row.wins) };
  }
}
