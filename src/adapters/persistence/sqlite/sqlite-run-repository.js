import { RunRepository } from '../../../application/ports/run-repository.js';

/** 端口 RunRepository 的 SQLite 实现。 */
export class SqliteRunRepository extends RunRepository {
  constructor({ db }) {
    super();
    this.db = db;
    const { connection } = db;
    this.statements = {
      selectScore: connection.prepare('SELECT score FROM runs WHERE name = ?'),
      upsert: connection.prepare(
        'INSERT INTO runs(name, cid, score, ante, dollars, rounds, deck, win, date, slot, '
        + 'profile_name, updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?) '
        + 'ON CONFLICT(name) DO UPDATE SET cid=excluded.cid, score=excluded.score, '
        + 'ante=excluded.ante, dollars=excluded.dollars, rounds=excluded.rounds, '
        + 'deck=excluded.deck, win=excluded.win, date=excluded.date, slot=excluded.slot, '
        + 'profile_name=excluded.profile_name, updated_at=excluded.updated_at '
        + 'WHERE excluded.score > runs.score',
      ),
      betterCount: connection.prepare('SELECT COUNT(*) AS n FROM runs WHERE score > ?'),
      top: connection.prepare(
        'SELECT name, score, ante, dollars, rounds, deck, win, date, slot, profile_name '
        + 'FROM runs ORDER BY score DESC, updated_at ASC LIMIT ?',
      ),
      total: connection.prepare('SELECT COUNT(*) AS n FROM runs'),
    };
  }

  saveBest(run) {
    return this.db.transaction(() => {
      const previous = this.statements.selectScore.get(run.name);
      const improved = previous === undefined || run.score > previous.score;

      this.statements.upsert.run(
        run.name,
        run.cid,
        run.score,
        run.ante,
        run.dollars,
        run.rounds,
        run.deck,
        run.win,
        run.date,
        run.slot,
        run.profileName,
        run.updatedAt,
      );

      const best = this.statements.selectScore.get(run.name).score;
      const better = this.statements.betterCount.get(best).n;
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
    return Number(this.statements.total.get().n);
  }
}
