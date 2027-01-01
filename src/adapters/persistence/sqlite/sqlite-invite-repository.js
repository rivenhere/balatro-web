import { InviteRepository } from '../../../application/ports/invite-repository.js';

/** SQLite implementation of the InviteRepository port (invites table, one-time codes). */
export class SqliteInviteRepository extends InviteRepository {
  constructor({ db }) {
    super();
    this.db = db;
    this.statements = {
      byCode: db.prepare('SELECT code, used_by, used_at FROM invites WHERE code = ?'),
      markUsed: db.prepare('UPDATE invites SET used_by = ?, used_at = ? WHERE code = ?'),
      insert: db.prepare('INSERT INTO invites(code, created_at) VALUES(?,?)'),
      list: db.prepare('SELECT code, created_at, used_by, used_at FROM invites ORDER BY created_at DESC, code ASC'),
    };
  }

  findByCode(code) {
    const row = this.statements.byCode.get(code);
    return row ? { code: row.code, usedBy: row.used_by || null, usedAt: row.used_at || null } : null;
  }

  markUsed(code, uid, nowIso) {
    this.statements.markUsed.run(uid, nowIso, code);
  }

  create(code, nowIso) {
    this.statements.insert.run(code, nowIso);
  }

  list() {
    return this.statements.list.all().map((row) => ({
      code: row.code,
      createdAt: row.created_at,
      usedBy: row.used_by || null,
      usedAt: row.used_at || null,
    }));
  }
}
