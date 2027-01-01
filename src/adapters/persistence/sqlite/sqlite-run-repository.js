import { RunRepository } from '../../../application/ports/run-repository.js';

/** SQLite implementation of the RunRepository port. */
export class SqliteRunRepository extends RunRepository {
  constructor({ db }) {
    super();
    this.db = db;
    this.statements = {
      selectScore: db.prepare('SELECT score FROM runs WHERE name = ?'),
      upsert: db.prepare(
        'INSERT INTO runs(name, cid, score, ante, dollars, rounds, deck, win, date, slot, '
        + 'profile_name, updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?) '
        + 'ON CONFLICT(name) DO UPDATE SET cid=excluded.cid, score=excluded.score, '
        + 'ante=excluded.ante, dollars=excluded.dollars, rounds=excluded.rounds, '
        + 'deck=excluded.deck, win=excluded.win, date=excluded.date, slot=excluded.slot, '
        + 'profile_name=excluded.profile_name, updated_at=excluded.updated_at '
        + 'WHERE excluded.score > runs.score',
      ),
      betterCount: db.prepare('SELECT COUNT(*) AS n FROM runs WHERE score > ?'),
      top: db.prepare(
        'SELECT name, score, ante, dollars, rounds, deck, win, date, slot, profile_name '
        + 'FROM runs ORDER BY score DESC, updated_at ASC LIMIT ?',
      ),
      total: db.prepare('SELECT COUNT(*) AS n FROM runs'),
      all: db.prepare(
        'SELECT name, cid, score, ante, dollars, rounds, deck, win, date, slot, profile_name, updated_at '
        + 'FROM runs ORDER BY updated_at DESC',
      ),
      remove: db.prepare('DELETE FROM runs WHERE name = ?'),
    };
  }

  saveBest(run) {
    return this.db.transaction(() => {
      const previous = this.statements.selectScore.get(run.name);
      const improved = previous === null || previous === undefined || run.score > previous.score;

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

  listAll() {
    return this.statements.all.all().map((row) => ({
      name: row.name,
      cid: row.cid,
      score: row.score,
      ante: row.ante,
      dollars: row.dollars,
      rounds: row.rounds,
      deck: row.deck,
      win: Number(row.win) === 1 ? 1 : 0,
      date: row.date,
      slot: row.slot,
      profileName: row.profile_name,
      updatedAt: row.updated_at,
    }));
  }

  remove(name) {
    this.statements.remove.run(name);
  }
}
